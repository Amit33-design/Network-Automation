/**
 * NetDesign AI: internet edge, DMZ and out-of-band tiers (AQ16)
 * =============================================================
 * The original design engine drew every data centre and campus with an
 * internet edge, a perimeter firewall, a DMZ (load balancers and switches) and
 * an out-of-band management switch. The React BOM had none of them. They are
 * real parts here: each has a SKU, a config, cabled ports and an address plan.
 *
 * Physical shape: one pair of perimeter switches carries three isolated VLANs,
 *   OUTSIDE     internet edge routers <-> perimeter firewall
 *   DMZ         perimeter firewall <-> load balancers
 *   FW-TRANSIT  perimeter firewall <-> internal firewall (two-layer designs)
 * An HA firewall address moves between two units, so every one of those
 * segments has to be a VLAN reachable from both units, not a routed cable.
 */
import type { BOMDevice, UseCase } from '@/types'
import {
  ipAdd, roleIndex, roleIp, RoleSlot, handoffPortName, clusterOf, firewallHandoffs, firewallMemberPort,
  isFtdModel, isViptelaOs, isSdWanEdge, mgmtBlock, eosMgmtBlock, arubaMgmtBlock, exosMgmtBlock, firewallInsideIf, junosMgmtIf,
  type PortPair, type FabricInterfaceView,
} from '@/lib/configgen'

export const PERIMETER_VLANS = {
  outside: { id: 3000, name: 'OUTSIDE' },
  dmz:     { id: 3010, name: 'DMZ', subnet: '10.96.10.0/24', mask: '255.255.255.0' },
  transit: { id: 3020, name: 'FW-TRANSIT', subnet: '10.96.20.0/29', mask: '255.255.255.248' },
} as const

/** Load balancer addressing in the DMZ. */
export const LB_ADDR = { self: ['10.96.10.11', '10.96.10.12'], float: '10.96.10.10', vip: '10.96.10.100' } as const

export const OOB_VLAN = { id: 99, name: 'OOB-MGMT' } as const
/** Ports 1-46 serve devices; 47 feeds the next switch and 48 goes upstream. */
const OOB_DEVICE_PORTS = 46

const tier = (all: BOMDevice[], sub: string) => all.filter(d => d.subLayer === sub)

/** Where a firewall sits: in front of the DMZ, behind it, or the only layer. */
export interface FirewallEdge {
  layer: 'perimeter' | 'internal' | 'single'
  /** Undefined where the outside address is the customer's public one. */
  outside?: { ip: string; standby: string; prefix: number }
  gateway?: string
  nat: boolean
  /** The unit owns the DMZ segment; undefined = a site-specific DMZ placeholder. */
  dmz?: { ip: string; standby: string; prefix: number }
  hasDmz: boolean
}

export function firewallEdge(fw: BOMDevice, all: BOMDevice[]): FirewallEdge {
  const own = clusterOf(fw, all)
  const switched = tier(all, 'dmz-switch').length > 0
  const layered = tier(all, 'perimeter-fw').length > 0
  if (fw.subLayer === 'firewall' && layered) {
    // Cluster n takes .4/.5, .6/.7, … of the transit segment.
    const n = own?.cluster.index ?? 0
    return {
      layer: 'internal', nat: false, hasDmz: false, gateway: '10.96.20.1',
      outside: { ip: ipAdd('10.96.20.4', n * 2), standby: ipAdd('10.96.20.5', n * 2), prefix: 29 },
    }
  }
  const n = fw.subLayer === 'perimeter-fw' ? 0 : own?.cluster.index ?? 0
  return {
    layer: fw.subLayer === 'perimeter-fw' ? 'perimeter' : 'single', nat: true, hasDmz: true,
    ...(switched ? {
      gateway: '<CHANGE-ME-outside-gateway>',
      dmz: { ip: ipAdd('10.96.10.1', n * 2), standby: ipAdd('10.96.10.2', n * 2), prefix: 24 },
    } : {}),
  }
}

// ── Physical plan ────────────────────────────────────────────────────────────

/** Interface name of port `n` on a perimeter or out-of-band switch. */
export function serviceSwitchPort(dev: BOMDevice, n: number): string {
  if (dev.vendor === 'Juniper') return `${dev.speed === '1G' ? 'ge' : 'xe'}-0/0/${n - 1}`
  if (dev.vendor === 'Cisco') return `${dev.portIf ?? 'GigabitEthernet1/0/'}${n}`
  return handoffPortName(dev, n)
}

/** The two router ports: [towards the ISP, towards the perimeter switch]. */
export function internetEdgePorts(dev: BOMDevice): [string, string] {
  return dev.vendor === 'Juniper' ? ['xe-0/1/0', 'xe-0/1/1'] : ['TenGigabitEthernet0/0/4', 'TenGigabitEthernet0/0/5']
}

const LB_PORT = '3.0'

export interface ServicePort { n: number; name: string; vlan: { id: number; name: string }; peer: BOMDevice; peerIf: string; what: string }

