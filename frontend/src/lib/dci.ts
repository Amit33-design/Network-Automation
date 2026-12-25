/**
 * NetDesign AI: interconnect between the data centres of a multisite design (AQ18)
 * ================================================================================
 * Two layers, each with one job:
 *   reachability  Border leaves run eBGP to the site's WAN routers and exchange
 *                 ONE prefix per site (its loopbacks and tunnel endpoints).
 *                 In and out filters name those prefixes exactly, so a route
 *                 can never loop back through the second router or border leaf.
 *   overlay       The first two spines of each site run multihop EVPN sessions
 *                 to the first two spines of every other site. The next-hop is
 *                 kept, so leaves at different sites tunnel to each other
 *                 directly and the stretched VLANs work end to end.
 *
 * Everything is written in the site 1 address plan and moved by `readdress`;
 * values that belong to another site are wrapped in `finalValue`.
 */
import type { BOMDevice } from '@/types'
import {
  borderLeaves, handoffPortName, ipAdd, isBorderLeaf, isIosXrPlatform, isSdWanEdge, isViptelaOs, leafHostPortMax,
  roleIndex, roleIp, RoleSlot, sdwanAddressing, wanLoopbackIp, type FabricInterfaceView, type PortPair,
} from '@/lib/configgen'
import { finalValue, readdress, siteAggregate, siteAsn, siteGroups, siteScope } from '@/lib/site-plan'

/** Spines per site that carry the inter-site EVPN sessions. */
const DCI_SPINES = 2
const WAN_ASN = 65200
/** Leaf pairs that share one VTEP share one AS; EVPN-multihomed leaves have one each. */
const PAIR_ASN = new Set(['Cisco', 'Arista', 'Dell EMC', 'Extreme Networks'])

const tier = (all: BOMDevice[], sub: string) => all.filter(d => d.subLayer === sub)
const leafAsn = (d: BOMDevice, site: BOMDevice[]) => {
  const i = roleIndex(d, site, 0)
  return PAIR_ASN.has(d.vendor) ? 65001 + Math.floor(i / 2) : 65001 + i
}
const wanAsn = (d: BOMDevice, site: BOMDevice[]) => WAN_ASN + (d.vendor === 'Juniper' ? roleIndex(d, site, 0) : 0)

/** The two router ports toward the border leaves; undefined where no config is generated for them. */
function routerPorts(r: BOMDevice): [string, string] | undefined {
  if (isIosXrPlatform(r) || isViptelaOs(r)) return undefined
  if (r.vendor === 'Juniper') return ['xe-0/1/0', 'xe-0/1/1']
  if (r.vendor !== 'Cisco') return undefined
  if (/ASR ?100/i.test(r.model)) return ['TenGigabitEthernet0/1/0', 'TenGigabitEthernet0/1/1']
  return isSdWanEdge(r) ? ['TenGigabitEthernet0/0/4', 'TenGigabitEthernet0/0/5'] : ['GigabitEthernet0/0/1', 'GigabitEthernet0/0/2']
}

/** Routers of the site that attach to its border leaves. */
function dciRouters(site: BOMDevice[]): BOMDevice[] {
  return tier(site, 'wan-edge').filter(d => d.site !== undefined && routerPorts(d)).slice(0, 2)
}

/** Host ports a border leaf gives up for the interconnect. */
export function dciPortCount(all: BOMDevice[]): number {
  return dciRouters(all).length
}

export interface DciLink {
  leaf: BOMDevice; router: BOMDevice
  leafIf: string; routerIf: string
  leafIp: string; routerIp: string
}

