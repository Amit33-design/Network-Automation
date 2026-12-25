import { siteGroups } from '@/lib/site-plan'
import type { BOMDevice } from '@/types'
import { stripComments } from '@/lib/config-text'
import { fabricInterfaceView, isBorderLeaf, isIosXrPlatform } from '@/lib/configgen'
import { codeOnlyConfigs, configAsn, designFacts, overlayLines } from '@/lib/design-caption'
import type { UseCase } from '@/types'

/**
 * The routing design, read from the generated configs (AQ11). The Step 4 table
 * was written by hand: it listed CORE-01, GPU-SPINE-01, AS 65010 and stub areas
 * that no config contained.
 */
export interface BgpSession { ip: string; remoteAs: string }
export interface BgpRow { device: string; layer: string; asn: string; role: string; peers: string; af: string }
export interface ProtoRow { proto: string; domain: string; config: string; timers: string; note: string }
export interface OspfRow { area: string; devices: string; type: string; auth: string; timers: string; note: string }
export interface RoutingDesign { bgpRows: BgpRow[]; protoRows: ProtoRow[]; ospfRows: OspfRow[] }

/** Every IPv4 BGP session a config declares, in any generated dialect. */
export function bgpSessions(config: string): BgpSession[] {
  const c = stripComments(config)
  const IP = '(\\d+\\.\\d+\\.\\d+\\.\\d+)'
  const seen = new Map<string, string>()
  const add = (ip: string, ras?: string) => { if (ras || !seen.has(ip)) seen.set(ip, ras ?? seen.get(ip) ?? '?') }

  // Group- or template-level AS numbers: NX-OS templates, EOS groups, Junos groups.
  const groupAs: Record<string, string> = {}
  for (const m of c.matchAll(/template peer (\S+)\n((?:[ \t]+.*\n)*)/g)) { const r = m[2].match(/remote-as (\d+)/); if (r) groupAs[m[1]] = r[1] }
  for (const m of c.matchAll(/neighbor ([A-Z][\w-]+) remote-as (\d+)/g)) groupAs[m[1]] = m[2]
  for (const m of c.matchAll(/set protocols bgp group (\S+) peer-as (\d+)/g)) groupAs[m[1]] = m[2]

  // Junos, SR Linux, EXOS, one-line IOS / EOS / AOS-CX
  for (const m of c.matchAll(new RegExp(`set protocols bgp group (\\S+) neighbor ${IP}(?: peer-as (\\d+))?`, 'g'))) add(m[2], m[3] ?? groupAs[m[1]])
  for (const m of c.matchAll(new RegExp(`neighbor ${IP} \\{\\s+(?:description "[^"]*"\\s+)?peer-as (\\d+)`, 'g'))) add(m[1], m[2])
  for (const m of c.matchAll(new RegExp(`create bgp neighbor ${IP} remote-AS-number (\\d+)`, 'g'))) add(m[1], m[2])
  for (const m of c.matchAll(new RegExp(`neighbor ${IP} remote-as (\\d+)`, 'g'))) add(m[1], m[2])
  for (const m of c.matchAll(new RegExp(`neighbor ${IP} peer group (\\S+)`, 'g'))) add(m[1], groupAs[m[2]])
  // Block form (NX-OS, OS10, IOS-XR): the neighbor line, then deeper-indented lines.
  for (const m of c.matchAll(new RegExp(`^([ \\t]*)neighbor ${IP}\\n((?:\\1[ \\t]+.*\\n)*)`, 'gm'))) {
    const inherit = m[3].match(/inherit peer (\S+)/)?.[1]
    add(m[2], m[3].match(/remote-as (\d+)/)?.[1] ?? (inherit ? groupAs[inherit] : undefined))
  }
  return [...seen].map(([ip, remoteAs]) => ({ ip, remoteAs }))
}

/** IPv4 addresses a device's own interfaces carry. */
export function ownAddresses(config: string): Set<string> {
  return new Set([...stripComments(config).matchAll(/(?:ip(?:v4)? address|ipaddress|address)\s+(\d+\.\d+\.\d+\.\d+)/g)].map(m => m[1]))
}

const LAYER: Record<string, string> = { spine: 'Spine', leaf: 'Leaf', distribution: 'Distribution', access: 'Access', core: 'Core', wlc: 'Wireless controller', firewall: 'Firewall', 'internet-edge': 'Internet edge', 'perimeter-fw': 'Perimeter firewall', 'wan-edge': 'WAN edge' }
const list = (xs: string[], cap: number) => xs.slice(0, cap).join(', ') + (xs.length > cap ? ` +${xs.length - cap} more` : '')