/** Access ports on one perimeter switch. Unit m of every pair lands on switch m. */
export function dmzSwitchPorts(sw: BOMDevice, all: BOMDevice[], useCase: UseCase | '' = ''): ServicePort[] {
  const m = tier(all, 'dmz-switch').findIndex(d => d.id === sw.id)
  if (m < 0) return []
  const out: ServicePort[] = []
  const add = (vlan: { id: number; name: string }, peer: BOMDevice, peerIf: string, what: string) => {
    const n = out.length + 1
    out.push({ n, name: serviceSwitchPort(sw, n), vlan, peer, peerIf, what })
  }
  const mine = (sub: string) => tier(all, sub).filter((_, i) => i % 2 === m)
  const V = PERIMETER_VLANS
  for (const r of mine('internet-edge')) add(V.outside, r, internetEdgePorts(r)[1], 'internet edge')
  for (const sub of ['perimeter-fw', 'firewall']) {
    for (const fw of mine(sub)) {
      const e = firewallEdge(fw, all)
      const insides = Math.max(1, firewallHandoffs(fw, all, useCase).length)
      add(e.layer === 'internal' ? V.transit : V.outside, fw, firewallMemberPort(fw, all, -1), e.layer === 'internal' ? 'internal firewall outside' : 'firewall outside')
      if (e.layer === 'perimeter') add(V.transit, fw, firewallMemberPort(fw, all, 0), 'perimeter firewall inside')
      if (e.hasDmz) add(V.dmz, fw, firewallMemberPort(fw, all, insides), 'firewall DMZ')
    }
  }
  for (const lb of mine('load-balancer')) add(V.dmz, lb, LB_PORT, 'load balancer')
  return out
}

/** The LACP trunk that joins the two perimeter switches. */
export function dmzTrunkPorts(sw: BOMDevice): number[] {
  return [sw.ports - 1, sw.ports]
}

/**
 * Out-of-band port of a device, named as its config names it. Undefined for a
 * device managed in band: Cisco and Fortinet campus switches use the
 * VLAN 99 SVI, and access closets get no second cable on any vendor.
 */
export function oobPort(dev: BOMDevice): string | undefined {
  const byVendor: Record<string, string> = {
    Arista: 'Management1', Nokia: 'mgmt0', NVIDIA: 'eth0', 'Dell EMC': 'mgmt 1/1/1',
    'HPE Aruba': 'mgmt', 'Extreme Networks': 'Mgmt',
  }
  switch (dev.subLayer) {
    case 'spine': case 'leaf':
      return dev.vendor === 'Cisco' ? 'mgmt0' : dev.vendor === 'Juniper' ? junosMgmtIf(dev.model) : byVendor[dev.vendor]
    case 'core': case 'distribution':
      return dev.vendor === 'Juniper' ? junosMgmtIf(dev.model) : byVendor[dev.vendor]
    case 'firewall': case 'perimeter-fw':
      if (isFtdModel(dev.model)) return 'Management1/1'
      return dev.vendor === 'Juniper' ? 'fxp0' : dev.vendor === 'Palo Alto' ? 'mgmt' : dev.vendor === 'Fortinet' ? 'mgmt' : undefined
    case 'internet-edge':
      return dev.vendor === 'Juniper' ? 'fxp0' : 'GigabitEthernet0'
    case 'wan-edge':
      if (dev.vendor === 'Juniper') return 'fxp0'
      return isSdWanEdge(dev) ? (isViptelaOs(dev) ? 'mgmt0' : 'GigabitEthernet0') : undefined
    case 'dmz-switch':
      if (dev.vendor === 'Cisco') return 'GigabitEthernet0/0'
      return dev.vendor === 'Juniper' ? junosMgmtIf(dev.model) : byVendor[dev.vendor]
    case 'load-balancer':
      return 'mgmt'
    default:
      return undefined
  }
}

/** How many out-of-band switches a design needs. */
export function oobSwitchCount(all: BOMDevice[]): number {
  const n = all.filter(d => oobPort(d)).length
  return n ? Math.ceil(n / OOB_DEVICE_PORTS) : 0
}

export interface OobPort { n: number; name: string; peer: BOMDevice; peerIf: string }
export function oobSwitchPorts(sw: BOMDevice, all: BOMDevice[]): OobPort[] {
  const s = tier(all, 'oob-switch').findIndex(d => d.id === sw.id)
  if (s < 0) return []
  return all.filter(d => oobPort(d)).slice(s * OOB_DEVICE_PORTS, (s + 1) * OOB_DEVICE_PORTS)
    .map((d, i) => ({ n: i + 1, name: serviceSwitchPort(sw, i + 1), peer: d, peerIf: oobPort(d)! }))
}

/** Every cable of the perimeter and out-of-band tiers. */
export function perimeterPortMap(all: BOMDevice[], useCase: UseCase | '' = ''): PortPair[] {
  const out: PortPair[] = []
  const sws = tier(all, 'dmz-switch')
  for (const sw of sws) {
    for (const p of dmzSwitchPorts(sw, all, useCase)) {
      out.push({ a: { device: p.peer.hostname, iface: p.peerIf }, b: { device: sw.hostname, iface: p.name }, kind: 'perimeter' })
    }
  }
  if (sws.length === 2) {
    const [a, b] = sws.map(s => dmzTrunkPorts(s).map(n => serviceSwitchPort(s, n)))
    a.forEach((x, i) => out.push({ a: { device: sws[0].hostname, iface: x }, b: { device: sws[1].hostname, iface: b[i] }, kind: 'peer-link' }))
  }
  const oobs = tier(all, 'oob-switch')
  oobs.forEach((sw, i) => {
    for (const p of oobSwitchPorts(sw, all)) {
      out.push({ a: { device: sw.hostname, iface: p.name }, b: { device: p.peer.hostname, iface: p.peerIf }, kind: 'oob' })
    }
    const next = oobs[i + 1]
    if (next) out.push({ a: { device: sw.hostname, iface: serviceSwitchPort(sw, 47) }, b: { device: next.hostname, iface: serviceSwitchPort(next, 48) }, kind: 'oob' })
  })
  return out
}

