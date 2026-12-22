import { describe, it, expect } from 'vitest'
import { buildCabling, buildDeviceList, validateBOM } from '@/lib/bom'
import { generateAllConfigs, physicalPortMap } from '@/lib/configgen'
import { SITE_VLANS, siteLan } from '@/lib/branch'
import { genIPBlocks, genIPRows, genVLANs } from '@/lib/ipam'
import { codeOnlyConfigs } from '@/lib/design-caption'
import { buildTopology } from '@/components/HLDTopologyDiagram'
import { buildLLDTopology } from '@/components/LLDTopologyDiagram'
import { validateConfigs } from '@/lib/config-validator'
import { useAppStore } from '@/store/useAppStore'
import type { UseCase } from '@/types'

const design = (vendor: string, useCase: UseCase, extra = {}) => {
  const devices = buildDeviceList({ useCase, scale: 'small', siteCode: 'IAD', totalEndpoints: 200, numSites: 3, vendorPrefs: [vendor], ...extra })
  const configs = codeOnlyConfigs(generateAllConfigs(devices, useCase))
  return { devices, configs, of: (t: string) => devices.filter(d => d.subLayer === t) }
}

const CASES: Array<[string, UseCase, object?]> = [
  ['Cisco', 'wan'], ['Juniper', 'wan'], ['Arista', 'wan'], ['HPE Aruba', 'wan'], ['Extreme Networks', 'wan'],
  ['Cisco', 'wan', { budgetTier: 'smb' }], ['Cisco', 'multicloud'], ['Juniper', 'multicloud'], ['Cisco', 'aviatrix'],
]

describe.each(CASES)('%s %s %o sites', (vendor, useCase, extra = {}) => {
  const { devices, configs, of } = design(vendor, useCase, extra)

  it('has a router pair and a switch pair per site, all cabled and billed', () => {
    expect(of('wan-edge')).toHaveLength(6)
    expect(of('site-switch')).toHaveLength(6)
    const map = physicalPortMap(devices, useCase)
    for (const r of of('wan-edge')) {
      const s = siteLan(r, devices)!
      expect(map.some(p => p.a.device === r.hostname && p.b.device === s.sw.hostname)).toBe(true)
    }
    const ends = map.flatMap(p => [p.a, p.b]).map(e => `${e.device} ${e.iface}`)
    expect(new Set(ends).size).toBe(ends.length)
    const billed = buildCabling(devices, {} as never).filter(c => c.toLayer === 'site-switch').reduce((n, c) => n + c.quantity, 0)
    expect(billed).toBe(map.length)
  })

  it('configures both ends of every cable', () => {
    const cfg = new Map(devices.map(d => [d.hostname, configs[d.id] ?? '']))
    for (const p of physicalPortMap(devices, useCase)) for (const e of [p.a, p.b]) {
      const named = new RegExp(`(?:^|[\\s,])${e.iface.replace(/[/.]/g, '\\$&')}(?![\\d/])`, 'm')
      expect(cfg.get(e.device), `${e.device} ${e.iface}`).toMatch(named)
    }
  })

  it('gives each site one gateway, held by both routers with one preferred', () => {
    const vips = new Set<string>()
    for (let i = 0; i < 6; i += 2) {
      const [a, b] = of('wan-edge').slice(i, i + 2).map(r => ({ s: siteLan(r, devices)!, cfg: configs[r.id] }))
      expect(a.s.lan.vip).toBe(b.s.lan.vip)
      expect(a.s.lan.ip).not.toBe(b.s.lan.ip)
      // The gateway address sits on the interface that is cabled to the switch.
      for (const x of [a, b]) {
        const at = x.cfg.search(new RegExp(`${x.s.lan.routerIf.replace(/[/.]/g, '\\$&')}\\b(?:(?!interface )[^])*?${x.s.lan.ip.replace(/\./g, '\\.')}[ /]`))
        expect(at, x.s.lan.routerIf).toBeGreaterThan(-1)
      expect(x.cfg).toContain(x.s.lan.vip); expect(x.cfg).toContain(x.s.lan.ip) }
      expect(a.cfg).toMatch(/priority 110/)
      expect(b.cfg).toMatch(/priority 100/)
      vips.add(a.s.lan.vip)
    }
    expect(vips.size).toBe(3)
  })

  it('passes validation without a warning', () => {
    const { checks } = validateConfigs({ configs: generateAllConfigs(devices, useCase), devices, useCase })
    expect(checks.filter(c => c.severity === 'fail' || c.severity === 'warn').map(c => `${c.id} ${c.detail}`)).toEqual([])
  })

  it('draws every site tier on both diagrams, with outside parties marked external', () => {
    const hld = buildTopology(devices, useCase, '', [], 'IAD', configs)
    const names = hld.nodes.map(n => n.label)
    for (const d of [...of('wan-edge'), ...of('site-switch')]) expect(names).toContain(d.hostname)
    expect(hld.nodes.filter(n => !devices.some(d => d.hostname === n.label)).every(n => n.vendor === 'External')).toBe(true)
    expect(names).toContain('SITE 3 USERS')
    const flow = hld.flows.find(f => f.id === 'wan')!
    for (let i = 0; i + 1 < flow.nodeSeq.length; i++) {
      const [x, y] = [flow.nodeSeq[i], flow.nodeSeq[i + 1]]
      expect(hld.links.some(l => (l.from === x && l.to === y) || (l.from === y && l.to === x)), `${x} to ${y}`).toBe(true)
    }
    const lld = buildLLDTopology(devices, useCase, 'IAD', configs)
    for (const d of [...of('wan-edge'), ...of('site-switch')]) expect(lld.nodes.map(n => n.hostname)).toContain(d.hostname)
  })

  it('exports the same LAN subnets and addresses to the IP plan', () => {
    const vlans = genVLANs(useCase, devices)
    expect(vlans.filter(v => v.id === SITE_VLANS.lan.id).map(v => v.subnet)).toEqual(['10.101.0.0/24', '10.101.1.0/24', '10.101.2.0/24'])
    const text = new Map(devices.map(d => [d.hostname, configs[d.id] ?? '']))
    const rows = genIPRows(useCase, devices).filter(r => r.layer === 'WAN edge' || r.layer === 'Site switch')
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) expect(text.get(r.device), `${r.device} ${r.iface}`).toContain(r.ip)
    expect(genIPBlocks(useCase, 200, 3, devices).map(b => b.label)).not.toContain('CORPORATE DATA')
  })
})

