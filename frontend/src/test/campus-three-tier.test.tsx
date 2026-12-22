/**
 * AQ14/AQ15 — a campus is core, distribution, access, firewalls and wireless.
 * The BOM had no core, no controllers and no access points, and a small campus
 * had no firewall either, so no diagram could show them.
 */
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { BOMDevice } from '@/types'
import { buildBOM, buildCabling, buildOptics, validateBOM, deviceRackUnits } from '@/lib/bom'
import {
  generateAllConfigs, physicalPortMap, campusBlocks, campusCoreLinks, coreInterconnect, handoffPeers, firewallHandoffs,
  fabricInterfaceView, wlcLinks, accessApPorts, wirelessControl, WLAN_VLANS,
} from '@/lib/configgen'
import { validateConfigs } from '@/lib/config-validator'
import { stripComments } from '@/lib/config-text'
import { genIPRows, genVLANs } from '@/lib/ipam'
import { buildDesignTopology } from '@/components/HLDTopologyDiagram'
import { buildLLDTopology } from '@/components/LLDTopologyDiagram'
import { Step2Requirements } from '@/pages/Step2Requirements'
import { useAppStore } from '@/store/useAppStore'

const VENDORS = ['Cisco', 'Arista', 'Juniper', 'Fortinet', 'HPE Aruba', 'Extreme Networks']
type Opts = { n?: number; topology?: '' | 'three-tier' | 'collapsed'; wireless?: '' | 'none'; budget?: string }
const design = (vendor: string, { n = 500, topology = '', wireless = '', budget }: Opts = {}) => {
  const state = {
    useCase: 'campus', scale: 'small', siteCode: 'T', vendorPrefs: vendor ? [vendor] : [], totalEndpoints: n,
    campusTopology: topology, campusWireless: wireless, budgetTier: budget,
  } as unknown as Parameters<typeof buildBOM>[0]
  const { devices } = buildBOM(state)
  return { state, devices, configs: generateAllConfigs(devices, 'campus'), cabling: buildCabling(devices, {} as never) }
}
const of = (devices: BOMDevice[], sub: string) => devices.filter(d => d.subLayer === sub)

describe('which tiers a campus gets', () => {
  it('a default campus has firewalls, core, distribution, access, controllers and access points', () => {
    const { devices } = design('')
    for (const [sub, n] of [['firewall', 2], ['core', 2], ['distribution', 2], ['wlc', 2]] as const) expect(of(devices, sub), sub).toHaveLength(n)
    expect(of(devices, 'access').length).toBeGreaterThan(0)
    expect(of(devices, 'ap')).toHaveLength(17) // ceil(500 / 30)
  })
  it('a small site collapses the core, and the choice overrides the default both ways', () => {
    expect(of(design('Cisco', { n: 100 }).devices, 'core')).toHaveLength(0)
    expect(of(design('Cisco', { n: 100, topology: 'three-tier' }).devices, 'core')).toHaveLength(2)
    expect(of(design('Cisco', { topology: 'collapsed' }).devices, 'core')).toHaveLength(0)
  })
  it('several distribution pairs get a core without being asked', () => {
    const { devices } = design('Cisco', { n: 5000 })
    expect(campusBlocks(devices).length).toBeGreaterThan(1)
    expect(of(devices, 'core')).toHaveLength(2)
  })
  it('wired only removes every wireless device and VLAN', () => {
    const { devices, configs } = design('Cisco', { wireless: 'none' })
    expect(devices.filter(d => d.subLayer === 'ap' || d.subLayer === 'wlc')).toEqual([])
    expect(genVLANs('campus', devices).some(v => v.id === WLAN_VLANS.ap.id)).toBe(false)
    expect(Object.values(configs).join('\n')).not.toMatch(/AP-MGMT|WLAN-CORP/)
  })
  it.each(VENDORS)('%s: the controller matches the platform that manages its access points', vendor => {
    const { devices, configs, state } = design(vendor)
    const mode = wirelessControl(devices)!.mode
    expect(mode).toBe(vendor === 'Cisco' ? 'wlc' : vendor === 'Fortinet' ? 'fortigate' : 'cloud')
    expect(of(devices, 'wlc').length).toBe(mode === 'wlc' ? 2 : 0)
    if (mode === 'fortigate') expect(configs[of(devices, 'firewall')[0].id]).toMatch(/config wireless-controller wtp-profile/)
    if (mode === 'cloud') expect(validateBOM(devices, state as never).some(i => /subscription is not in this BOM/.test(i.message))).toBe(true)
  })
  it('access points consume access ports, are not racked, and get no config', () => {
    const { devices, configs } = design('Cisco', { n: 2000 })
    expect(of(devices, 'access').length).toBeGreaterThan(of(design('Cisco', { n: 2000, wireless: 'none' }).devices, 'access').length)
    for (const a of of(devices, 'ap')) { expect(deviceRackUnits(a)).toBe(0); expect(configs[a.id]).toBeFalsy() }
  })
})