/** Addressed interfaces of the perimeter tiers, for the diagrams and the LLD. */
export function perimeterView(dev: BOMDevice, all: BOMDevice[], useCase: UseCase | '' = ''): FabricInterfaceView[] {
  const V = PERIMETER_VLANS
  if (dev.subLayer === 'internet-edge') {
    return [
      { name: dev.vendor === 'Juniper' ? 'lo0.0' : 'Loopback0', ip: `${internetEdgeLoopback(dev, all)}/32`, kind: 'loopback' },
      { name: internetEdgePorts(dev)[0], ip: 'ISP address', kind: 'fabric' },
      { name: internetEdgePorts(dev)[1], ip: `VLAN ${V.outside.id} ${V.outside.name}`, kind: 'fabric' },
    ]
  }
  if (dev.subLayer === 'load-balancer') {
    const i = tier(all, 'load-balancer').findIndex(d => d.id === dev.id)
    return [
      { name: 'DMZ self IP', ip: `${LB_ADDR.self[i] ?? LB_ADDR.self[0]}/24`, kind: 'loopback' },
      { name: 'DMZ floating', ip: `${LB_ADDR.float}/24`, kind: 'loopback' },
      { name: 'Web VIP', ip: `${LB_ADDR.vip}:443`, kind: 'handoff' },
    ]
  }
  if (dev.subLayer === 'dmz-switch') {
    return dmzSwitchPorts(dev, all, useCase).map(p => ({ name: p.name, ip: `access VLAN ${p.vlan.id}`, peer: p.peer.hostname, kind: 'handoff' }))
  }
  if (dev.subLayer === 'firewall' || dev.subLayer === 'perimeter-fw') {
    const e = firewallEdge(dev, all)
    const dmzIf = firewallInsideIf(dev, Math.max(1, firewallHandoffs(dev, all, useCase).length))
    return [
      ...(e.outside ? [{ name: firewallInsideIf(dev, -1), ip: `${e.outside.ip}/${e.outside.prefix}`, kind: 'handoff' as const }] : []),
      ...(e.dmz ? [{ name: dmzIf, ip: `${e.dmz.ip}/${e.dmz.prefix}`, kind: 'handoff' as const }] : []),
    ]
  }
  return []
}

// ── Layer 2 service switch renderer ──────────────────────────────────────────

interface SwitchSpec {
  role: string
  note: string[]
  vlans: Array<{ id: number; name: string }>
  access: Array<{ name: string; n: number; vlan: { id: number; name: string }; desc: string; quiet?: boolean }>
  /** LACP trunk to the other switch of the pair. */
  trunk?: { ports: number[]; desc: string; root: boolean }
  /** Untagged switch-to-switch / upstream ports: spanning tree stays on. */
  links?: Array<{ n: number; desc: string }>
  /** VLAN of the management SVI on Cisco, whose L2 switches have no VRF here. */
  mgmtVlan: { id: number; name: string }
  /** Address of that SVI, where the design plans one. */
  mgmtIp?: { ip: string; mask: string; gw: string }
  /** Dedicated management port, where the switch is not managed in band. */
  mgmtPort?: string
}

function banner(dev: BOMDevice, s: SwitchSpec, os: string, c: string): string {
  return `${c} ═══════════════════════════════════════════════════════════════
${c} Device : ${dev.hostname}
${c} Role   : ${s.role}
${c} OS     : ${os}
${c} Model  : ${dev.model}
${s.note.map(n => `${c} ${n}`).join('\n')}
${c} Generated by NetDesign AI. Replace <CHANGE-ME-*> before deploying.
${c} ═══════════════════════════════════════════════════════════════`
}