it('LAN and guest subnets stay apart at 200 sites', () => {
  const { of, devices } = design('Cisco', 'wan', { numSites: 200 })
  const nets = of('wan-edge').filter((_, i) => i % 2 === 0).flatMap(r => { const s = siteLan(r, devices)!; return [s.lan.net, s.guest!.net] })
  expect(new Set(nets).size).toBe(400)
})

it('Juniper advertises only the site prefix to the provider', () => {
  const { of, configs } = design('Juniper', 'wan')
  const cfg = configs[of('wan-edge')[2].id]
  expect(cfg).toContain('group WAN-PEERS export ADVERTISE-SITE')
  expect(cfg).toContain('route-filter 10.101.1.0/24 exact')
})

it('draws the exchange and the clouds the user named, with a gateway in each cloud', () => {
  const { devices, of } = design('Cisco', 'multicloud', { cloudProviders: ['AWS', 'Azure', 'GCP', 'OCI'] })
  expect(of('cloud-gw').length).toBeGreaterThanOrEqual(4)
  const t = buildTopology(devices, 'multicloud', '', [], 'IAD', undefined, { cloudProviders: ['AWS', 'Azure', 'GCP', 'OCI'], coloProvider: 'Equinix' })
  const byLabel = (l: string) => t.nodes.find(n => n.label === l)!
  for (const c of ['AWS', 'AZURE', 'GCP', 'OCI']) expect(t.links.some(l => l.from === byLabel(c).id), c).toBe(true)
  const colo = byLabel('EQUINIX').id
  expect(t.links.some(l => l.to === colo)).toBe(true)
  expect(t.links.filter(l => l.from === colo).length).toBe(of('wan-edge').length)
  expect(buildTopology(devices, 'multicloud', '', [], 'IAD').nodes.map(n => n.label)).toContain('INTERNET')
})

it('warns when a site has more users than ports, or when a WAN has one site', () => {
  const msgs = (n: number, ep: number) => validateBOM(design('Cisco', 'wan', { numSites: n, totalEndpoints: ep }).devices, { totalEndpoints: ep, bandwidthPerServer: '1G', oversubscription: 3, useCase: 'wan' } as never).map(i => i.message).join('\n')
  expect(msgs(4, 4000)).toMatch(/1000 endpoints per site/)
  expect(msgs(4, 200)).not.toMatch(/endpoints per site/)
  expect(msgs(1, 50)).toMatch(/one site/)
})

it('choosing a WAN starts with four sites, and a site count the user set is kept', () => {
  const st = () => useAppStore.getState()
  st().setNumSites(1); st().setUseCase('dc'); st().setUseCase('wan')
  expect(st().numSites).toBe(4)
  st().setUseCase('dc')
  expect(st().numSites).toBe(1)
  st().setNumSites(9); st().setUseCase('wan')
  expect(st().numSites).toBe(9)
})