describe.each(VENDORS)('%s three-tier campus', vendor => {
  const one = design(vendor), many = design(vendor, { n: 5000 })

  it('both ends of every core link configure the matching /31', () => {
    for (const { devices, configs } of [one, many]) {
      const nets = new Set<string>()
      for (const c of of(devices, 'core')) {
        const links = campusCoreLinks(c, devices)
        expect(links).toHaveLength(of(devices, 'distribution').length)
        for (const l of links) {
          expect(stripComments(configs[c.id]), `${c.hostname} ${l.name}`).toContain(l.localIp)
          expect(stripComments(configs[l.peer.id]), `${l.peer.hostname} ${l.peerName}`).toContain(l.peerIp)
          nets.add(l.net)
        }
        const icl = coreInterconnect(c, devices)!
        expect(stripComments(configs[c.id])).toContain(icl.localIp)
        expect(coreInterconnect(icl.peer, devices)!.localIp).toBe(icl.peerIp)
      }
      expect(nets.size).toBe(2 * of(devices, 'distribution').length)
    }
  })

  it('the firewalls land on the core only, and route every block through both cores', () => {
    const { devices, configs, cabling } = many
    expect(handoffPeers(devices, 'campus').role).toBe('core')
    expect(cabling.some(c => c.fromLayer === 'firewall' && c.toLayer === 'distribution')).toBe(false)
    const hs = firewallHandoffs(of(devices, 'firewall')[0], devices, 'campus')
    expect(hs.map(h => h.peer.subLayer)).toEqual(['core', 'core'])
    const fw = configs[of(devices, 'firewall')[0].id]
    for (const b of campusBlocks(devices)) expect(fw.split(b.mgmt.net).length - 1, b.mgmt.net).toBeGreaterThanOrEqual(2)
    for (const d of of(devices, 'distribution')) expect(stripComments(configs[d.id])).not.toMatch(/10\.98\./)
  })

  it('carries no user VLAN to the core', () => {
    for (const c of of(one.devices, 'core')) expect(stripComments(one.configs[c.id])).not.toMatch(/\b(DATA|VOICE|AP-MGMT|WLAN-CORP)\b/)
  })

  it('wires what it bills, with one cable per port', () => {
    for (const { devices, cabling } of [one, many]) {
      const pairs = physicalPortMap(devices, 'campus')
      for (const [from, to] of [['core', 'distribution'], ['core', 'core'], ['access', 'ap'], ['distribution', 'wlc'], ['wlc', 'wlc'], ['firewall', 'core']]) {
        const tier = (h: string) => devices.find(d => d.hostname === h)!.subLayer
        const wired = pairs.filter(p => [tier(p.a.device), tier(p.b.device)].sort().join() === [from, to].sort().join()).length
        expect(wired, `${from}-${to}`).toBe(cabling.find(c => c.fromLayer === from && c.toLayer === to)?.quantity ?? 0)
      }
      const ports = pairs.flatMap(p => [p.a, p.b]).map(e => `${e.device} ${e.iface}`)
      expect(ports.filter((p, i) => ports.indexOf(p) !== i)).toEqual([])
    }
  })

  it('puts every access point in the AP VLAN, on a port that is not a user port', () => {
    const { devices, configs } = one
    const placed = of(devices, 'access').flatMap(a => accessApPorts(a, devices).map(p => {
      expect(configs[a.id], `${a.hostname} ${p.name}`).toContain(p.ap.hostname)
      return p.ap.id
    }))
    expect(placed.sort()).toEqual(of(devices, 'ap').map(d => d.id).sort())
    for (const d of [...of(devices, 'access'), ...of(devices, 'distribution')]) expect(configs[d.id]).toContain('AP-MGMT')
  })

  it('passes the config validator with no failure or warning', () => {
    for (const { devices, configs } of [one, many]) {
      const r = validateConfigs({ configs, devices, useCase: 'campus' } as never)
      expect(r.checks.filter(c => /fail|warn/i.test(c.severity)).map(c => `${c.id} ${c.detail}`)).toEqual([])
    }
  })

  it('every address in the IPAM plan is in that device’s config', () => {
    const { devices, configs } = one
    for (const r of genIPRows('campus', devices)) {
      const d = devices.find(x => x.hostname === r.device)
      if (!d || !['core', 'wlc', 'distribution'].includes(d.subLayer) || r.ip.includes('CHANGE-ME')) continue
      expect(stripComments(configs[d.id]), `${r.device} ${r.iface}`).toContain(r.ip)
    }
  })

  it('both diagrams show every tier, linked top to bottom', () => {
    for (const { devices, configs } of [one, many]) {
      const want = [...new Set(devices.map(d => d.subLayer))]
      const hld = buildDesignTopology(devices, 'campus', 'T', configs)
      const lld = buildLLDTopology(devices, 'campus', 'T', configs)
      const sub = (h: string) => devices.find(d => d.hostname === h)?.subLayer
      for (const t of [hld, lld]) {
        const nodes = (t.nodes as Array<{ id: string; label?: string; hostname?: string }>).map(n => ({ id: n.id, hostname: n.hostname ?? n.label! }))
        expect([...new Set(nodes.map(n => sub(n.hostname)).filter(Boolean))].sort()).toEqual([...want].sort())
        const ids = new Map(nodes.map(n => [n.id, sub(n.hostname)]))
        const drawn = new Set((t.links as Array<{ from: string; to: string }>).map(l => [ids.get(l.from), ids.get(l.to)].sort().join()))
        for (const e of ['core,firewall', 'core,distribution', 'access,distribution', 'access,ap']) expect([...drawn], e).toContain(e)
        if (want.includes('wlc')) expect([...drawn]).toContain('distribution,wlc')
      }
      expect(lld.zones.find(z => z.id === 'z-fw')!.sublabel).toMatch(/to the core/)
    }
  })
})