/** Every border-leaf-to-router link of one site, addressed in the site 1 plan. */
function siteLinks(site: BOMDevice[]): DciLink[] {
  const routers = dciRouters(site)
  if (!routers.length) return []
  const firewalls = tier(site, 'firewall').length
  return routers.flatMap((router, r) => borderLeaves(site).map((leaf, m) => {
    const net = ipAdd('10.99.0.0', (r * 2 + m) * 2)
    return {
      leaf, router, leafIf: handoffPortName(leaf, leafHostPortMax(leaf, site) + firewalls + 1 + r), routerIf: routerPorts(router)![m],
      leafIp: net, routerIp: ipAdd(net, 1),
    }
  }))
}

export function dciPortMap(site: BOMDevice[]): PortPair[] {
  return siteLinks(site).map(l => ({ a: { device: l.router.hostname, iface: l.routerIf }, b: { device: l.leaf.hostname, iface: l.leafIf }, kind: 'dci' }))
}

/** Whether a router carries the interconnect instead of a branch LAN. */
export function isDciRouter(dev: BOMDevice, site: BOMDevice[]): boolean {
  return dev.subLayer === 'wan-edge' && siteLinks(site).some(l => l.router.id === dev.id)
}

export function dciView(dev: BOMDevice, site: BOMDevice[]): FabricInterfaceView[] {
  return siteLinks(site).flatMap((l): FabricInterfaceView[] =>
    l.leaf.id === dev.id ? [{ name: l.leafIf, ip: `${l.leafIp}/31`, peer: l.router.hostname, kind: 'fabric' }]
      : l.router.id === dev.id ? [{ name: l.routerIf, ip: `${l.routerIp}/31`, peer: l.leaf.hostname, kind: 'fabric' }] : [])
}

export interface DciPeer { dev: BOMDevice; ip: string; asn: number }

/** Spines at the other sites this spine runs EVPN with. */
export function dciSpinePeers(dev: BOMDevice, all: BOMDevice[]): DciPeer[] {
  if (dev.site === undefined || dev.subLayer !== 'spine' || roleIndex(dev, siteScope(dev, all), 0) >= DCI_SPINES) return []
  return siteGroups(all).filter(g => g[0].site !== dev.site && dciRouters(g).length).flatMap(g =>
    tier(g, 'spine').slice(0, DCI_SPINES).map((s, i) => ({
      dev: s, ip: readdress(roleIp('10.255.1.1', RoleSlot.SpineLoopback, i), s.site), asn: siteAsn(65000, s.site),
    })))
}

interface Agg { net: string; len: number; mask: string }
const banner = (c: string, t: string) => `\n${c} ── ${t} ${'─'.repeat(Math.max(3, 74 - t.length))}\n`

/** The interconnect section of a device's config; empty for devices that play no part in it. */
export function dciConfig(dev: BOMDevice, all: BOMDevice[]): string {
  if (dev.site === undefined) return ''
  const site = siteScope(dev, all)
  const remote = siteGroups(all).filter(g => g[0].site !== dev.site).map(g => siteAggregate(g[0].site!))
    .map(a => ({ ...a, net: finalValue(a.net) }))
  if (!remote.length || !dciRouters(site).length) return ''
  const own = siteAggregate(dev.site)
  const local = { ...own, net: finalValue(own.net) }
  if (dev.subLayer === 'spine') {
    const peers = dciSpinePeers(dev, all).map(p => ({ ip: finalValue(p.ip), asn: finalValue(p.asn), name: p.dev.hostname }))
    return peers.length ? spineDci(dev.vendor, roleIp('10.255.1.1', RoleSlot.SpineLoopback, roleIndex(dev, site, 0)), peers) : ''
  }
  const links = siteLinks(site)
  if (dev.subLayer === 'leaf' && isBorderLeaf(dev, site)) {
    return leafDci(dev, leafAsn(dev, site), local, remote, links.filter(l => l.leaf.id === dev.id)
      .map(l => ({ name: l.leafIf, port: Number(l.leafIf.match(/(\d+)$/)![1]), ip: l.leafIp, peerIp: l.routerIp, peerAsn: wanAsn(l.router, site), peer: l.router.hostname })))
  }
  if (isDciRouter(dev, site)) {
    return routerDci(dev, all, wanAsn(dev, site), local, remote, links.filter(l => l.router.id === dev.id)
      .map(l => ({ name: l.routerIf, port: 0, ip: l.routerIp, peerIp: l.leafIp, peerAsn: leafAsn(l.leaf, site), peer: l.leaf.hostname })))
  }
  return ''
}