export function renderServiceSwitch(dev: BOMDevice, s: SwitchSpec): string {
  const P = (n: number) => serviceSwitchPort(dev, n)
  const ids = s.vlans.map(v => v.id).join(',')
  const links = s.links ?? []
  switch (dev.vendor) {
    case 'Arista': return `${banner(dev, s, 'Arista EOS', '!')}
hostname ${dev.hostname}
!
${eosMgmtBlock()}
!
spanning-tree mode rapid-pvst
${s.trunk ? `spanning-tree vlan-id ${ids} priority ${s.trunk.root ? 4096 : 8192}\n` : ''}!
${s.vlans.map(v => `vlan ${v.id}\n   name ${v.name}`).join('\n!\n')}
!
${s.access.map(a => `interface ${a.name}
   description ${a.desc}
   switchport mode access
   switchport access vlan ${a.vlan.id}
   spanning-tree portfast
   spanning-tree bpduguard enable${a.quiet ? '\n   no lldp transmit\n   no lldp receive' : ''}
   no shutdown`).join('\n!\n')}
${links.map(l => `!
interface ${P(l.n)}
   description ${l.desc}
   switchport mode access
   switchport access vlan ${s.mgmtVlan.id}
   no shutdown`).join('\n')}${s.trunk ? `!
interface Port-Channel1
   description ${s.trunk.desc}
   switchport mode trunk
   switchport trunk allowed vlan ${ids}
!
${s.trunk.ports.map(n => `interface ${P(n)}\n   description ${s.trunk!.desc}\n   channel-group 1 mode active\n   no shutdown`).join('\n!\n')}` : ''}
`
    case 'Juniper': return `${banner(dev, s, 'Juniper Junos (EX)', '#')}
set system host-name ${dev.hostname}
${junosMgmt(junosMgmtIf(dev.model))}
#
# ── VLANS ───────────────────────────────────────────────────────────────
set protocols rstp bridge-priority ${s.trunk ? (s.trunk.root ? '4k' : '8k') : '32k'}
set protocols rstp bpdu-block-on-edge
${s.vlans.map(v => `set vlans ${v.name} vlan-id ${v.id}`).join('\n')}
#
# ── PORTS ───────────────────────────────────────────────────────────────
${s.access.map(a => `set interfaces ${a.name} description "${a.desc}"
set interfaces ${a.name} unit 0 family ethernet-switching interface-mode access vlan members ${a.vlan.name}
set protocols rstp interface ${a.name} edge${a.quiet ? `\nset protocols lldp interface ${a.name} disable` : ''}`).join('\n')}
${links.map(l => `set interfaces ${P(l.n)} description "${l.desc}"
set interfaces ${P(l.n)} unit 0 family ethernet-switching interface-mode access vlan members ${s.mgmtVlan.name}`).join('\n')}${s.trunk ? `#
set chassis aggregated-devices ethernet device-count 1
${s.trunk.ports.map(n => `set interfaces ${P(n)} ether-options 802.3ad ae0`).join('\n')}
set interfaces ae0 description "${s.trunk.desc}"
set interfaces ae0 aggregated-ether-options lacp active
set interfaces ae0 unit 0 family ethernet-switching interface-mode trunk vlan members [ ${s.vlans.map(v => v.name).join(' ')} ]` : ''}
set protocols lldp interface all
`
    case 'HPE Aruba': return `${banner(dev, s, 'ArubaOS-CX', '!')}
${arubaMgmtBlock(dev.hostname)}
spanning-tree
${s.trunk ? `spanning-tree priority ${s.trunk.root ? 1 : 2}\n` : ''}!
${s.vlans.map(v => `vlan ${v.id}\n    name ${v.name}`).join('\n!\n')}
!
${s.access.map(a => `interface ${a.name}
    description ${a.desc}
    no shutdown
    no routing
    vlan access ${a.vlan.id}
    spanning-tree port-type admin-edge
    spanning-tree bpdu-guard${a.quiet ? '\n    no lldp transmit\n    no lldp receive' : ''}`).join('\n!\n')}
${links.map(l => `!
interface ${P(l.n)}
    description ${l.desc}
    no shutdown
    no routing
    vlan access ${s.mgmtVlan.id}`).join('\n')}${s.trunk ? `!
interface lag 1
    description ${s.trunk.desc}
    no shutdown
    no routing
    vlan trunk native 1
    vlan trunk allowed ${ids}
    lacp mode active
!
${s.trunk.ports.map(n => `interface ${P(n)}\n    description ${s.trunk!.desc}\n    no shutdown\n    lag 1`).join('\n!\n')}` : ''}
`
    case 'Extreme Networks': return `${banner(dev, s, 'Extreme EXOS', '#')}
${exosMgmtBlock(dev)}
configure vlan Default delete ports all
configure stpd s0 mode dot1w
${s.trunk ? `configure stpd s0 priority ${s.trunk.root ? 4096 : 8192}\n` : ''}${s.vlans.map(v => `create vlan ${v.name} tag ${v.id}\nenable stpd s0 auto-bind vlan ${v.name}`).join('\n')}
#
${s.access.map(a => `configure ports ${a.name} display-string "${a.desc.replace(/ /g, '-')}"
configure vlan ${a.vlan.name} add ports ${a.name} untagged
configure stpd s0 ports link-type edge ${a.name} edge-safeguard enable${a.quiet ? `\ndisable lldp ports ${a.name}` : ''}`).join('\n')}
${links.map(l => `configure ports ${P(l.n)} display-string "${l.desc.replace(/ /g, '-')}"
configure vlan ${s.mgmtVlan.name} add ports ${P(l.n)} untagged`).join('\n')}${s.trunk ? `#
enable sharing ${s.trunk.ports[0]} grouping ${s.trunk.ports.join(',')} algorithm address-based L2 lacp
${s.vlans.map(v => `configure vlan ${v.name} add ports ${s.trunk!.ports[0]} tagged`).join('\n')}` : ''}
enable stpd s0
`
    default: {
      return `${banner(dev, s, 'Cisco IOS-XE', '!')}
${s.mgmtPort ? mgmtBlockVrf(dev.hostname, s.mgmtPort, 'Mgmt-vrf') : mgmtBlock(dev.hostname, `Vlan${s.mgmtVlan.id}`)}
!
! Layer 2 only: these VLANs have no interface VLAN here, so nothing routes between them.
vtp mode transparent
spanning-tree mode rapid-pvst
${s.trunk ? `spanning-tree vlan ${ids} priority ${s.trunk.root ? 4096 : 8192}\n` : ''}!
${s.vlans.map(v => `vlan ${v.id}\n name ${v.name}`).join('\n!\n')}
!
interface Vlan1
 no ip address
 shutdown
!
${s.mgmtPort ? `interface ${s.mgmtPort}
 description OOB-MANAGEMENT
 vrf forwarding Mgmt-vrf
 ip address <CHANGE-ME-mgmt-ip> <CHANGE-ME-mgmt-mask>
 no shutdown
!
ip route vrf Mgmt-vrf 0.0.0.0 0.0.0.0 <CHANGE-ME-oob-gateway>
!
` : `interface Vlan${s.mgmtVlan.id}
 description MANAGEMENT
 ip address ${s.mgmtIp ? `${s.mgmtIp.ip} ${s.mgmtIp.mask}` : '<CHANGE-ME-mgmt-ip> <CHANGE-ME-mgmt-mask>'}
 no shutdown
!
ip default-gateway ${s.mgmtIp?.gw ?? '<CHANGE-ME-oob-gateway>'}
!
`}${s.access.map(a => `interface ${a.name}
 description ${a.desc}
 switchport mode access
 switchport access vlan ${a.vlan.id}
 spanning-tree portfast
 spanning-tree bpduguard enable${a.quiet ? '\n no cdp enable\n no lldp transmit\n no lldp receive' : ''}
 no shutdown`).join('\n!\n')}
${links.map(l => `!
interface ${P(l.n)}
 description ${l.desc}
 switchport mode access
 switchport access vlan ${s.mgmtVlan.id}
 no shutdown`).join('\n')}${s.trunk ? `!
interface Port-channel1
 description ${s.trunk.desc}
 switchport mode trunk
 switchport trunk allowed vlan ${ids}
!
${s.trunk.ports.map(n => `interface ${P(n)}
 description ${s.trunk!.desc}
 switchport mode trunk
 switchport trunk allowed vlan ${ids}
 channel-group 1 mode active
 no shutdown`).join('\n!\n')}` : ''}
!
end
`
    }
  }
}