describe('Catalyst 9800 pair', () => {
  const { devices, configs } = design('Cisco')
  const [a, b] = of(devices, 'wlc')
  it('is one SSO controller: same name and address, one chassis number each, one distribution switch each', () => {
    for (const c of [a, b]) {
      expect(configs[c.id]).toMatch(new RegExp(`^hostname ${a.hostname}$`, 'm'))
      expect(configs[c.id]).toContain(`ip address ${WLAN_VLANS.wlc.ip} 255.255.255.0`)
      expect(configs[c.id]).toMatch(/chassis 1 address 10\.255\.98\.11 chassis 2 address 10\.255\.98\.12/)
    }
    expect(configs[b.id]).toMatch(/chassis 1 renumber 2/)
    expect(wlcLinks(devices).map(l => l.dist.hostname)).toEqual(of(devices, 'distribution').map(d => d.hostname))
  })
  it('its trunk and the distribution port-channel carry the same VLANs, whose gateways the pair owns', () => {
    const allowed = (c: string, po: string) => new RegExp(`interface ${po}\\n(?:  .*\\n)*?  switchport trunk allowed vlan (\\S+)`).exec(c)![1]
    const dist = configs[of(devices, 'distribution')[0].id]
    expect(allowed(configs[a.id], 'Port-channel1')).toBe(allowed(dist, 'Port-channel98'))
    for (const v of [WLAN_VLANS.corp, WLAN_VLANS.guest, WLAN_VLANS.wlc]) expect(dist).toMatch(new RegExp(`standby ${v.id} ip `))
    // Client VLANs are tunnelled, so no access switch carries them.
    expect(configs[of(devices, 'access')[0].id]).not.toMatch(/WLAN-/)
  })
  it('uses WPA3 with protected frames and no hardcoded key', () => {
    expect(configs[a.id]).toMatch(/security wpa akm dot1x-sha256\n  security pmf mandatory/)
    expect(configs[a.id]).not.toMatch(/\bpsk\b/)
  })
  it('sits on one pair only when the campus has several', () => {
    const m = design('Cisco', { n: 5000 })
    const holders = of(m.devices, 'distribution').filter(d => /WLAN-CORP/.test(m.configs[d.id])).map(d => d.hostname)
    expect(holders).toEqual(campusBlocks(m.devices)[0].dists.map(d => d.hostname))
  })
})

