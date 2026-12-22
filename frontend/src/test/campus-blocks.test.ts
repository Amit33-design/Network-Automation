import { describe, it, expect } from 'vitest'
import { buildBOM, buildCabling, validateBOM } from '@/lib/bom'
import { firewallHandoffs, campusBlocks, campusDownlinkMax, campusMgmtIp, generateAllConfigs, physicalPortMap } from '@/lib/configgen'
import { cableGraph } from '@/lib/failure-sim'
import { genVLANs } from '@/lib/ipam'
import { stripComments } from '@/lib/config-text'

/** AQ13 — a campus with several distribution pairs spreads its access switches over them.
 *  Collapsed and wired-only here; campus-three-tier.test.ts covers the core and Wi-Fi. */
const VENDORS = ['Cisco', 'Arista', 'Juniper', 'Fortinet', 'HPE Aruba', 'Extreme Networks']
const design = (vendor: string, totalEndpoints = 5000) => {
  const { devices } = buildBOM({ useCase: 'campus', scale: 'large', siteCode: 'T', vendorPrefs: [vendor], totalEndpoints, campusTopology: 'collapsed', campusWireless: 'none' })
  return { devices, configs: generateAllConfigs(devices, 'campus'), cabling: buildCabling(devices, {} as never) }
}

describe.each(VENDORS)('%s multi-pair campus', vendor => {
  const { devices, configs, cabling } = design(vendor)
  const blocks = campusBlocks(devices)
  const access = devices.filter(d => d.subLayer === 'access')

  it('has several pairs, each serving access switches within its downlink ports', () => {
    expect(blocks.length).toBeGreaterThan(1)
    expect(blocks.flatMap(b => b.access)).toHaveLength(access.length)
    for (const b of blocks) {
      expect(b.access.length).toBeGreaterThan(0)
      expect(b.access.length).toBeLessThanOrEqual(campusDownlinkMax(b.dists[0], devices))
    }
  })

  it('bills and wires two uplinks per access switch, to its own pair, on configured ports', () => {
    const billed = cabling.find(c => c.fromLayer === 'distribution' && c.toLayer === 'access')!
    expect(billed.quantity).toBe(access.length * 2)
    expect(physicalPortMap(devices, 'campus').filter(p => p.kind === 'campus')).toHaveLength(access.length * 2)
    const g = cableGraph(devices, cabling, 'campus')
    for (const b of blocks) for (const a of b.access) {
      expect([...g.get(a.hostname)!.keys()].sort()).toEqual(b.dists.map(d => d.hostname).sort())
      for (const d of b.dists) expect(configs[a.id], `${a.hostname} names ${d.hostname}`).toContain(d.hostname)
    }
  })

  it('gives each pair its own management subnet and gateway', () => {
    expect(new Set(blocks.map(b => b.mgmt.subnet)).size).toBe(blocks.length)
    const ips = devices.filter(d => ['core', 'distribution', 'access'].includes(d.subLayer)).map(d => campusMgmtIp(d, devices))
    expect(new Set(ips).size).toBe(ips.length)
    for (const b of blocks) for (const d of [...b.dists, ...b.access]) {
      const cfg = stripComments(configs[d.id])
      expect(cfg).toContain(campusMgmtIp(d, devices))
      expect(cfg).toContain(b.mgmt.vip)
      for (const o of blocks) if (o !== b) expect(cfg, `${d.hostname} carries block ${o.id}'s gateway`).not.toContain(o.mgmt.vip)
    }
    expect(genVLANs('campus', devices).filter(v => v.id === 99).map(v => v.subnet)).toEqual(blocks.map(b => b.mgmt.subnet))
  })

  it('does not offer one placeholder for addresses that differ per pair', () => {
    const own = (id: string) => new Set(configs[id].match(/<CHANGE-ME-(?:block\d+-)?vlan\d+-[\w-]+>/g) ?? [])
    const first = own(blocks[0].dists[0].id), second = own(blocks[1].dists[0].id)
    expect(first.size).toBeGreaterThan(0)
    expect([...second].filter(p => first.has(p))).toEqual([])
  })

  it('the firewalls route each block back through its own pair', () => {
    const f = devices.find(d => d.subLayer === 'firewall')!
    const handoffs = firewallHandoffs(f, devices, 'campus')
    expect(handoffs.length).toBe(devices.filter(d => d.subLayer === 'distribution').length)
    // Route statement per platform: destination, then the next hop.
    const routes = [...configs[f.id].matchAll(/(?:^!\s+(\S+) via (\S+) \(|destination (\S+)\n.*nexthop ip-address (\S+)|set dst (\S+) .*\n\s+set gateway (\S+)|static route (\S+) next-hop (\S+))/gm)]
      .map(m => m.slice(1).filter(Boolean)).map(([d, h]) => `${d.replace('/24', '')} ${h}`)
    for (const h of handoffs) for (const b of blocks) {
      const mine = b.dists.some(d => d.id === h.peer.id)
      expect(routes.includes(`${b.mgmt.net} ${h.peerIp}`), `block ${b.id} via ${h.peer.hostname}`).toBe(mine)
    }
    const user = (r: string) => r.startsWith('<CHANGE-ME')
    expect(new Set(routes.filter(user).map(r => r.split(' ')[0])).size).toBe(blocks.length)
  })
})

describe('campus sizing', () => {
  it('says that several pairs need a core, and stays silent for one', () => {
    const msg = (n: number) => { const { devices } = design('Cisco', n); return validateBOM(devices, { useCase: 'campus', totalEndpoints: n } as never).filter(i => /add a core/.test(i.message)).length }
    expect([msg(300), msg(5000)]).toEqual([0, 1])
  })
  it('keeps the documented plan for a single-pair campus', () => {
    const { devices } = design('Cisco', 300)
    expect(campusBlocks(devices).map(b => [b.mgmt.subnet, b.mgmt.vip])).toEqual([['10.255.99.0/24', '10.255.99.254']])
  })
})
