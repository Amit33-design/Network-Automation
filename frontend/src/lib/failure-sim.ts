import type { BOMDevice, CableLink, UseCase } from '@/types'
import { expandCablePlan } from '@/lib/netbox-dcim'
import { clusterOf, haPairInfo, roleIndex } from '@/lib/configgen'
import { codeOnlyConfigs, overlayLines } from '@/lib/design-caption'
import { bfdTimers, bgpTimers } from '@/lib/routing-design'

/**
 * What one device failure does to this design (AQ12), computed on the cable
 * plan with the device removed. The Simulate tab used to answer from a table by
 * tier: fixed VLANs 100/101/200, fixed convergence times, every pair reachable.
 */

/** Tiers that end a path: traffic is never forwarded through them. */
const ENDPOINT = new Set(['gpu-compute', 'firewall', 'access', 'ap', 'wlc', 'perimeter-fw', 'load-balancer'])

export type CableGraph = Map<string, Map<string, number>>

export function cableGraph(devices: BOMDevice[], cabling: CableLink[], useCase: UseCase | ''): CableGraph {
  const g: CableGraph = new Map(devices.map(d => [d.hostname, new Map<string, number>()]))
  const add = (a: string, b: string) => { const m = g.get(a); if (m && a !== b) m.set(b, (m.get(b) ?? 0) + 1) }
  // Out-of-band cables carry management only, never production traffic.
  const oob = new Set(devices.filter(d => d.subLayer === 'oob-switch').map(d => d.hostname))
  for (const c of expandCablePlan(devices, cabling, useCase)) {
    if (oob.has(c.a.device) || oob.has(c.b.device)) continue
    add(c.a.device, c.b.device); add(c.b.device, c.a.device) }
  return g
}

/** Shortest cabled path from one device to every other, avoiding `failed`. */
export function pathsFrom(src: string, graph: CableGraph, devices: BOMDevice[], failed?: string): Map<string, string[]> {
  const tier = new Map(devices.map(d => [d.hostname, d.subLayer as string]))
  const paths = new Map<string, string[]>()
  if (src === failed) return paths
  paths.set(src, [src])
  const queue = [src]
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i]
    const from = tier.get(at) ?? ''
    // An access switch forwards to its access points and to nothing else;
    // an access point reaches the network only through its access switch.
    const apOnly = at !== src && from === 'access' && tier.get(paths.get(at)!.at(-2)!) !== 'ap'
    if (at !== src && ENDPOINT.has(from) && from !== 'access') continue
    for (const next of graph.get(at)?.keys() ?? []) {
      if (next === failed || paths.has(next) || (apOnly && tier.get(next) !== 'ap')) continue
      paths.set(next, [...paths.get(at)!, next])
      queue.push(next)
    }
  }
  return paths
}

export interface FailureImpact {
  /** Devices that had a path before the failure and have none after it. */
  isolated: string[]
  /** Neighbours that lose some, but not all, of their links. */
  degraded: Array<{ device: string; before: number; after: number }>
  /** The HA partner that keeps the failed device's role, if it has one. */
  partner?: string
  /** Bridged segments the failed device carried. */
  segments: string[]
  /** Failure-detection time the config sets, or undefined when it sets none. */
  detection?: string
}

export function failureImpact(failed: BOMDevice, devices: BOMDevice[], graph: CableGraph, configs: Record<string, string>): FailureImpact {
  const cfg = codeOnlyConfigs(configs)[failed.id] ?? ''
  const lost = graph.get(failed.hostname) ?? new Map<string, number>()
  const others = devices.filter(d => d.id !== failed.id && graph.get(d.hostname)?.size)

  // Isolated: in the failed device's network before, outside its main part after.
  const largest = (without?: string, within?: Set<string>) => {
    let best = new Set<string>()
    for (const d of others) {
      if (ENDPOINT.has(d.subLayer) || best.has(d.hostname) || (within && !within.has(d.hostname))) continue
      const reach = new Set(pathsFrom(d.hostname, graph, devices, without).keys())
      if (reach.has(failed.hostname) === !without && reach.size > best.size) best = reach
    }
    return best
  }
  const before = largest()
  const after = largest(failed.hostname, before)
  const isolated = others.map(d => d.hostname).filter(h => before.has(h) && !after.has(h))
  const degraded = [...lost].filter(([h]) => !isolated.includes(h)).map(([h, n]) => {
    const links = [...graph.get(h)!.values()].reduce((a, b) => a + b, 0)
    return { device: h, before: links, after: links - n }
  })

  let partner: string | undefined
  if (failed.subLayer === 'firewall' || failed.subLayer === 'perimeter-fw') {
    partner = clusterOf(failed, devices)?.cluster.members.find(f => f.id !== failed.id)?.hostname
  } else if (['core', 'wlc', 'internet-edge', 'dmz-switch', 'load-balancer'].includes(failed.subLayer)) {
    partner = devices.find(d => d.site === failed.site && d.subLayer === failed.subLayer && d.id !== failed.id)?.hostname
  } else if (failed.subLayer === 'leaf' || failed.subLayer === 'distribution') {
    const pair = (d: BOMDevice) => haPairInfo(d, roleIndex(d, devices, 0)).pairId
    partner = devices.find(d => d.site === failed.site && d.subLayer === failed.subLayer && d.id !== failed.id && pair(d) === pair(failed))?.hostname
  }

  const bfd = bfdTimers(cfg), bgp = bgpTimers(cfg)
  const DEFAULT = 'platform default'
  return {
    isolated, degraded, partner, segments: overlayLines(cfg).l2,
    detection: bfd !== DEFAULT ? `BFD ${bfd}` : bgp !== DEFAULT ? `BGP ${bgp}` : undefined,
  }
}
