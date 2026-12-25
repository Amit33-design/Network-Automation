import { describe, it, expect } from 'vitest'
import { buildBOM, buildCabling, buildDeviceList } from '@/lib/bom'
import { fabricInterfaceView, generateAllConfigs, physicalPortMap } from '@/lib/configgen'
import { midhaulPorts, oranPortMap } from '@/lib/oran-plant'
import { expandCablePlan } from '@/lib/netbox-dcim'
import { buildLLDTopology } from '@/components/LLDTopologyDiagram'
import { stripComments } from '@/lib/config-text'
import type { BOMDevice } from '@/types'

// A 500-radio design billed over 1,300 cables onto 12 fronthaul switches with
// 576 ports, and 418 onto two midhaul routers with 20 ports each.
const SIZES = [1, 12, 33, 34, 99, 100, 198, 199, 297, 298, 500, 1000, 2100]
const design = (radios: number) => buildDeviceList({ useCase: 'oran', scale: 'medium', siteCode: 'R', totalEndpoints: radios })
const of = (ds: BOMDevice[], l: string) => ds.filter(d => d.subLayer === l)

describe('AQ20: the O-RAN port plan', () => {
  it.each(SIZES)('%i radios: every cable has a port of its own on hardware that has it', radios => {
    const ds = design(radios)
    const byHost = new Map(ds.map(d => [d.hostname, d]))
    const used = new Set<string>()
    const map = oranPortMap(ds)
    for (const p of map) for (const e of [p.a, p.b]) {
      const k = `${e.device} ${e.iface}`
      expect(used.has(k), `two cables on ${k}`).toBe(false)
      used.add(k)
      const d = byHost.get(e.device)!, n = Number(/(\d+)$/.exec(e.iface)![1])
      if (d.subLayer === 'oran-fronthaul') expect(n).toBeLessThanOrEqual(d.ports + (d.uplinks ?? 0))
      else if (/^Hundred/.test(e.iface)) expect(n, k).toBeLessThan(d.uplinks!)
      else if (d.subLayer === 'oran-midhaul') expect(n, k).toBeLessThan(d.ports)
      else expect(n, k).toBeLessThanOrEqual(d.ports)
    }
    // Billed, mapped and exported counts are one number.
    const cabling = buildCabling(ds, {} as never)
    expect(cabling.reduce((n, c) => n + c.quantity, 0)).toBe(map.length)
    expect(expandCablePlan(ds, cabling, 'oran')).toHaveLength(map.length)
    expect(physicalPortMap(ds, 'oran')).toHaveLength(map.length)
  })

  it.each(SIZES)('%i radios: everything is dual-homed and every node is reachable from every other', radios => {
    const ds = design(radios)
    const peers = new Map(ds.map(d => [d.hostname, new Set<string>()]))
    for (const p of oranPortMap(ds)) { peers.get(p.a.device)!.add(p.b.device); peers.get(p.b.device)!.add(p.a.device) }
    const layer = new Map(ds.map(d => [d.hostname, d.subLayer]))
    const count = (h: string, l: string) => [...peers.get(h)!].filter(x => layer.get(x) === l).length
    for (const d of ds) {
      if (d.subLayer === 'oran-ru' || d.subLayer === 'oran-timing') expect(count(d.hostname, 'oran-fronthaul'), d.hostname).toBe(2)
      if (d.subLayer === 'oran-du') expect([count(d.hostname, 'oran-fronthaul'), count(d.hostname, 'oran-midhaul')], d.hostname).toEqual([2, 2])
      if (d.subLayer === 'oran-cu' || d.subLayer === 'oran-core') expect(count(d.hostname, 'oran-midhaul'), d.hostname).toBe(2)
    }
    const seen = new Set([ds[0].hostname]), q = [ds[0].hostname]
    while (q.length) for (const n of peers.get(q.pop()!)!) if (!seen.has(n)) { seen.add(n); q.push(n) }
    expect(seen.size, 'the network is split').toBe(ds.length)
  })

  it('a radio and the DU its config names share both fronthaul switches', () => {
    const ds = design(200), cfg = generateAllConfigs(ds, 'oran')
    const sw = new Map<string, string[]>()
    for (const p of oranPortMap(ds)) for (const [x, y] of [[p.a, p.b], [p.b, p.a]]) if (/OFH/.test(y.device)) sw.set(x.device, [...(sw.get(x.device) ?? []), y.device].sort())
    for (const ru of of(ds, 'oran-ru')) {
      const du = /^served-by (\S+)/m.exec(cfg[ru.id])![1]
      expect(sw.get(du), ru.hostname).toEqual(sw.get(ru.hostname))
    }
  })

  it('no address is used twice, and every routed link agrees at both ends', () => {
    // F1-C and F1-U sat 256 apart, so the 256th DU repeated the first DU's address.
    const ds = design(1000), cfg = generateAllConfigs(ds, 'oran')
    const own = new Map<string, string>()
    const claim = (ip: string, who: string) => { expect(own.get(ip) ?? who, ip).toBe(who); own.set(ip, who) }
    for (const d of ds) {
      const c = stripComments(cfg[d.id])
      for (const m of c.matchAll(/^\s*(?:local-address|ipv4 address|ip address|ip-address) (\d+\.\d+\.\d+\.\d+)/gm)) claim(m[1], d.hostname)
      for (const m of c.matchAll(/^\s*- port\d: (\d+\.\d+\.\d+\.\d+)\/31/gm)) claim(m[1], d.hostname)
    }
    const byId = new Map(ds.map(d => [d.id, d]))
    for (const r of of(ds, 'oran-midhaul')) for (const p of midhaulPorts(r, ds)) {
      expect(own.get(p.peerIp), `${r.hostname} ${p.name}`).toBe(byId.get(p.peer.id)!.hostname)
      expect(cfg[r.id]).toContain(`description ${p.peer.hostname} ${p.peerPort}`)
      for (const h of p.hosts ?? []) expect(own.get(h)).toBe(p.peer.hostname)
    }
  })

  it('a management gateway is in the subnet of the radios and switches that use it', () => {
    const ds = design(120), cfg = generateAllConfigs(ds, 'oran')
    const vips = new Set(of(ds, 'oran-midhaul').flatMap(r => [...cfg[r.id].matchAll(/^    address (\S+)$/gm)].map(m => m[1])))
    const block = (ip: string) => ip.split('.').slice(0, 3).join('.') + '/' + (Number(ip.split('.')[3]) >> 6)
    for (const ru of of(ds, 'oran-ru')) {
      const [, ip, gw] = /ip-address (\S+)\/26\n  gateway (\S+)/.exec(cfg[ru.id])!
      expect(vips.has(gw), gw).toBe(true)
      expect(block(ip)).toBe(block(gw))
    }
    for (const sw of of(ds, 'oran-fronthaul')) expect(vips.has(/ip route 0\.0\.0\.0\/0 (\S+)/.exec(cfg[sw.id])![1])).toBe(true)
  })

  it('keeps the management default route out of the transport table', () => {
    const ds = design(33), cfg = generateAllConfigs(ds, 'oran')[of(ds, 'oran-midhaul')[0].id]
    const statics = cfg.slice(cfg.indexOf('router static'), cfg.indexOf('! ── QoS'))
    expect(statics.indexOf('0.0.0.0/0')).toBeGreaterThan(statics.indexOf('vrf MGMT'))
  })

  it('the low-level diagram shows the port each cable uses', () => {
    const ds = design(500)
    const lld = buildLLDTopology(ds, 'oran', 'R')
    const host = new Map(lld.nodes.map(n => [n.id, n.hostname]))
    const cables = new Set(oranPortMap(ds).map(p => `${p.a.device} ${p.a.iface} ${p.b.device} ${p.b.iface}`))
    const drawn = lld.links.filter(l => ['Cable', 'LACP trunk'].includes(l.protocol))
    expect(drawn.length).toBeGreaterThan(8)
    for (const l of drawn) expect(cables.has(`${host.get(l.from)} ${l.fromPort} ${host.get(l.to)} ${l.toPort}`)).toBe(true)
    expect(fabricInterfaceView(of(ds, 'oran-core')[0], ds, 'oran').length).toBeGreaterThan(2)
  })

  it('names routers and switches whose real port counts match', () => {
    const { devices } = buildBOM({ useCase: 'oran', scale: 'medium', siteCode: 'R', totalEndpoints: 40 })
    // An ASR 9901 has two 100G ports and no 25G ones; the FX3S is the G.8275.1 model.
    expect(of(devices, 'oran-midhaul')[0]).toMatchObject({ model: 'NCS 57C1-48Q6', ports: 48, uplinks: 6 })
    expect(of(devices, 'oran-fronthaul')[0].model).toBe('Nexus 93180YC-FX3S')
  })
})
