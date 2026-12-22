import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { buildBOM, buildCabling } from '@/lib/bom'
import { borderLeaves, generateAllConfigs, physicalPortMap } from '@/lib/configgen'
import { configAsn, codeOnlyConfigs } from '@/lib/design-caption'
import { bgpSessions, routePropagation } from '@/lib/routing-design'
import { dciPortMap, dciSpinePeers } from '@/lib/dci'
import { MAX_FABRIC_SITES, readdress, siteAggregate, siteGroups } from '@/lib/site-plan'
import { genIPRows, genVLANs } from '@/lib/ipam'
import { expandCablePlan } from '@/lib/netbox-dcim'
import { validateConfigs } from '@/lib/config-validator'
import { failureImpact, cableGraph } from '@/lib/failure-sim'
import { computeRackLayout } from '@/components/RackElevation'
import { HLDTopologyDiagram, buildDesignTopology } from '@/components/HLDTopologyDiagram'
import { LLDTopologyDiagram, buildLLDTopology } from '@/components/LLDTopologyDiagram'

/** AQ18: a multisite design is one complete data centre per site, joined over the WAN. */
const VENDORS = ['Cisco', 'Arista', 'Juniper', 'Nokia', 'Dell EMC', 'Extreme Networks', 'HPE Aruba']

function design(vendor = 'Cisco', numSites = 3, more: Record<string, unknown> = {}) {
  const bom = buildBOM({ useCase: 'multisite', scale: 'small', siteCode: 'IAD', totalEndpoints: 300, numSites, vendorPrefs: [vendor], ...more } as never)
  const configs = codeOnlyConfigs(generateAllConfigs(bom.devices, 'multisite'))
  return { ...bom, cabling: buildCabling(bom.devices, {} as never), configs, sites: siteGroups(bom.devices) }
}
const num = (ip: string) => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0)
const inside = (ip: string, net: string, len: number) => Math.floor(num(ip) / 2 ** (32 - len)) === Math.floor(num(net) / 2 ** (32 - len))
const owned = (cfg: string) => new Set([...cfg.matchAll(/(?:ip address|ipaddress|address|ip-prefix)\s+(10\.\d+\.\d+\.\d+)/g)].map(m => m[1]))

describe('site plan', () => {
  it('leaves site 1 alone and moves later sites, once only', () => {
    const line = 'neighbor 10.255.1.1 remote-as 65000 via 10.99.0.4/31 vtep 10.254.0.1'
    expect(readdress(line, 0)).toBe(line)
    const moved = readdress(line, 1)
    expect(moved).toBe('neighbor 10.161.1.1 remote-as 4200001000 via 10.161.128.4/31 vtep 10.161.16.1')
    expect(readdress(moved, 1)).toBe(moved)
  })
  it('keeps route-targets, which every site shares', () => {
    expect(readdress('route-target both 65100:10010', 2)).toBe('route-target both 65100:10010')
  })
  it('names provider and public values per site, and the shared AS number once', () => {
    expect(readdress('<CHANGE-ME-isp1-peer-ip> <CHANGE-ME-public-asn> <CHANGE-ME-ntp-primary>', 1))
      .toBe('<CHANGE-ME-s2-isp1-peer-ip> <CHANGE-ME-public-asn> <CHANGE-ME-ntp-primary>')
  })
})

describe('every site is a complete data centre', () => {
  it.each([2, 3, 5])('%i sites', n => {
    const { sites } = design('Cisco', n, { totalEndpoints: 1200 })
    expect(sites).toHaveLength(n)
    const shape = (g: typeof sites[0]) => g.filter(d => d.subLayer !== 'sdwan-controller').map(d => `${d.subLayer}:${d.model}`).join()
    for (const g of sites) {
      expect(shape(g)).toBe(shape(sites[0]))
      for (const sub of ['internet-edge', 'perimeter-fw', 'dmz-switch', 'firewall', 'spine', 'leaf', 'wan-edge', 'oob-switch']) {
        expect(g.filter(d => d.subLayer === sub).length, sub).toBeGreaterThanOrEqual(sub === 'oob-switch' ? 1 : 2)
      }
    }
  })
  it('never exceeds the addressable number of sites', () => {
    expect(design('Cisco', 40).sites).toHaveLength(MAX_FABRIC_SITES)
  })
  it('hostnames and ids are unique', () => {
    const { devices } = design('Cisco', 5)
    expect(new Set(devices.map(d => d.hostname)).size).toBe(devices.length)
    expect(new Set(devices.map(d => d.id)).size).toBe(devices.length)
  })
})