function junosMgmt(iface: string): string {
  return `set system domain-name <CHANGE-ME-domain.example.com>
set system login user admin class super-user authentication encrypted-password "<CHANGE-ME-admin-password>"
set system authentication-order [ tacplus password ]
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> secret "<CHANGE-ME-tacacs-key>"
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> routing-instance mgmt_junos
set system services ssh root-login deny
set system services ssh protocol-version v2
set system services netconf ssh
set system syslog host <CHANGE-ME-syslog-ip> any info
set system syslog host <CHANGE-ME-syslog-ip> routing-instance mgmt_junos
set system ntp server <CHANGE-ME-ntp-primary> prefer
set system ntp server <CHANGE-ME-ntp-primary> routing-instance mgmt_junos
set snmp v3 usm local-engine user netmon authentication-sha authentication-password "<CHANGE-ME-snmp-auth-pass>"
set snmp v3 usm local-engine user netmon privacy-aes128 privacy-password "<CHANGE-ME-snmp-priv-pass>"
# Management port and its default route stay out of the data plane.
set system management-instance
set interfaces ${iface} unit 0 description "OOB-MANAGEMENT"
set interfaces ${iface} unit 0 family inet address <CHANGE-ME-mgmt-ip>/24
set routing-instances mgmt_junos routing-options static route 0.0.0.0/0 next-hop <CHANGE-ME-oob-gateway>`
}

function dmzSwitchConfig(dev: BOMDevice, all: BOMDevice[], useCase: UseCase | ''): string {
  const pair = tier(all, 'dmz-switch')
  const peer = pair.find(d => d.id !== dev.id)
  const ports = dmzSwitchPorts(dev, all, useCase)
  const used = new Set(ports.map(p => p.vlan.id))
  const V = PERIMETER_VLANS
  return renderServiceSwitch(dev, {
    role: 'Perimeter / DMZ Switch',
    note: ['Layer 2 only. Traffic moves between these VLANs through the firewall, never here.'],
    vlans: [V.outside, V.dmz, V.transit].filter(v => v.id === V.dmz.id || used.has(v.id)),
    access: ports.map(p => ({ n: p.n, name: p.name, vlan: p.vlan, desc: `${p.vlan.name}: ${p.peer.hostname} (${p.what})`, quiet: p.vlan.id === V.outside.id })),
    trunk: peer ? { ports: dmzTrunkPorts(dev), desc: `TRUNK-TO-${peer.hostname}`, root: pair[0].id === dev.id } : undefined,
    mgmtVlan: OOB_VLAN,
    mgmtPort: oobPort(dev),
  })
}

function oobSwitchConfig(dev: BOMDevice, all: BOMDevice[]): string {
  const sws = tier(all, 'oob-switch')
  const i = sws.findIndex(d => d.id === dev.id)
  const next = sws[i + 1], prev = sws[i - 1]
  return renderServiceSwitch(dev, {
    role: 'Out-of-Band Management Switch',
    note: ['Carries only device management ports. Keep it off the production network.',
      ...(dev.vendor === 'Cisco' ? [] : ['Its own management port patches into a spare port of this VLAN.'])],
    vlans: [OOB_VLAN],
    access: oobSwitchPorts(dev, all).map(p => ({ n: p.n, name: p.name, vlan: OOB_VLAN, desc: `${p.peer.hostname} ${p.peerIf}` })),
    links: [
      ...(next ? [{ n: 47, desc: `TO-${next.hostname}` }] : []),
      { n: 48, desc: prev ? `TO-${prev.hostname}` : 'TO-MANAGEMENT-NETWORK (gateway <CHANGE-ME-oob-gateway>)' },
    ],
    mgmtVlan: OOB_VLAN,
  })
}

// ── Internet edge routers ────────────────────────────────────────────────────

export function internetEdgeLoopback(dev: BOMDevice, all: BOMDevice[]): string {
  return roleIp('10.255.6.1', RoleSlot.EdgeLoopback, roleIndex(dev, all, 0))
}

