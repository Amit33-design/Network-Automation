import { describe, it, expect } from 'vitest'
import { buildBOM, buildCabling } from '@/lib/bom'
import { generateAllConfigs } from '@/lib/configgen'
import { cableGraph, failureImpact, pathsFrom } from '@/lib/failure-sim'
import type { BOMDevice, CableLink, UseCase } from '@/types'

/** AQ12 — failure impact is computed on the design's own cable plan. */
function design(useCase: UseCase, scale: 'small' | 'large' = 'large', vendor = 'Cisco') {
  const { devices } = buildBOM({ useCase, scale, siteCode: 'T', vendorPrefs: [vendor] })
  const configs = generateAllConfigs(devices, useCase)
  const cabling = buildCabling(devices, {} as never)
  const graph = cableGraph(devices, cabling, useCase)
  const fail = (sub: string) => failureImpact(devices.find(d => d.subLayer === sub)!, devices, graph, configs)
  return { devices, cabling, graph, fail }
}

describe('failure impact', () => {
  it('the graph carries every billed production cable once', () => {
    const { cabling, graph } = design('dc')
    const ends = [...graph.values()].flatMap(m => [...m.values()]).reduce((a, b) => a + b, 0)
    expect(ends / 2).toBe(cabling.filter(c => c.fromLayer !== 'oob-switch').reduce((n: number, c: CableLink) => n + c.quantity, 0))
  })

  it('losing one spine isolates nothing and costs every linked leaf an uplink', () => {
    const { graph, devices, fail } = design('dc')
    const r = fail('spine')
    const spine = devices.find(d => d.subLayer === 'spine')!.hostname
    expect(r.isolated).toEqual([])
    expect(r.degraded.map(d => d.device).sort()).toEqual([...graph.get(spine)!.keys()].sort())
    expect(r.degraded.every(d => d.after > 0 && d.after < d.before)).toBe(true)
    expect(r.segments).toEqual([])
  })

  it('losing a leaf names its pair member and its real segments, not VLAN 100/101', () => {
    const r = design('dc').fail('leaf')
    expect(r.partner).toBe('T-LEAF-A02')
    expect(r.segments).toEqual(['VLAN 10 → VNI 10010'])
    expect(r.detection).toBe('BFD 250 ms × 3')
  })

  it('a firewall cluster member fails over; nothing is isolated by it', () => {
    for (const uc of ['dc', 'campus'] as const) {
      const r = design(uc).fail('firewall')
      expect(r.partner, uc).toBe('T-FW-A02')
      expect(r.isolated, uc).toEqual([])
    }
  })

  it('reports a single point of failure: one access switch cuts off its access points', () => {
    const { devices, fail } = design('campus')
    const layer = new Map(devices.map(d => [d.hostname, d.subLayer as string]))
    const cut = fail('access').isolated
    expect(cut.length).toBeGreaterThan(0)
    expect(cut.some(h => layer.get(h) === 'ap')).toBe(true)
  })

  it('AQ20: no single O-RAN switch or router cuts anything off', () => {
    const { fail } = design('oran', 'small')
    for (const t of ['oran-fronthaul', 'oran-midhaul', 'oran-timing', 'oran-core'] as const) expect(fail(t).isolated, t).toEqual([])
  })

  it('traffic never transits a firewall, an access switch or a server', () => {
    // Two leaves whose only shared neighbour is the endpoint: no path between them.
    const { devices } = design('dc')
    const [l1, l2] = devices.filter(d => d.subLayer === 'leaf')
    for (const sub of ['firewall', 'access', 'gpu-compute'] as const) {
      const mid: BOMDevice = { ...l1, id: 'mid', hostname: 'MID', subLayer: sub }
      const g = new Map([[l1.hostname, new Map([['MID', 1]])], [l2.hostname, new Map([['MID', 1]])], ['MID', new Map([[l1.hostname, 1], [l2.hostname, 1]])]])
      const paths = pathsFrom(l1.hostname, g, [l1, l2, mid])
      expect(paths.has('MID'), sub).toBe(true)
      expect(paths.has(l2.hostname), sub).toBe(false)
    }
  })

  it('states no detection time where the config sets no timer', () => {
    expect(design('campus').fail('distribution').detection).toBeUndefined()
  })
})