interface Peer { ip: string; asn: string; name: string }

function spineDci(vendor: string, lo0: string, peers: Peer[]): string {
  const why = 'EVPN to the spines of the other sites. The path crosses border leaf, WAN and border leaf.'
  switch (vendor) {
    case 'Cisco': return banner('!', 'SITE INTERCONNECT: EVPN') + `! ${why}
router bgp 65000
  template peer DCI-PEER
    update-source loopback0
    ebgp-multihop 10
    timers 10 30
    address-family l2vpn evpn
      send-community both
      route-map NH-UNCHANGED out
${peers.map(p => `  neighbor ${p.ip}
    inherit peer DCI-PEER
    remote-as ${p.asn}
    description DCI ${p.name}`).join('\n')}
`
    case 'Arista': return banner('!', 'SITE INTERCONNECT: EVPN') + `! ${why}
router bgp 65000
  neighbor DCI-PEER peer group
  neighbor DCI-PEER update-source Loopback0
  neighbor DCI-PEER ebgp-multihop 10
  neighbor DCI-PEER send-community extended
  neighbor DCI-PEER maximum-routes 0
${peers.map(p => `  neighbor ${p.ip} peer group DCI-PEER
  neighbor ${p.ip} remote-as ${p.asn}
  neighbor ${p.ip} description DCI ${p.name}`).join('\n')}
  address-family evpn
    neighbor DCI-PEER activate
    neighbor DCI-PEER next-hop-unchanged
`
    case 'Juniper': return banner('#', 'SITE INTERCONNECT: EVPN') + `# ${why}
set protocols bgp group DCI type external
set protocols bgp group DCI local-address ${lo0}
set protocols bgp group DCI multihop ttl 10
set protocols bgp group DCI multihop no-nexthop-change
set protocols bgp group DCI family evpn signaling
${peers.map(p => `set protocols bgp group DCI neighbor ${p.ip} description "DCI ${p.name}"
set protocols bgp group DCI neighbor ${p.ip} peer-as ${p.asn}`).join('\n')}
`
    case 'Nokia': return banner('    #', 'SITE INTERCONNECT: EVPN') + `    # ${why}
    network-instance default {
        protocols {
            bgp {
                group dci-spines {
                    afi-safi evpn {
                        admin-state enable
                    }
                    afi-safi ipv4-unicast {
                        admin-state disable
                    }
                    multihop {
                        admin-state enable
                        maximum-hops 10
                    }
                    transport {
                        local-address ${lo0}
                    }
                }
${peers.map(p => `                neighbor ${p.ip} {
                    description "DCI ${p.name}"
                    peer-as ${p.asn}
                    peer-group dci-spines
                }`).join('\n')}
            }
        }
    }
`
    case 'Dell EMC': return banner('!', 'SITE INTERCONNECT: EVPN') + `! ${why}
router bgp 65000
${peers.map(p => `  neighbor ${p.ip}
    description DCI ${p.name}
    remote-as ${p.asn}
    ebgp-multihop 10
    update-source loopback 0
    no shutdown
    address-family ipv4 unicast
      no activate
    address-family l2vpn evpn
      activate
      route-map NH-UNCHANGED out`).join('\n')}
`
    case 'HPE Aruba': return banner('!', 'SITE INTERCONNECT: EVPN') + `! ${why}
router bgp 65000
${peers.map(p => `    neighbor ${p.ip} remote-as ${p.asn}
    neighbor ${p.ip} description DCI: ${p.name}
    neighbor ${p.ip} update-source loopback 0
    neighbor ${p.ip} ebgp-multihop 10`).join('\n')}
    address-family l2vpn evpn
${peers.map(p => `        neighbor ${p.ip} activate
        neighbor ${p.ip} send-community extended
        neighbor ${p.ip} next-hop-unchanged`).join('\n')}
    exit-address-family
`
    case 'Extreme Networks': return banner('#', 'SITE INTERCONNECT: EVPN') + `# ${why}
${peers.map(p => `create bgp neighbor ${p.ip} remote-AS-number ${p.asn} multi-hop
configure bgp neighbor ${p.ip} description "DCI ${p.name}"
configure bgp neighbor ${p.ip} source-interface ipaddress ${lo0}
enable bgp neighbor ${p.ip} capability l2vpn-evpn
enable bgp neighbor ${p.ip} address-family l2vpn-evpn next-hop-unchanged
enable bgp neighbor ${p.ip}`).join('\n')}
`
    default: return ''
  }
}