/** IOS-XE management block moved into the platform's management VRF. */
function mgmtBlockVrf(hostname: string, iface: string, vrf: string): string {
  return mgmtBlock(hostname, iface)
    .replace(/^ip name-server /m, `ip name-server vrf ${vrf} `)
    .replace(/^ ip tacacs source-interface/m, ` ip vrf forwarding ${vrf}\n ip tacacs source-interface`)
    .replace(/^snmp-server host (\S+) traps/m, `snmp-server host $1 vrf ${vrf} traps`)
    .replace(/^ntp server /gm, `ntp server vrf ${vrf} `)
    .replace(/^logging host (\S+)$/m, `logging host $1 vrf ${vrf}`)
    .replace(/^logging source-interface (\S+)$/m, `logging source-interface $1 vrf ${vrf}`)
    .replace(/access-class MGMT-ACL in$/m, 'access-class MGMT-ACL in vrf-also')
}

function internetEdgeConfig(dev: BOMDevice, all: BOMDevice[]): string {
  const pair = tier(all, 'internet-edge')
  const i = Math.max(0, pair.findIndex(d => d.id === dev.id))
  const peer = pair.find(d => d.id !== dev.id)
  const [isp, out] = internetEdgePorts(dev)
  const me = i + 1, other = me === 1 ? 2 : 1
  const lo = internetEdgeLoopback(dev, all)
  const prio = i === 0 ? 110 : 100
  if (dev.vendor === 'Juniper') return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : Internet Edge Router (ISP ${me})
# OS     : Juniper Junos (MX)
# Model  : ${dev.model}
# Generated by NetDesign AI. Replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════
set system host-name ${dev.hostname}
${junosMgmt('fxp0')}
#
# ── INTERFACES ──────────────────────────────────────────────────────────
set interfaces lo0 unit 0 family inet address ${lo}/32
set interfaces ${isp} description "ISP-${me}"
set interfaces ${isp} unit 0 family inet address <CHANGE-ME-isp${me}-local-ip>/30
set interfaces ${isp} unit 0 family inet rpf-check mode loose
set interfaces ${isp} unit 0 family inet filter input FROM-INTERNET
set interfaces ${out} description "OUTSIDE: perimeter switches VLAN ${PERIMETER_VLANS.outside.id}"
set interfaces ${out} unit 0 family inet address <CHANGE-ME-outside-rtr${me}-ip>/<CHANGE-ME-outside-prefix> vrrp-group 30 virtual-address <CHANGE-ME-outside-gateway>
set interfaces ${out} unit 0 family inet address <CHANGE-ME-outside-rtr${me}-ip>/<CHANGE-ME-outside-prefix> vrrp-group 30 priority ${prio}
set interfaces ${out} unit 0 family inet address <CHANGE-ME-outside-rtr${me}-ip>/<CHANGE-ME-outside-prefix> vrrp-group 30 preempt
set interfaces ${out} unit 0 family inet address <CHANGE-ME-outside-rtr${me}-ip>/<CHANGE-ME-outside-prefix> vrrp-group 30 accept-data
set interfaces ${out} unit 0 family inet address <CHANGE-ME-outside-rtr${me}-ip>/<CHANGE-ME-outside-prefix> vrrp-group 30 track route 0.0.0.0/0 routing-instance default priority-cost 20
#
# ── ROUTING ─────────────────────────────────────────────────────────────
set routing-options router-id ${lo}
set routing-options autonomous-system <CHANGE-ME-public-asn>
set routing-options static route <CHANGE-ME-public-prefix> discard
set policy-options policy-statement TO-ISP term OWN from route-filter <CHANGE-ME-public-prefix> exact
set policy-options policy-statement TO-ISP term OWN then accept
set policy-options policy-statement TO-ISP term REST then reject
set policy-options policy-statement FROM-ISP term DEFAULT from route-filter 0.0.0.0/0 exact
set policy-options policy-statement FROM-ISP term DEFAULT then local-preference ${i === 0 ? 200 : 100}
set policy-options policy-statement FROM-ISP term DEFAULT then accept
set policy-options policy-statement FROM-ISP term REST then reject
set policy-options policy-statement NHS then next-hop self
set protocols bgp group ISP type external
set protocols bgp group ISP peer-as <CHANGE-ME-isp${me}-asn>
set protocols bgp group ISP neighbor <CHANGE-ME-isp${me}-peer-ip> description "ISP ${me}"
set protocols bgp group ISP neighbor <CHANGE-ME-isp${me}-peer-ip> authentication-key "<CHANGE-ME-isp${me}-bgp-password>"
set protocols bgp group ISP family inet unicast prefix-limit maximum 1000 teardown 80
set protocols bgp group ISP import FROM-ISP
set protocols bgp group ISP export TO-ISP
${peer ? `set protocols bgp group EDGE-PEER type internal
set protocols bgp group EDGE-PEER neighbor <CHANGE-ME-outside-rtr${other}-ip> description "${peer.hostname}"
set protocols bgp group EDGE-PEER export NHS
` : ''}#
# ── INTERNET-FACING FILTER ──────────────────────────────────────────────
set firewall family inet filter FROM-INTERNET term BOGONS from source-address 10.0.0.0/8
set firewall family inet filter FROM-INTERNET term BOGONS from source-address 172.16.0.0/12
set firewall family inet filter FROM-INTERNET term BOGONS from source-address 192.168.0.0/16
set firewall family inet filter FROM-INTERNET term BOGONS from source-address <CHANGE-ME-public-prefix>
set firewall family inet filter FROM-INTERNET term BOGONS then count BOGONS
set firewall family inet filter FROM-INTERNET term BOGONS then discard
set firewall family inet filter FROM-INTERNET term REST then accept
set protocols lldp interface fxp0
`
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : Internet Edge Router (ISP ${me})
! OS     : Cisco IOS-XE
! Model  : ${dev.model}
! Generated by NetDesign AI. Replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════
vrf definition Mgmt-intf
 address-family ipv4
 exit-address-family
!
${mgmtBlockVrf(dev.hostname, 'GigabitEthernet0', 'Mgmt-intf')}
!
interface GigabitEthernet0
 description OOB-MANAGEMENT
 vrf forwarding Mgmt-intf
 ip address <CHANGE-ME-mgmt-ip> <CHANGE-ME-mgmt-mask>
 no shutdown
!
ip route vrf Mgmt-intf 0.0.0.0 0.0.0.0 <CHANGE-ME-oob-gateway>
!
interface Loopback0
 description ROUTER-ID
 ip address ${lo} 255.255.255.255
!
! ── INTERNET-FACING FILTER ───────────────────────────────────────────────────
ip access-list extended ACL-FROM-INTERNET
 deny   ip 10.0.0.0 0.255.255.255 any
 deny   ip 172.16.0.0 0.15.255.255 any
 deny   ip 192.168.0.0 0.0.255.255 any
 deny   ip <CHANGE-ME-public-network> <CHANGE-ME-public-wildcard> any
 permit ip any any
!
interface ${isp}
 description ISP-${me}
 ip address <CHANGE-ME-isp${me}-local-ip> 255.255.255.252
 ip access-group ACL-FROM-INTERNET in
 ip verify unicast source reachable-via any
 no ip redirects
 no ip unreachables
 no ip proxy-arp
 no cdp enable
 no lldp transmit
 no shutdown
!
track 1 ip route 0.0.0.0 0.0.0.0 reachability
!
interface ${out}
 description OUTSIDE: perimeter switches VLAN ${PERIMETER_VLANS.outside.id}
 ip address <CHANGE-ME-outside-rtr${me}-ip> <CHANGE-ME-outside-mask>
 no ip redirects
 no ip proxy-arp
 no cdp enable
 standby version 2
 standby 30 ip <CHANGE-ME-outside-gateway>
 standby 30 priority ${prio}
 standby 30 preempt delay minimum 60
 standby 30 authentication md5 key-string <CHANGE-ME-hsrp-key>
 standby 30 track 1 decrement 20
 no shutdown
!
! ── BGP TO THE ISP ───────────────────────────────────────────────────────────
ip route <CHANGE-ME-public-network> <CHANGE-ME-public-mask> Null0 254
!
ip prefix-list PL-OWN seq 10 permit <CHANGE-ME-public-prefix>
ip prefix-list PL-DEFAULT seq 10 permit 0.0.0.0/0
!
route-map RM-FROM-ISP permit 10
 match ip address prefix-list PL-DEFAULT
 set local-preference ${i === 0 ? 200 : 100}
!
router bgp <CHANGE-ME-public-asn>
 bgp router-id ${lo}
 bgp log-neighbor-changes
 no bgp default ipv4-unicast
 neighbor <CHANGE-ME-isp${me}-peer-ip> remote-as <CHANGE-ME-isp${me}-asn>
 neighbor <CHANGE-ME-isp${me}-peer-ip> description ISP-${me}
 neighbor <CHANGE-ME-isp${me}-peer-ip> password <CHANGE-ME-isp${me}-bgp-password>
 neighbor <CHANGE-ME-isp${me}-peer-ip> ttl-security hops 1
${peer ? ` neighbor <CHANGE-ME-outside-rtr${other}-ip> remote-as <CHANGE-ME-public-asn>
 neighbor <CHANGE-ME-outside-rtr${other}-ip> description ${peer.hostname}
` : ''} !
 address-family ipv4
  network <CHANGE-ME-public-network> mask <CHANGE-ME-public-mask>
  neighbor <CHANGE-ME-isp${me}-peer-ip> activate
  neighbor <CHANGE-ME-isp${me}-peer-ip> route-map RM-FROM-ISP in
  neighbor <CHANGE-ME-isp${me}-peer-ip> prefix-list PL-OWN out
  neighbor <CHANGE-ME-isp${me}-peer-ip> maximum-prefix 1000 80
${peer ? `  neighbor <CHANGE-ME-outside-rtr${other}-ip> activate
  neighbor <CHANGE-ME-outside-rtr${other}-ip> next-hop-self
` : ''} exit-address-family
!
end
`
}