describe.each(VENDORS)('%s interconnect', vendor => {
  const d = design(vendor)
  it('no two sites share a fabric address or a spine AS number', () => {
    const per = d.sites.map(g => new Set(g.flatMap(x => [...owned(d.configs[x.id] ?? '')])
      // The tenant block is stretched, and 10.0.0.0/8 names all private space.
      .filter(ip => !/^10\.(?:10\.|0\.0\.0$)/.test(ip))))
    for (let i = 0; i < per.length; i++) for (let j = i + 1; j < per.length; j++) {
      expect([...per[i]].filter(ip => per[j].has(ip))).toEqual([])
    }
    const asns = d.sites.map(g => configAsn(d.configs[g.find(x => x.subLayer === 'spine')!.id]))
    expect(new Set(asns).size).toBe(3)
  })
  it('one prefix per site covers its loopbacks and tunnel endpoints', () => {
    const rows = genIPRows('multisite', d.devices)
    for (const g of d.sites) {
      const a = siteAggregate(g[0].site!)
      const lo = rows.filter(r => ['Spine', 'Leaf'].includes(r.layer) && /^10\./.test(r.ip) && !/–/.test(r.ip) && g.some(x => x.hostname === r.device))
      expect(lo.length).toBeGreaterThan(4)
      for (const r of lo) expect(inside(r.ip, a.net, a.len), `${r.device} ${r.ip}`).toBe(true)
    }
  })
  it('every session between sites and toward the WAN is configured at both ends', () => {
    const asn = new Map(d.devices.map(x => [x.hostname, configAsn(d.configs[x.id] ?? '')]))
    const has = (from: string, ip: string, as: string) => bgpSessions(d.configs[d.devices.find(x => x.hostname === from)!.id]).some(s => s.ip === ip && s.remoteAs === as)
    const spines = d.sites.flatMap(g => g.filter(x => x.subLayer === 'spine').slice(0, 2))
    const ip = (h: string) => genIPRows('multisite', d.devices).find(r => r.device === h && r.iface === 'Loopback0')!.ip
    for (const s of spines) {
      const peers = dciSpinePeers(s, d.devices)
      expect(peers).toHaveLength(4)
      for (const p of peers) expect(has(s.hostname, ip(p.dev.hostname), asn.get(p.dev.hostname)!), `${s.hostname} → ${p.dev.hostname}`).toBe(true)
    }
    for (const g of d.sites) {
      const links = dciPortMap(g)
      expect(links).toHaveLength(4)
      const border = borderLeaves(g).map(x => x.hostname)
      for (const l of links) {
        const [leaf, router] = border.includes(l.a.device) ? [l.a, l.b] : [l.b, l.a]
        expect(border).toContain(leaf.device)
        const lc = d.configs[d.devices.find(x => x.hostname === leaf.device)!.id]
        const rc = d.configs[d.devices.find(x => x.hostname === router.device)!.id]
        // Both ends name the port, and each has a session to an address the other owns.
        expect(rc, router.iface).toContain(router.iface)
        const near = bgpSessions(lc).find(s => owned(rc).has(s.ip) && s.remoteAs === asn.get(router.device))
        const far = bgpSessions(rc).find(s => owned(lc).has(s.ip) && s.remoteAs === asn.get(leaf.device))
        expect([!!near, !!far], `${leaf.device} ↔ ${router.device}`).toEqual([true, true])
      }
    }
  })
  it('the validator finds nothing wrong', () => {
    const res = validateConfigs({ devices: d.devices, configs: d.configs, useCase: 'multisite' } as never)
    expect(res.checks.filter(c => c.severity === 'fail' || c.severity === 'warn').map(c => `${c.id} ${c.detail}`)).toEqual([])
  })
})

