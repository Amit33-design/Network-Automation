/**
 * Internet edge, DMZ and out-of-band tiers (AQ16). The original design engine
 * drew them for every data centre and campus; the React BOM had dropped them.
 */
import { siteGroups } from '@/lib/site-plan'
import { describe, it, expect } from 'vitest'
import type { BOMDevice, UseCase } from '@/types'
import { buildBOM, buildCabling, buildOptics, validateBOM } from '@/lib/bom'
import { firewallHandoffs, generateAllConfigs, junosMgmtIf, physicalPortMap } from '@/lib/configgen'
import { dmzSwitchPorts, dmzTrunkPorts, firewallEdge, LB_ADDR, oobPort, oobSwitchPorts } from '@/lib/perimeter'
import { stripComments } from '@/lib/config-text'
import { validateConfigs } from '@/lib/config-validator'
import { genVLANs } from '@/lib/ipam'
import { buildDesignTopology } from '@/components/HLDTopologyDiagram'
import { buildLLDTopology } from '@/components/LLDTopologyDiagram'

const VENDORS = ['Cisco', 'Arista', 'Juniper', 'Nokia', 'NVIDIA', 'Dell EMC', 'Extreme Networks', 'HPE Aruba', 'Palo Alto', 'Fortinet']
const FW_VENDORS = ['Cisco', 'Palo Alto', 'Fortinet', 'Juniper']

function design(vendor: string, useCase: UseCase = 'dc', extra: Record<string, unknown> = {}) {
  const { devices, grandTotal } = buildBOM({ useCase, scale: 'small', siteCode: 'T', vendorPrefs: vendor ? [vendor] : [], totalEndpoints: 500, ...extra } as Parameters<typeof buildBOM>[0])
  const configs = generateAllConfigs(devices, useCase)
  const of = (sub: string) => devices.filter(d => d.subLayer === sub)
  return { devices, grandTotal, configs, of, tiers: new Set(devices.map(d => d.subLayer)) }
}

function configures(cfg: string, iface: string): boolean {
  const text = cfg.includes('FMC POLICY MANIFEST') ? cfg : stripComments(cfg)
  const esc = iface.replace(/[/.]/g, m => '\\' + m)
  if (new RegExp(`(^|[^\\w/.-])${esc}(?![\\w/])`, 'm').test(text)) return true
  if (/^mgmt$/.test(iface)) return /^set deviceconfig system ip-address /m.test(text) || /^\s*interface mgmt\b/m.test(text)
  return /^\d+$/.test(iface) && [...text.matchAll(/\b(\d+)-(\d+)\b/g)].some(m => +m[1] <= +iface && +iface <= +m[2])
}

const CASES = [...VENDORS.map(v => [v, 'dc'] as const), ...VENDORS.map(v => [v, 'campus'] as const), ['Cisco', 'multisite'] as const, ['Juniper', 'multisite'] as const, ['Cisco', 'gpu'] as const, ['NVIDIA', 'gpu'] as const]

describe('which tiers a design has', () => {
  const EDGE = ['internet-edge', 'dmz-switch', 'firewall', 'oob-switch']
  it.each(['dc', 'multisite'] as const)('%s: edge, two firewall layers, DMZ with load balancers, out-of-band', uc => {
    const { tiers, of } = design('', uc)
    for (const t of [...EDGE, 'perimeter-fw', 'load-balancer', 'spine', 'leaf']) expect(tiers, t).toContain(t)
    for (const t of ['internet-edge', 'perimeter-fw', 'firewall', 'load-balancer', 'dmz-switch']) expect(of(t), t).toHaveLength(uc === 'multisite' ? 4 : 2) // a pair per data centre
  })
  it('campus: edge and one firewall layer, until two are chosen', () => {
    const one = design('', 'campus').tiers
    for (const t of EDGE) expect(one).toContain(t)
    expect(one).not.toContain('perimeter-fw')
    expect(design('', 'campus', { perimeterDesign: 'dmz' }).tiers).toContain('perimeter-fw')
  })
  it('gpu: out-of-band only', () => {
    const { tiers } = design('', 'gpu')
    expect(tiers).toContain('oob-switch')
    expect(tiers).not.toContain('internet-edge')
  })
  it('follows the choice, the size, the budget and a declined firewall', () => {
    expect(design('', 'dc', { perimeterDesign: 'single' }).tiers).not.toContain('perimeter-fw')
    expect(design('', 'dc', { totalEndpoints: 100 }).tiers).not.toContain('perimeter-fw')
    const smb = design('', 'dc', { budgetTier: 'smb' }).tiers
    expect(smb).not.toContain('internet-edge')
    expect(smb).toContain('firewall')
    expect(design('', 'dc', { firewallModel: 'none' }).tiers).not.toContain('internet-edge')
  })
})