// ── Load balancers ───────────────────────────────────────────────────────────

function loadBalancerConfig(dev: BOMDevice, all: BOMDevice[]): string {
  const pair = tier(all, 'load-balancer')
  const i = Math.max(0, pair.findIndex(d => d.id === dev.id))
  const peer = pair[1 - i]
  const v = PERIMETER_VLANS.dmz
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : Load Balancer (DMZ, ${peer ? (i === 0 ? 'active' : 'standby') : 'standalone'})
# OS     : F5 BIG-IP (F5OS host + TMOS tenant)
# Model  : ${dev.model}
# Generated by NetDesign AI. Replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

# ── 1. F5OS HOST (config mode) ──────────────────────────────────────────────
system config hostname ${dev.hostname}-host
system mgmt-ip config ipv4 system address <CHANGE-ME-f5os-mgmt-ip>
system mgmt-ip config ipv4 prefix-length 24
system mgmt-ip config ipv4 gateway <CHANGE-ME-oob-gateway>
vlans vlan ${v.id} config vlan-id ${v.id} name ${v.name}
interfaces interface ${LB_PORT} config enabled
interfaces interface ${LB_PORT} ethernet switched-vlan config native-vlan ${v.id}
tenants tenant ltm config type BIG-IP image <CHANGE-ME-tmos-image> nodes [ 1 ] mgmt-ip <CHANGE-ME-mgmt-ip> prefix-length 24 gateway <CHANGE-ME-oob-gateway> vlans [ ${v.id} ] vcpu-cores-per-node 4 running-state deployed

# ── 2. TMOS TENANT (tmsh) ───────────────────────────────────────────────────
modify sys global-settings hostname ${dev.hostname}.<CHANGE-ME-domain.example.com> gui-setup disabled
modify auth user admin password <CHANGE-ME-admin-password>
create auth tacacs system-auth servers add { <CHANGE-ME-tacacs-primary-ip> } secret <CHANGE-ME-tacacs-key> service ppp protocol ip
modify auth source type tacacs fallback true
modify sys ntp servers add { <CHANGE-ME-ntp-primary> <CHANGE-ME-ntp-secondary> }
modify sys dns name-servers add { <CHANGE-ME-dns-ip> }
modify sys syslog remote-servers add { SYSLOG1 { host <CHANGE-ME-syslog-ip> remote-port 514 } }
modify sys sshd allow replace-all-with { <CHANGE-ME-mgmt-subnet> }
modify sys snmp users add { netmon { username netmon auth-protocol sha auth-password <CHANGE-ME-snmp-auth-pass> privacy-protocol aes privacy-password <CHANGE-ME-snmp-priv-pass> } }

# Data plane: one arm in the DMZ VLAN; the firewall is the gateway.
create net self DMZ-SELF address ${LB_ADDR.self[i] ?? LB_ADDR.self[0]}/24 vlan ${v.name} allow-service default traffic-group traffic-group-local-only
create net self DMZ-FLOAT address ${LB_ADDR.float}/24 vlan ${v.name} allow-service none traffic-group traffic-group-1
create net route DEFAULT network default gw 10.96.10.1

${peer ? `# High availability: build the trust from ${pair[0].hostname} only.
modify cm device ${dev.hostname}.<CHANGE-ME-domain.example.com> configsync-ip ${LB_ADDR.self[i]} unicast-address { { effective-ip ${LB_ADDR.self[i]} effective-port 1026 ip ${LB_ADDR.self[i]} } { effective-ip management-ip effective-port 1026 ip management-ip } } mirror-ip ${LB_ADDR.self[i]}
${i === 0 ? `modify cm trust-domain Root ca-devices add { ${LB_ADDR.self[1]} } name ${peer.hostname}.<CHANGE-ME-domain.example.com> username admin password <CHANGE-ME-admin-password>
create cm device-group LB-FAILOVER type sync-failover devices add { ${dev.hostname}.<CHANGE-ME-domain.example.com> ${peer.hostname}.<CHANGE-ME-domain.example.com> } auto-sync enabled network-failover enabled
run cm config-sync to-group LB-FAILOVER
` : `# Joins the trust started on ${peer.hostname}; the objects below arrive by config sync.
`}
` : ''}# Application: TLS ends here and is re-encrypted to the servers.
create ltm monitor https MON-HTTPS defaults-from https send "GET /healthz HTTP/1.1\\r\\nHost: <CHANGE-ME-app-fqdn>\\r\\nConnection: close\\r\\n\\r\\n" recv "200 OK"
create ltm pool POOL-WEB members add { <CHANGE-ME-server1-ip>:443 <CHANGE-ME-server2-ip>:443 } monitor MON-HTTPS load-balancing-mode least-connections-member
create ltm profile client-ssl SSL-CLIENT defaults-from clientssl cert-key-chain replace-all-with { APP { cert <CHANGE-ME-app-cert> key <CHANGE-ME-app-key> } } options { dont-insert-empty-fragments no-tlsv1 no-tlsv1.1 }
create ltm virtual VS-WEB-443 destination ${LB_ADDR.vip}:443 ip-protocol tcp pool POOL-WEB profiles add { tcp http SSL-CLIENT { context clientside } serverssl { context serverside } } source-address-translation { type automap } vlans-enabled vlans add { ${v.name} }
create ltm virtual VS-WEB-80 destination ${LB_ADDR.vip}:80 ip-protocol tcp profiles add { tcp http } rules { _sys_https_redirect } vlans-enabled vlans add { ${v.name} }
save sys config
`
}

/** Config for a perimeter / out-of-band tier, or undefined when the tier is not ours. */
export function perimeterConfig(dev: BOMDevice, all: BOMDevice[], useCase: UseCase | '' = ''): string | undefined {
  switch (dev.subLayer) {
    case 'internet-edge': return internetEdgeConfig(dev, all)
    case 'dmz-switch':    return dmzSwitchConfig(dev, all, useCase)
    case 'load-balancer': return loadBalancerConfig(dev, all)
    case 'oob-switch':    return oobSwitchConfig(dev, all)
    default: return undefined
  }
}