interface Link { name: string; port: number; ip: string; peerIp: string; peerAsn: number; peer: string }

function leafDci(dev: BOMDevice, asn: number, own: Agg, remote: Agg[], links: Link[]): string {
  const cidr = (a: Agg) => `${a.net}/${a.len}`
  const title = 'SITE INTERCONNECT: BORDER LEAF TO WAN ROUTERS'
  const why = 'One prefix per site is exchanged. Exact filters both ways keep it loop free.'
  switch (dev.vendor) {
    case 'Cisco': return banner('!', title) + `! ${why}
ip route ${cidr(own)} Null0
ip prefix-list DCI-LOCAL seq 5 permit ${cidr(own)}
${remote.map((a, i) => `ip prefix-list DCI-REMOTE seq ${(i + 1) * 5} permit ${cidr(a)}`).join('\n')}
route-map DCI-OUT permit 10
  match ip address prefix-list DCI-LOCAL
route-map DCI-IN permit 10
  match ip address prefix-list DCI-REMOTE
!
${links.map(l => `interface ${l.name}
  description DCI: ${l.peer}
  no switchport
  mtu 9216
  ip address ${l.ip}/31
  no shutdown
!`).join('\n')}
router bgp ${asn}
  address-family ipv4 unicast
    network ${cidr(own)}
${links.map(l => `  neighbor ${l.peerIp}
    remote-as ${l.peerAsn}
    description DCI ${l.peer}
    timers 3 9
    address-family ipv4 unicast
      route-map DCI-IN in
      route-map DCI-OUT out`).join('\n')}
!
! The other sites' prefixes, for the leaves that have no WAN link.
router isis 1
  address-family ipv4 unicast
    redistribute bgp ${asn} route-map DCI-IN
!
`
    case 'Arista': return banner('!', title) + `! ${why}
ip route ${cidr(own)} Null0
ip prefix-list DCI-LOCAL seq 5 permit ${cidr(own)}
${remote.map((a, i) => `ip prefix-list DCI-REMOTE seq ${(i + 1) * 5} permit ${cidr(a)}`).join('\n')}
route-map DCI-OUT permit 10
  match ip address prefix-list DCI-LOCAL
route-map DCI-IN permit 10
  match ip address prefix-list DCI-REMOTE
!
${links.map(l => `interface ${l.name}
  description DCI: ${l.peer}
  no switchport
  mtu 9214
  ip address ${l.ip}/31
  no shutdown
!`).join('\n')}
router bgp ${asn}
  ! EOS gives eBGP a distance of 200. IS-IS would win with the copy the other
  ! border leaf redistributes, and the two would withdraw each other's route.
  distance bgp 20 200 200
${links.map(l => `  neighbor ${l.peerIp} remote-as ${l.peerAsn}
  neighbor ${l.peerIp} description DCI ${l.peer}
  neighbor ${l.peerIp} timers 3 9`).join('\n')}
  address-family ipv4
    network ${cidr(own)}
${links.map(l => `    neighbor ${l.peerIp} activate
    neighbor ${l.peerIp} route-map DCI-IN in
    neighbor ${l.peerIp} route-map DCI-OUT out`).join('\n')}
!
router isis UNDERLAY
  redistribute bgp route-map DCI-IN
!
`
    case 'Juniper': return banner('#', title) + `# ${why}
${links.map(l => `set interfaces ${l.name} description "DCI: ${l.peer}"
set interfaces ${l.name} mtu 9216
set interfaces ${l.name} unit 0 family inet address ${l.ip}/31`).join('\n')}
set routing-options static route ${cidr(own)} discard
set policy-options policy-statement DCI-OUT term LOCAL from route-filter ${cidr(own)} exact
set policy-options policy-statement DCI-OUT term LOCAL then accept
set policy-options policy-statement DCI-OUT term REST then reject
${remote.map(a => `set policy-options policy-statement DCI-IN term REMOTE from route-filter ${cidr(a)} exact`).join('\n')}
set policy-options policy-statement DCI-IN term REMOTE then accept
set policy-options policy-statement DCI-IN term REST then reject
set policy-options policy-statement DCI-TO-ISIS term REMOTE from protocol bgp
${remote.map(a => `set policy-options policy-statement DCI-TO-ISIS term REMOTE from route-filter ${cidr(a)} exact`).join('\n')}
set policy-options policy-statement DCI-TO-ISIS term REMOTE then accept
set protocols bgp group DCI type external
set protocols bgp group DCI family inet unicast
set protocols bgp group DCI import DCI-IN
set protocols bgp group DCI export DCI-OUT
# Preferred over the copy the other border leaf redistributes into IS-IS (18).
set protocols bgp group DCI preference 15
${links.map(l => `set protocols bgp group DCI neighbor ${l.peerIp} description "DCI ${l.peer}"
set protocols bgp group DCI neighbor ${l.peerIp} peer-as ${l.peerAsn}`).join('\n')}
set protocols isis export DCI-TO-ISIS
`
    case 'Nokia': return banner('    #', title) + `    # ${why}
${links.map(l => `    interface ${l.name} {
        description "DCI: ${l.peer}"
        admin-state enable
        mtu 9232
        subinterface 0 {
            ipv4 {
                address ${l.ip}/31 { }
            }
        }
    }`).join('\n')}
    routing-policy {
        prefix-set DCI-LOCAL {
            prefix ${cidr(own)} mask-length-range exact { }
        }
        prefix-set DCI-REMOTE {
${remote.map(a => `            prefix ${cidr(a)} mask-length-range exact { }`).join('\n')}
        }
${(['LOCAL', 'REMOTE'] as const).map(s => `        policy DCI-${s === 'LOCAL' ? 'OUT' : 'IN'} {
            default-action {
                policy-result reject
            }
            statement 10 {
                match {
                    prefix-set DCI-${s}
                }
                action {
                    policy-result accept
                }
            }
        }`).join('\n')}
    }
    network-instance default {
${links.map(l => `        interface ${l.name}.0 { }`).join('\n')}
        static-routes {
            route ${cidr(own)} {
                next-hop-group DCI-BLACKHOLE
            }
        }
        next-hop-groups {
            group DCI-BLACKHOLE {
                blackhole { }
            }
        }
        protocols {
            isis {
                instance default {
                    export-policy DCI-IN
                }
            }
            bgp {
                # Preferred over the copy the other border leaf puts into IS-IS.
                preference {
                    ebgp 15
                }
                group dci {
                    export-policy DCI-OUT
                    import-policy DCI-IN
                    afi-safi evpn {
                        admin-state disable
                    }
                    afi-safi ipv4-unicast {
                        admin-state enable
                    }
                }
${links.map(l => `                neighbor ${l.peerIp} {
                    description "DCI ${l.peer}"
                    peer-as ${l.peerAsn}
                    peer-group dci
                }`).join('\n')}
            }
        }
    }
`
    case 'Dell EMC': return banner('!', title) + `! ${why}
ip route ${cidr(own)} interface null 0
ip prefix-list DCI-LOCAL seq 5 permit ${cidr(own)}
${remote.map((a, i) => `ip prefix-list DCI-REMOTE seq ${(i + 1) * 5} permit ${cidr(a)}`).join('\n')}
route-map DCI-OUT permit 10
  match ip address prefix-list DCI-LOCAL
route-map DCI-IN permit 10
  match ip address prefix-list DCI-REMOTE
!
${links.map(l => `interface ${l.name}
  description "DCI: ${l.peer}"
  no switchport
  mtu 9216
  ip address ${l.ip}/31
  no shutdown
!`).join('\n')}
router bgp ${asn}
  address-family ipv4 unicast
    network ${cidr(own)}
${links.map(l => `  neighbor ${l.peerIp}
    description "DCI ${l.peer}"
    remote-as ${l.peerAsn}
    timers 3 9
    no shutdown
    address-family ipv4 unicast
      activate
      route-map DCI-IN in
      route-map DCI-OUT out`).join('\n')}
!
`
    case 'HPE Aruba': return banner('!', title) + `! ${why}
ip route ${cidr(own)} blackhole
ip prefix-list DCI-LOCAL seq 5 permit ${cidr(own)}
${remote.map((a, i) => `ip prefix-list DCI-REMOTE seq ${(i + 1) * 5} permit ${cidr(a)}`).join('\n')}
route-map DCI-OUT permit seq 10
    match ip address prefix-list DCI-LOCAL
route-map DCI-IN permit seq 10
    match ip address prefix-list DCI-REMOTE
!
${links.map(l => `interface ${l.name}
    description DCI: ${l.peer}
    no shutdown
    mtu 9198
    routing
    ip mtu 9198
    ip address ${l.ip}/31
!`).join('\n')}
router bgp ${asn}
${links.map(l => `    neighbor ${l.peerIp} remote-as ${l.peerAsn}
    neighbor ${l.peerIp} description DCI: ${l.peer}
    neighbor ${l.peerIp} timers 3 9`).join('\n')}
    address-family ipv4 unicast
        network ${cidr(own)}
${links.map(l => `        neighbor ${l.peerIp} activate
        neighbor ${l.peerIp} route-map DCI-IN in
        neighbor ${l.peerIp} route-map DCI-OUT out`).join('\n')}
    exit-address-family
!
`
    case 'Extreme Networks': return banner('#', title) + `# ${why}
# EXOS policies are files, not CLI. Create these two before the neighbor lines:
#   DCI-OUT.pol  entry LOCAL  { if { nlri ${cidr(own)} exact; } then { permit; } }
#                entry REST   { if { } then { deny; } }
#   DCI-IN.pol   ${remote.map((a, i) => `entry SITE${i + 1} { if { nlri ${cidr(a)} exact; } then { permit; } }`).join('\n#                ')}
#                entry REST   { if { } then { deny; } }
${links.map((l, i) => `create vlan DCI-${i + 1}
configure vlan DCI-${i + 1} add ports ${l.port} untagged
configure vlan DCI-${i + 1} ipaddress ${l.ip} 255.255.255.254
configure ports ${l.port} description-string "DCI: ${l.peer}"
enable ipforwarding vlan DCI-${i + 1}`).join('\n')}
configure iproute add blackhole ${cidr(own)}
configure bgp add network ${cidr(own)}
${links.map(l => `create bgp neighbor ${l.peerIp} remote-AS-number ${l.peerAsn}
configure bgp neighbor ${l.peerIp} description "DCI ${l.peer}"
configure bgp neighbor ${l.peerIp} timer keep-alive 3 hold-time 9
configure bgp neighbor ${l.peerIp} route-policy in DCI-IN
configure bgp neighbor ${l.peerIp} route-policy out DCI-OUT
enable bgp neighbor ${l.peerIp}`).join('\n')}
`
    default: return ''
  }
}