describe.each(CASES)('%s %s perimeter', (vendor, uc) => {
  const { devices, configs, of } = design(vendor, uc)
  const map = physicalPortMap(devices, uc).filter(p => p.kind === 'perimeter' || p.kind === 'oob')
  const byHost = new Map(devices.map(d => [d.hostname, d]))

  it('every cable joins two interfaces the configs configure, each used once', () => {
    const used = new Set<string>()
    expect(map.length).toBeGreaterThan(0)
    for (const p of physicalPortMap(devices, uc)) for (const e of [p.a, p.b]) {
      const key = `${e.device} ${e.iface}`
      expect(used.has(key), `${key} is cabled twice`).toBe(false)
      used.add(key)
    }
    for (const p of map) for (const e of [p.a, p.b]) {
      expect(configures(configs[byHost.get(e.device)!.id], e.iface), `${e.device} does not configure ${e.iface}`).toBe(true)
    }
  })

  it('bills the cables the port plan uses, and no port past the switch', () => {
    const cab = buildCabling(devices, {} as never)
    const tier = (h: string) => byHost.get(h)!.subLayer
    const billed = (f: (a: string, b: string) => boolean) => cab.filter(c => f(c.fromLayer, c.toLayer)).reduce((n, c) => n + c.quantity, 0)
    const service = (a: string, b: string) => [a, b].some(t => t === 'dmz-switch' || t === 'oob-switch')
    expect(billed(service)).toBe(physicalPortMap(devices, uc).filter(p => service(tier(p.a.device), tier(p.b.device))).length)
    for (const s of of('dmz-switch')) expect(Math.max(0, ...dmzSwitchPorts(s, devices, uc).map(p => p.n))).toBeLessThan(Math.min(...dmzTrunkPorts(s)) - 1)
    for (const s of of('oob-switch')) expect(oobSwitchPorts(s, devices).length).toBeLessThanOrEqual(46)
    expect(of('oob-switch').flatMap(s => oobSwitchPorts(s, devices)).length).toBe(devices.filter(d => oobPort(d)).length)
  })

  it('both ends of a switch port are in the VLAN the plan names', () => {
    for (const s of of('dmz-switch')) for (const p of dmzSwitchPorts(s, devices, uc)) {
      expect(stripComments(configs[s.id])).toContain(p.vlan.name)
    }
  })

  it('configs pass validation, hold no real secret and speak their own dialect', () => {
    const r = validateConfigs({ configs, devices, useCase: uc })
    expect(r.checks.filter(c => c.severity === 'fail').map(c => `${c.id} ${c.detail}`)).toEqual([])
    const ids = new Set(['internet-edge', 'dmz-switch', 'load-balancer', 'oob-switch'].flatMap(t => of(t)).map(d => d.id))
    for (const d of devices.filter(x => ids.has(x.id))) {
      const c = stripComments(configs[d.id])
      expect(c).not.toMatch(/undefined|NaN|\[object/)
      if (d.vendor === 'Juniper') expect(c.split('\n').filter(l => l.trim() && !/^set /.test(l))).toEqual([])
      if (d.vendor === 'Extreme Networks') expect(c).not.toMatch(/switchport|^interface /m)
    }
    expect(validateBOM(devices, { useCase: uc }).filter(i => i.severity === 'error')).toEqual([])
    expect(buildOptics(devices, {} as never).every(o => o.totalPrice >= 0)).toBe(true)
  })

  it('both diagrams show every tier and connect the internet to a device', () => {
    // Several sites share one overview; every tier shows when one is chosen (AQ18).
    const hld = buildDesignTopology(siteGroups(devices)[0], uc, 'T', configs)
    const lld = buildLLDTopology(devices, uc, 'T', configs)
    const want = new Set(devices.map(d => d.subLayer))
    const seen = (names: string[]) => new Set(names.map(n => byHost.get(n)?.subLayer))
    for (const t of want) {
      expect(seen(hld.nodes.map(n => n.label)), `HLD ${t}`).toContain(t)
      expect(seen(lld.nodes.map(n => n.hostname)), `LLD ${t}`).toContain(t)
    }
    if (uc === 'gpu') return
    const isp = hld.nodes.filter(n => n.label.startsWith('INTERNET')).map(n => n.id)
    expect(isp.length).toBeGreaterThan(0)
    for (const id of isp) expect(hld.links.some(l => l.from === id)).toBe(true)
    // Nothing overlaps: each row is below the last.
    const zones = lld.zones
    zones.forEach((z, i) => { if (i) expect(z.yStart).toBeGreaterThanOrEqual(zones[i - 1].yEnd) })
  })
})

describe.each(FW_VENDORS)('%s two-layer firewall addressing', vendor => {
  const { devices, configs, of } = design(vendor)
  const has = (d: BOMDevice, ip: string) => new RegExp(`(?<![\\d.])${ip.replace(/\./g, '\\.')}(?![\\d])`).test(configs[d.id])
  const [outer, inner] = [of('perimeter-fw'), of('firewall')]

  it('each layer routes to an address the other holds', () => {
    const e = firewallEdge(inner[0], devices)
    const h = firewallHandoffs(outer[0], devices, 'dc')[0]
    expect(h.peerIp).toBe(e.outside!.ip)
    expect(h.fwIp).toBe(e.gateway)
    for (const f of outer) { expect(has(f, h.fwIp)).toBe(true); expect(has(f, h.peerIp)).toBe(true) }
    for (const f of inner) { expect(has(f, e.outside!.ip)).toBe(true); expect(has(f, e.gateway!)).toBe(true) }
  })

  it('only the perimeter layer translates and owns the DMZ', () => {
    const nat = /set nat enable|nat rules INSIDE-PAT|source-nat interface|dynamic {2}source INSIDE-NETS/
    for (const f of outer) { expect(configs[f.id]).toMatch(nat); expect(has(f, '10.96.10.1')).toBe(true); expect(has(f, LB_ADDR.vip)).toBe(true) }
    for (const f of inner) { expect(configs[f.id]).not.toMatch(nat); expect(has(f, '10.96.10.1')).toBe(false) }
  })

  it('lets the load balancers, and only them, reach the servers', () => {
    for (const f of [...outer, ...inner]) expect(configs[f.id]).toMatch(/10\.96\.10\.0(\/24| 255\.255\.255\.0)/)
    for (const l of of('load-balancer')) expect(configs[l.id]).toContain('gw 10.96.10.1')
  })

  it('the two clusters never share an HA group on their common VLAN', () => {
    const id = (d: BOMDevice) => /group-id (\d+)|cluster-id (\d+)|failover link: .*ip=(\S+)/.exec(configs[d.id])?.slice(1).find(Boolean)
    expect(id(outer[0])).toBeTruthy()
    expect(id(outer[0])).not.toBe(id(inner[0]))
  })
})

it('names a management port each Junos platform has', () => {
  expect(['QFX5120-48Y', 'EX4650-48Y', 'EX4400-48T', 'QFX5130-32CD', 'SRX4600', 'MX204'].map(junosMgmtIf)).toEqual(['em0', 'em0', 'me0', 're0:mgmt-0', 'fxp0', 'fxp0'])
  const { configs, of } = design('Juniper')
  for (const d of [...of('spine'), ...of('leaf')]) expect(configs[d.id]).not.toContain('fxp0')
})

describe('internet edge routers', () => {
  it.each(['Cisco', 'Juniper'])('%s: one provider each, the shared gateway the firewalls use, and only our prefix announced', vendor => {
    const { configs, of } = design(vendor)
    const [a, b] = of('internet-edge').map(d => configs[d.id])
    expect(a).toContain('<CHANGE-ME-isp1-peer-ip>')
    expect(b).toContain('<CHANGE-ME-isp2-peer-ip>')
    for (const c of [a, b]) {
      expect(c).toContain('<CHANGE-ME-outside-gateway>')
      expect(c).toMatch(vendor === 'Juniper' ? /export TO-ISP/ : /prefix-list PL-OWN out/)
    }
    for (const f of of('perimeter-fw')) expect(configs[f.id]).toContain('<CHANGE-ME-outside-gateway>')
    expect(a).toContain('<CHANGE-ME-outside-rtr2-ip>')
    expect(b).toContain('<CHANGE-ME-outside-rtr1-ip>')
  })
  it('keeps management out of the internet routing table', () => {
    const { configs, of } = design('Cisco')
    const c = configs[of('internet-edge')[0].id]
    for (const l of c.split('\n').filter(x => /^(ntp server|logging host|snmp-server host|ip name-server)/.test(x))) expect(l).toMatch(/vrf Mgmt-intf/)
  })
})

it('a large fabric spreads management over chained out-of-band switches, one port per device', () => {
  const { devices, of } = design('Cisco', 'dc', { totalEndpoints: 4000 })
  const sws = of('oob-switch')
  expect(sws.length).toBeGreaterThan(1)
  const served = sws.flatMap(s => oobSwitchPorts(s, devices).map(p => p.peer.hostname))
  expect(new Set(served).size).toBe(served.length)
  expect(served.length).toBe(devices.filter(d => oobPort(d)).length)
  const chain = physicalPortMap(devices, 'dc').filter(p => [p.a, p.b].every(e => sws.some(s => s.hostname === e.device)))
  expect(chain).toHaveLength(sws.length - 1)
})

it('IPAM lists the perimeter VLANs a design has, and none it lacks', () => {
  const ids = (uc: UseCase, x = {}) => genVLANs(uc, design('', uc, x).devices).map(v => v.id)
  expect(ids('dc')).toEqual(expect.arrayContaining([3000, 3010, 3020]))
  expect(ids('dc', { perimeterDesign: 'single' })).not.toContain(3020)
  expect(ids('dc', { budgetTier: 'smb' })).not.toContain(3000)
})