describe('procurement and inputs', () => {
  // Two data centres is the least a multisite design has; each gets its own pair (AQ18).
  it.each([['campus', 2], ['dc', 2], ['multisite', 4]])('a default %s design has a perimeter firewall pair, unless declined', (useCase, pair) => {
    const fws = (firewallModel?: string) => buildBOM({ useCase, scale: 'small', siteCode: 'T', totalEndpoints: 500, firewallModel } as never).devices.filter(d => d.subLayer === 'firewall').length
    expect([fws(), fws('none')]).toEqual([pair, 0])
  })
  it('bills no fibre module into a copper port on a small Cisco site', () => {
    const { cabling, devices } = design('Cisco', { n: 100, budget: 'smb' })
    expect(cabling.find(c => c.toLayer === 'wlc' && c.fromLayer === 'distribution')!.cableType).toBe('Cat6A')
    expect(buildOptics(devices, {} as never).some(o => /wlc|ap/.test(String((o as { usedFor?: string }).usedFor ?? '')))).toBe(false)
  })
  it.each(['smb', 'mid', 'enterprise', 'hyperscale'])('%s budget: core, distribution and access come from one vendor', budget => {
    for (const v of VENDORS) {
      const { devices } = design(v, { budget, topology: 'three-tier' })
      expect(new Set(devices.filter(d => ['core', 'distribution', 'access', 'ap'].includes(d.subLayer)).map(d => d.vendor)).size, v).toBe(1)
    }
  })
  it('Step 2 offers the campus choices for a campus only, and stores them', () => {
    useAppStore.setState({ useCase: 'dc' })
    const { rerender } = render(<Step2Requirements />)
    expect(screen.queryByText('Campus Design')).toBeNull()
    useAppStore.setState({ useCase: 'campus', campusTopology: '', campusWireless: '' })
    rerender(<Step2Requirements />)
    fireEvent.click(screen.getByText('Collapsed core'))
    fireEvent.click(screen.getByText('Wired only'))
    expect([useAppStore.getState().campusTopology, useAppStore.getState().campusWireless]).toEqual(['collapsed', 'none'])
  })
  it('the interface view names the controllers’ shared address', () => {
    const { devices } = design('Cisco')
    expect(fabricInterfaceView(of(devices, 'wlc')[0], devices, 'campus')[0].ip).toBe('10.255.98.10/24')
  })
})
