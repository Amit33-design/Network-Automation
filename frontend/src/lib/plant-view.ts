import type { BOMDevice, CableLink, OpticsEntry, UseCase } from '@/types'
import { expandCablePlan } from '@/lib/netbox-dcim'

/**
 * Step 4's Physical Links table and Mermaid export, read from the same cable
 * plan the rack schedule and the NetBox export use (AQ11). Both had their own
 * hand-written wiring: firewalls on the spines, a full spine-leaf mesh, and
 * 3 m SR4 runs regardless of what the BOM billed.
 */
export interface PhysicalLinkRow {
  from: string; fromPort: string; to: string; toPort: string
  speed: string; cableType: string; optic: string; lengthM: string
  /** False when the config engine does not configure one of the two ports. */
  configured: boolean
}

export function physicalLinkRows(devices: BOMDevice[], cabling: CableLink[], optics: OpticsEntry[], useCase: UseCase | ''): PhysicalLinkRow[] {
  const layer = new Map(devices.map(d => [d.hostname, d.subLayer as string]))
  const optic = new Map(optics.map(o => [o.linkGroup, o.partNumber]))
  return expandCablePlan(devices, cabling, useCase).map(c => {
    const a = layer.get(c.a.device), b = layer.get(c.b.device)
    const passive = c.medium === 'copper' || c.medium === 'aoc'
    return {
      from: c.a.device, fromPort: c.a.iface, to: c.b.device, toPort: c.b.iface,
      speed: c.speed, cableType: c.cableType, lengthM: `${c.lengthM} m`,
      optic: passive ? 'none (integrated)' : optic.get(`${a} → ${b}`) ?? optic.get(`${b} → ${a}`) ?? '—',
      configured: !!c.a.mapped && !!c.b.mapped,
    }
  })
}

const TIER_TITLE: Record<string, string> = {
  firewall: 'Firewalls', 'wan-edge': 'WAN edge', core: 'Core', spine: 'Spines', leaf: 'Leaves',
  'internet-edge': 'Internet edge', 'dmz-switch': 'Perimeter / DMZ switches', 'perimeter-fw': 'Perimeter firewalls', 'load-balancer': 'Load balancers', 'oob-switch': 'Out-of-band switches', 'site-switch': 'Site switches',
  distribution: 'Distribution', access: 'Access', wlc: 'Wireless controllers', ap: 'Access points', 'gpu-compute': 'GPU servers',
}
/** Devices drawn per tier; the rest share one "+N more" node. */
const TIER_CAP = 8

export function mermaidDiagram(devices: BOMDevice[], cabling: CableLink[], useCase: UseCase | ''): string {
  const id = (h: string) => h.replace(/[^a-zA-Z0-9_]/g, '_')
  const node = new Map<string, string>()
  const lines = ['graph TD', '']
  for (const sub of new Set(devices.map(d => d.subLayer as string))) {
    const tier = devices.filter(d => d.subLayer === sub)
    const cap = sub === 'gpu-compute' || sub === 'ap' ? 0 : tier.length > TIER_CAP ? TIER_CAP : tier.length
    lines.push(`  subgraph ${id(sub)}["${TIER_TITLE[sub] ?? sub}"]`)
    for (const d of tier.slice(0, cap)) { node.set(d.hostname, id(d.hostname)); lines.push(`    ${id(d.hostname)}["${d.hostname}<br/>${d.model}"]`) }
    if (tier.length > cap) {
      const more = `${id(sub)}_more`
      tier.slice(cap).forEach(d => node.set(d.hostname, more))
      lines.push(`    ${more}["${cap ? '+' : ''}${tier.length - cap}${cap ? ' more' : ` × ${tier[0].model}`}"]`)
    }
    lines.push('  end', '')
  }
  const edges = new Map<string, { a: string; b: string; n: number; speed: string }>()
  for (const c of expandCablePlan(devices, cabling, useCase)) {
    const a = node.get(c.a.device), b = node.get(c.b.device)
    if (!a || !b || a === b) continue
    const key = `${a}|${b}|${c.speed}`
    const e = edges.get(key)
    if (e) e.n++
    else edges.set(key, { a, b, n: 1, speed: c.speed })
  }
  for (const e of edges.values()) lines.push(`  ${e.a} ---|${e.n > 1 ? `${e.n}×` : ''}${e.speed}| ${e.b}`)
  return lines.join('\n')
}