const MTU_NOTE = `VXLAN adds 50 bytes and the WAN tunnel its own header. Order circuits with an
{c} MTU of at least 1700 bytes for 1500-byte servers, or 9216 for jumbo frames:
{c} a VXLAN packet that does not fit is dropped, not fragmented.`

function routerDci(dev: BOMDevice, all: BOMDevice[], asn: number, own: Agg, remote: Agg[], links: Link[]): string {
  const site = siteScope(dev, all)
  const cidr = (a: Agg) => `${a.net}/${a.len}`
  const title = 'SITE INTERCONNECT: DATA CENTRE SIDE'
  if (dev.vendor === 'Juniper') return banner('#', title) + `# ${MTU_NOTE.replace(/\{c\}/g, '#')}
${links.map(l => `set interfaces ${l.name} description "DCI: ${l.peer}"
set interfaces ${l.name} mtu 9216
set interfaces ${l.name} unit 0 family inet address ${l.ip}/31`).join('\n')}
set protocols bgp group DC-BORDER type external
set protocols bgp group DC-BORDER local-as ${asn}
set protocols bgp group DC-BORDER family inet unicast
set protocols bgp group DC-BORDER multipath multiple-as
${links.map(l => `set protocols bgp group DC-BORDER neighbor ${l.peerIp} description "DCI ${l.peer}"
set protocols bgp group DC-BORDER neighbor ${l.peerIp} peer-as ${l.peerAsn}`).join('\n')}
# The provider learns this site's prefix only and sends the other sites'.
set policy-options policy-statement ADVERTISE-DC term LOCAL from route-filter ${cidr(own)} exact
set policy-options policy-statement ADVERTISE-DC term LOCAL then accept
set policy-options policy-statement ADVERTISE-DC term REST then reject
set protocols bgp group WAN-PEERS export ADVERTISE-DC
`
  if (isSdWanEdge(dev)) return banner('!', title) + `! ${MTU_NOTE.replace(/\{c\}/g, '!')}
${links.map(l => `interface ${l.name}
 description DCI: ${l.peer}
 mtu 9216
 vrf forwarding 1
 ip address ${l.ip} 255.255.255.254
 no shutdown
!`).join('\n')}
router bgp ${asn}
 bgp router-id ${sdwanAddressing(dev, site).sysIp}
 bgp log-neighbor-changes
 address-family ipv4 vrf 1
  redistribute omp
${links.map(l => `  neighbor ${l.peerIp} remote-as ${l.peerAsn}
  neighbor ${l.peerIp} description DCI ${l.peer}
  neighbor ${l.peerIp} timers 3 9
  neighbor ${l.peerIp} activate`).join('\n')}
 exit-address-family
!
sdwan
 omp
  address-family ipv4 vrf 1
   advertise bgp
  exit
 exit
!
`
  return banner('!', title) + `! ${MTU_NOTE.replace(/\{c\}/g, '!')}
${links.map(l => `interface ${l.name}
 description DCI: ${l.peer}
 mtu 9216
 ip address ${l.ip} 255.255.255.254
 no shutdown
!`).join('\n')}
router bgp ${asn}
 bgp router-id ${wanLoopbackIp(dev, site, 0)}
${links.map(l => ` neighbor ${l.peerIp} remote-as ${l.peerAsn}
 neighbor ${l.peerIp} description DCI ${l.peer}
 neighbor ${l.peerIp} timers 3 9`).join('\n')}
 address-family ipv4
${links.map(l => `  neighbor ${l.peerIp} activate`).join('\n')}
!
ip prefix-list PL-OUT seq 20 permit ${cidr(own)}
${remote.map((a, i) => `ip prefix-list PL-IN  seq ${10 + i} permit ${cidr(a)}`).join('\n')}
!
`
}
