import { describe, it, expect } from 'vitest'
import { buildBOM, buildCabling, buildOptics } from '@/lib/bom'
import { generateAllConfigs, fabricOverlay } from '@/lib/configgen'
import { bgpSessions, routingDesign, routePropagation } from '@/lib/routing-design'
import { mermaidDiagram, physicalLinkRows } from '@/lib/plant-view'
import { genComputedTopology } from '@/pages/Step4NetworkDesign'
import type { UseCase } from '@/types'

/** AQ11 — Step 4's Routing, Physical Links, Mermaid and route tables are the design. */
const DIST = { spineLeaf: 50 } as unknown as Parameters<typeof buildCabling>[1]
function design(useCase: UseCase, vendor: string, scale: 'small' | 'medium' = 'small') {
  const { devices } = buildBOM({ useCase, scale, siteCode: 'T', vendorPrefs: [vendor] })
  const configs = generateAllConfigs(devices, useCase)
  return { devices, configs, r: routingDesign(devices, useCase, configs) }
}
const FABRIC = ['Cisco', 'Arista', 'Juniper', 'Nokia', 'NVIDIA', 'Dell EMC', 'HPE Aruba', 'Extreme Networks']

describe('routing table', () => {
  it.each(FABRIC)('%s DC: every row is a device, its ASN is in its config, its peers are devices', vendor => {
    const { devices, configs, r } = design('dc', vendor)
    const byHost = new Map(devices.map(d => [d.hostname, d]))
    expect(r.bgpRows.length).toBe(devices.filter(d => ['spine', 'leaf', 'internet-edge'].includes(d.subLayer)).length)
    for (const row of r.bgpRows.filter(x => x.layer !== 'Internet edge')) {
      const dev = byHost.get(row.device)
      expect(dev, row.device).toBeDefined()
      expect(configs[dev!.id]).toMatch(new RegExp(`\\b${row.asn}\\b`))
      expect(row.af).toContain('L2VPN EVPN')
      const peers = row.peers.replace(/ \+\d+ more$/, '').split(', ')
      for (const p of peers) expect(byHost.has(p), `${row.device} → ${p}`).toBe(true)
    }
  })

  it('names the underlay the configs run, whatever Step 2 selected', () => {
    const protos = (v: string) => design('dc', v).r.protoRows.map(p => p.proto)
    expect(protos('Cisco')).toContain('IS-IS')
    expect(protos('Dell EMC')).not.toContain('IS-IS')
    expect(design('gpu', 'NVIDIA').r.protoRows.map(p => p.proto)).not.toContain('EVPN')
  })

  it('OSPF areas are the ones in the campus configs — area 0 only, no stub areas', () => {
    for (const v of ['Cisco', 'Arista', 'Juniper', 'Fortinet', 'HPE Aruba', 'Extreme Networks']) {
      const { r } = design('campus', v)
      expect(r.ospfRows.map(o => [o.area, o.type]), v).toEqual([['0 (Backbone)', 'Normal']])
      // The only BGP in a campus is at the internet edge.
      expect(new Set(r.bgpRows.map(b => b.layer)), v).toEqual(new Set(['Internet edge']))
    }
  })

  it('counts the devices it does not list', () => {
    const { devices, r } = design('dc', 'Cisco', 'medium')
    const leaves = devices.filter(d => d.subLayer === 'leaf').length
    const more = r.bgpRows.find(x => x.layer === 'Leaf' && x.device.startsWith('+'))
    expect(more?.device).toBe(`+${leaves - 6} more`)
  })

  it('reads sessions from each dialect', () => {
    for (const v of FABRIC.filter(x => x !== 'NVIDIA')) {
      const { devices, configs } = design('dc', v)
      const s = bgpSessions(configs[devices.find(d => d.subLayer === 'leaf')!.id])
      expect(s.length, v).toBeGreaterThan(0)
      expect(s.every(x => /^\d+$/.test(x.remoteAs)), `${v} ${JSON.stringify(s)}`).toBe(true)
    }
  })
})

describe('route propagation', () => {
  it.each(FABRIC)('%s: addresses and segments are in the configs', vendor => {
    const { devices, configs } = design('dc', vendor)
    const all = Object.values(configs).join('\n')
    const rows = routePropagation(devices, 'dc', configs)
    expect(rows.length).toBeGreaterThan(3)
    for (const ip of JSON.stringify(rows).match(/\d+\.\d+\.\d+\.\d+/g)!) expect(all).toContain(ip)
    expect(rows[rows.length - 1].prefix).toContain('VNI 10010')
  })
})

describe('physical links and Mermaid', () => {
  it.each([['dc', 'Cisco'], ['dc', 'Nokia'], ['campus', 'Cisco'], ['gpu', 'NVIDIA']] as const)('%s %s: one row per billed cable; no firewall on a spine', (uc, vendor) => {
    const { devices } = design(uc, vendor)
    const cabling = buildCabling(devices, DIST)
    const rows = physicalLinkRows(devices, cabling, buildOptics(devices, DIST), uc)
    expect(rows).toHaveLength(cabling.reduce((n, c) => n + c.quantity, 0))
    const layer = new Map(devices.map(d => [d.hostname, d.subLayer]))
    for (const r of rows) {
      const pair = [layer.get(r.from), layer.get(r.to)]
      expect(pair.includes('firewall') && pair.includes('spine')).toBe(false)
      expect(r.optic).not.toBe('—')
    }
    const m = mermaidDiagram(devices, cabling, uc)
    for (const d of devices.filter(x => x.subLayer === 'firewall')) expect(m).toContain(d.hostname)
    const drawn = [...m.matchAll(/---\|(?:(\d+)×)?/g)].reduce((n, e) => n + Number(e[1] ?? 1), 0)
    const peerLinks = cabling.filter(c => c.fromLayer === c.toLayer).reduce((n, c) => n + c.quantity, 0)
    expect(drawn).toBeGreaterThanOrEqual(rows.length - peerLinks)
    expect(drawn).toBeLessThanOrEqual(rows.length)
  })
})

describe('computed topology', () => {
  it('names the construct that pairs the devices, and the FHRP the configs run', () => {
    const tech = (v: string) => { const d = design('dc', v); return genComputedTopology('dc', d.devices, [], d.configs).mlagPairs[0].tech }
    expect([tech('Cisco'), tech('Arista'), tech('Dell EMC'), tech('Juniper')]).toEqual(['vPC', 'MLAG', 'VLT', 'EVPN ESI'])
    const fhrp = (v: string) => { const d = design('campus', v); return genComputedTopology('campus', d.devices, [], d.configs).fhrpVips[0].proto }
    expect([fhrp('Cisco'), fhrp('Juniper')]).toEqual(['HSRP', 'VRRP'])
  })
  it('DCI route-targets cover every stretched segment', () => {
    const d = design('multisite', 'Cisco')
    const segs = fabricOverlay('multisite', d.devices, ['storage']).segments
    expect(genComputedTopology('multisite', d.devices, ['storage'], d.configs).dci!.l2Rt.split(', ')).toHaveLength(segs.length)
  })
})