function addressFamilies(cfg: string): string {
  const out: string[] = []
  if (/address-family ipv4(?! *\w*mvpn)|family inet unicast|ipv4-unicast (?:enable|\{\s+admin-state enable)|configure bgp add network/.test(cfg)) out.push('IPv4 unicast')
  if (/l2vpn[ -]evpn|address-family evpn|family evpn signaling|afi-safi evpn/.test(cfg)) out.push('L2VPN EVPN')
  if (/vpnv4 unicast|family inet-vpn/.test(cfg)) out.push('VPNv4 unicast')
  return out.join(', ') || '—'
}

/** The keepalive/hold pair the config sets, or that it leaves to the platform. */
export function bgpTimers(cfg: string): string {
  const m = cfg.match(/timers (?:bgp )?(\d+) (\d+)/) ?? cfg.match(/keep-alive (\d+) hold-time (\d+)/)
    ?? cfg.match(/timers keepalive (\d+)[\s\S]*?timers hold (\d+)/)
  return m ? `${m[1]}s / hold ${m[2]}s` : 'platform default'
}

export function bfdTimers(cfg: string): string {
  const m = cfg.match(/bfd (?:multihop )?interval (\d+) min_rx \d+ multiplier (\d+)/) ?? cfg.match(/bfd-liveness-detection minimum-interval (\d+)(?: multiplier (\d+))?/)
  return m ? `${m[1]} ms${m[2] ? ` × ${m[2]}` : ''}` : 'platform default'
}

export function routingDesign(devices: BOMDevice[], useCase: UseCase | '', configs: Record<string, string>): RoutingDesign {
  const cfgs = codeOnlyConfigs(configs)
  const facts = designFacts(devices, cfgs)
  const devs = devices.filter(d => cfgs[d.id])
  const has = (d: BOMDevice, f: 'bgp' | 'isis' | 'ospf' | 'evpn' | 'vxlan' | 'bfd' | 'pfc') => facts.get(d.id)?.[f]?.state === 'present'
  const owner = new Map<string, string>()
  for (const d of devs) for (const ip of ownAddresses(cfgs[d.id])) if (!owner.has(ip)) owner.set(ip, d.hostname)

  const bgp = devs.filter(d => has(d, 'bgp'))
  const allRows = bgp.map(d => {
    const cfg = cfgs[d.id]
    const asn = configAsn(cfg)
    const sessions = bgpSessions(cfg)
    const unnumbered = /type unnumbered/.test(cfg)
    const names = [...new Set([
      ...sessions.map(s => owner.get(s.ip)).filter((h): h is string => !!h && h !== d.hostname),
      ...(unnumbered ? fabricInterfaceView(d, devices, useCase).filter(i => i.kind === 'fabric' && i.peer).map(i => i.peer!) : []),
    ])]
    const kinds = [
      ...(unnumbered || sessions.some(s => s.remoteAs !== '?' && s.remoteAs !== asn) ? [unnumbered ? 'eBGP unnumbered' : 'eBGP'] : []),
      ...(asn && sessions.some(s => s.remoteAs === asn) ? ['iBGP'] : []),
    ]
    const border = d.subLayer === 'leaf' && isBorderLeaf(d, devices)
    return {
      device: d.hostname, layer: LAYER[d.subLayer] ?? d.subLayer, asn: asn ?? 'set on site', sub: d.subLayer,
      role: [kinds.join(' + ') || 'peers set on site', ...(border ? ['border leaf'] : [])].join(' · '),
      peers: names.length ? list(names, 4) : '<CHANGE-ME> in the config', af: addressFamilies(cfg),
    }
  })
  // Per tier: the first rows, and one line saying what continues.
  const bgpRows: BgpRow[] = []
  for (const sub of new Set(allRows.map(r => r.sub))) {
    const tier = allRows.filter(r => r.sub === sub)
    bgpRows.push(...tier.slice(0, 6).map(({ sub: _s, ...r }) => r))
    if (tier.length > 6) {
      const rest = tier.slice(6), a = [...new Set(rest.map(r => r.asn))]
      bgpRows.push({ device: `+${rest.length} more`, layer: rest[0].layer, asn: a.length > 1 ? `${a[0]}–${a[a.length - 1]}` : a[0], role: rest[0].role.replace(' · border leaf', ''), peers: 'Same scheme', af: rest[0].af })
    }
  }

  const where = (ds: BOMDevice[]) => [...new Set(ds.map(d => d.subLayer))].map(s => `${ds.filter(d => d.subLayer === s).length} ${LAYER[s]?.toLowerCase() ?? s}`).join(', ')
  const protoRows: ProtoRow[] = []
  const row = (proto: string, f: Parameters<typeof has>[1], timers: (d: BOMDevice) => string, note: string) => {
    const ds = devs.filter(d => has(d, f))
    if (!ds.length) return
    protoRows.push({
      proto, domain: where(ds), config: facts.get(ds[0].id)![f].evidence?.trim() ?? '—',
      timers: [...new Set(ds.map(timers))].join(' · '), note,
    })
  }
  const dflt = () => 'platform default'
  const evpn = devs.some(d => has(d, 'evpn'))
  const igp = devs.some(d => has(d, 'isis') || has(d, 'ospf'))
  row('IS-IS', 'isis', dflt, devs.some(isIosXrPlatform) || /segment-routing/.test(Object.values(cfgs).join('\n')) ? 'Underlay, with segment routing' : 'Underlay — carries the loopbacks')
  row('OSPF', 'ospf', dflt, 'Interior routing')
  row('BGP', 'bgp', d => bgpTimers(cfgs[d.id]), evpn ? (igp ? 'EVPN overlay between loopbacks' : 'Underlay and EVPN overlay (no IGP)') : igp ? 'Inter-domain routing' : 'Underlay (no IGP)')
  row('EVPN', 'evpn', () => '—', 'Overlay control plane')
  row('VXLAN', 'vxlan', () => '—', 'Overlay data plane — VTEPs only')
  row('BFD', 'bfd', d => bfdTimers(cfgs[d.id]), 'Fast failure detection')
  row('PFC / ECN', 'pfc', () => '—', 'Lossless class for RoCEv2, priority 3')

  const sdwan = devs.filter(d => /tunnel mode sdwan|^\s*omp\b/m.test(cfgs[d.id]))
  if (sdwan.length) protoRows.push({ proto: 'SD-WAN (OMP)', domain: where(sdwan), config: 'omp', timers: 'platform default', note: 'Overlay routes between sites over IPsec, via the vSmart controllers' })

  // OSPF: one row per area found in the configs.
  const areas = new Map<string, BOMDevice[]>()
  for (const d of devs.filter(x => has(x, 'ospf'))) {
    const ids = new Set([...cfgs[d.id].matchAll(/\barea (\d+(?:\.\d+\.\d+\.\d+)?)\b/g)].map(m => m[1].replace(/^0\.0\.0\./, '')))
    if (!ids.size && /config area\s+edit 0\.0\.0\.0/.test(cfgs[d.id])) ids.add('0')
    for (const a of ids) areas.set(a, [...(areas.get(a) ?? []), d])
  }
  const ospfRows = [...areas].map(([area, ds]) => {
    const text = ds.map(d => cfgs[d.id]).join('\n')
    return {
      area: area === '0' ? '0 (Backbone)' : area, devices: list(ds.map(d => d.hostname), 6),
      type: new RegExp(`area ${area}(?:\\.0\\.0\\.0)? (?:stub|nssa)`).test(text) ? 'Stub / NSSA' : 'Normal',
      auth: ds.every(d => /message-digest|ospf.*\bmd5\b|authentication.*md5/i.test(cfgs[d.id])) ? 'MD5' : 'None configured',
      timers: 'platform default',
      note: /default-information originate|originate-default|ORIGINATE-DEFAULT|export static/i.test(text) ? 'Originates the default route toward the firewalls' : '',
    }
  })
  return { bgpRows, protoRows, ospfRows }
}

export interface RoutePropRow { device: string; prefix: string; nextHop: string; protocol: string; metric: string }

/** Follow one leaf loopback through the fabric, on the links the configs build. */
export function routePropagation(devices: BOMDevice[], useCase: UseCase | '', configs: Record<string, string>): RoutePropRow[] {
  // One fabric: other sites hold the aggregate, not this loopback (AQ18).
  const leaves = siteGroups(devices)[0]?.filter(d => d.subLayer === 'leaf') ?? []
  const [origin, ...others] = leaves
  if (!origin) return []
  const cfgs = codeOnlyConfigs(configs)
  const facts = designFacts(devices, cfgs)
  const view = fabricInterfaceView(origin, devices, useCase)
  const prefix = view.find(i => i.kind === 'loopback')?.ip
  if (!prefix) return []
  const proto = (d: BOMDevice) => facts.get(d.id)?.isis?.state === 'present' ? 'IS-IS' : facts.get(d.id)?.ospf?.state === 'present' ? 'OSPF' : 'eBGP'
  const hop = (i: { ip: string; name: string }, host: string) => /^\d/.test(i.ip) ? `${i.ip.split('/')[0]} (${host})` : `${host} (unnumbered)`
  const rows: RoutePropRow[] = [{ device: origin.hostname, prefix, nextHop: 'Connected', protocol: 'Direct', metric: '0' }]
  const up = view.filter(i => i.kind === 'fabric' && i.peer)
  for (const spine of [...new Set(up.map(i => i.peer!))].slice(0, 4)) {
    const dev = devices.find(d => d.hostname === spine)
    if (dev) rows.push({ device: spine, prefix, nextHop: hop(up.find(i => i.peer === spine)!, origin.hostname), protocol: proto(dev), metric: '1 hop' })
  }
  const remote = others[others.length - 1]
  if (remote) {
    const spines = new Set(up.map(i => i.peer!))
    const via = [...new Set(fabricInterfaceView(remote, devices, useCase).filter(i => i.kind === 'fabric' && spines.has(i.peer ?? '')).map(i => i.peer!))]
    if (via.length) rows.push({ device: remote.hostname, prefix, nextHop: via.length > 1 ? `ECMP: ${list(via, 4)}` : via[0], protocol: proto(remote), metric: '2 hops' })
  }
  const { l2, l3 } = overlayLines(cfgs[origin.id] ?? '')
  if (l2.length) rows.push({ device: `${origin.hostname} (overlay)`, prefix: l2.join(', '), nextHop: `VTEP on ${origin.hostname}`, protocol: 'BGP EVPN', metric: l3 ?? 'L2 only' })
  return rows
}