describe('everything derived from the design keeps the sites apart', () => {
  const d = design('Cisco', 3)
  const siteOf = new Map(d.devices.map(x => [x.hostname, x.site]))
  it('no cable joins two sites, and the interconnect is billed', () => {
    const plan = expandCablePlan(d.devices, d.cabling, 'multisite')
    expect(plan.filter(c => siteOf.get(c.a.device) !== siteOf.get(c.b.device))).toEqual([])
    const wan = d.cabling.filter(c => [c.fromLayer, c.toLayer].sort().join() === 'leaf,wan-edge')
    expect(wan.reduce((n, c) => n + c.quantity, 0)).toBe(12)
    expect(physicalPortMap(d.devices, 'multisite').filter(p => p.kind === 'dci')).toHaveLength(12)
  })
  it('traces a loopback across its own fabric', () => {
    expect(routePropagation(d.devices, 'multisite', d.configs).map(r => r.metric)).toContain('2 hops')
  })
  it('no rack holds devices of two sites, and every device is racked once', () => {
    const racks = computeRackLayout(d.devices, { redundancy: 'dual' })
    for (const r of racks) expect(new Set(r.slots.map(s => s.device.site)).size, r.label).toBe(1)
    expect(new Set(racks.map(r => r.rackId)).size).toBe(racks.length)
    const ids = racks.flatMap(r => r.slots.map(s => s.device.id))
    expect(new Set(ids).size).toBe(ids.length)
  })
  it('the VLAN plan lists each site’s own transit subnets', () => {
    const t = genVLANs('multisite', d.devices).filter(v => /FW-TRANSIT/.test(v.name)).map(v => v.subnet)
    expect(t.length).toBeGreaterThanOrEqual(6)
    expect(new Set(t).size).toBe(t.length)
  })
  it('a failed leaf or firewall is covered by its partner at the same site', () => {
    const g = cableGraph(d.devices, d.cabling, 'multisite')
    for (const sub of ['leaf', 'firewall', 'internet-edge']) for (const x of d.devices.filter(y => y.subLayer === sub)) {
      const p = failureImpact(x, d.devices, g, d.configs).partner
      expect(siteOf.get(p!), `${x.hostname} → ${p}`).toBe(x.site)
    }
  })
})

describe('diagrams', () => {
  const d = design('Cisco', 3)
  it('the overview draws every site as its own fabric', () => {
    const t = buildDesignTopology(d.devices, 'multisite', 'IAD')
    expect(t.regions!.map(r => r.label)).toEqual(['IAD-S1', 'IAD-S2', 'IAD-S3'])
    for (const g of d.sites) {
      const region = t.regions![g[0].site!]
      const mine = t.nodes.filter(n => g.some(x => x.hostname === n.label))
      expect(new Set(mine.map(n => n.layer))).toEqual(new Set(['corp-fw', 'spine', 'leaf', 'wan-edge']))
      for (const n of mine) expect(n.x >= region.x! && n.x + n.w <= region.x! + region.w!, n.label).toBe(true)
    }
    for (const n of t.nodes) expect(n.x + n.w).toBeLessThanOrEqual(t.svgW! - 90)
    // Only the WAN and the EVPN sessions cross from one site to another.
    const site = (id: string) => d.devices.find(x => `n-${x.id}` === id)?.site
    const cross = t.links.filter(l => site(l.from) !== site(l.to) && l.from !== 'ext-wan0' && l.to !== 'ext-wan0')
    expect(cross.map(l => l.protocol)).toEqual(['EVPN between sites', 'EVPN between sites'])
  })
  it('says so when it shows only some of the sites', () => {
    const t = buildDesignTopology(design('Cisco', 6).devices, 'multisite', 'IAD')
    expect(t.subtitle).toContain('6 data centres (showing 4)')
  })
  it('one site shows all its tiers, in the HLD and the LLD', () => {
    const one = d.sites[1]
    const hld = buildDesignTopology(one, 'multisite', 'IAD', d.configs)
    expect(hld.tiers!.map(t => t.label)).toEqual(expect.arrayContaining(['INTERNET', 'INTERNET EDGE', 'FIREWALL', 'SPINE', 'LEAF', 'SERVERS', 'WAN ROUTERS', 'TRANSPORT', 'OUT-OF-BAND']))
    const lld = buildLLDTopology(one, 'multisite', 'IAD-S2', d.configs)
    const wan = lld.nodes.find(n => n.hostname === 'IAD-S2-WAN-A01')!
    const at = lld.links.filter(l => [l.from, l.to].includes(wan.id))
    expect(at.length).toBeGreaterThanOrEqual(2)
  })
  it('lets the reader choose a site', () => {
    const { container } = render(<HLDTopologyDiagram devices={d.devices} useCase="multisite" siteCode="IAD" />)
    expect(container.textContent).toContain('IAD-S3-LEAF')
    fireEvent.change(screen.getByLabelText('Data centre'), { target: { value: '1' } })
    expect(container.querySelector('svg[role=img]')!.textContent).toContain('IAD-S2-INET-A01')
    expect(container.querySelector('svg[role=img]')!.textContent).not.toContain('IAD-S3-LEAF')
  })
  it('the LLD offers the same choice', () => {
    const { container } = render(<LLDTopologyDiagram devices={d.devices} useCase="multisite" siteCode="IAD" />)
    fireEvent.change(screen.getByLabelText('Data centre'), { target: { value: '2' } })
    expect(container.querySelector('svg[role=img]')!.textContent).toContain('IAD-S3-SPINE-A01')
  })
})
