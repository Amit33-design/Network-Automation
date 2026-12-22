/**
 * NetDesign AI: site switches behind the WAN edge (AQ17)
 * ======================================================
 * A WAN or multicloud site used to be a pair of routers with nothing behind
 * them: the routers had LAN addresses, but no port for a user to plug into, no
 * shared gateway between the two routers, and a cable billed from router to
 * router that no config used.
 *
 * Every site now has a pair of access switches. Router m lands on switch m,
 * the two switches are joined by an LACP trunk, and the routers share one VRRP
 * or HSRP gateway per VLAN, so losing a router or a switch keeps half the
 * ports up and the gateway reachable.
 */
import type { BOMDevice } from '@/types'
import {
  ipAdd, isIosXrPlatform, isSdWanEdge, isViptelaOs, sdwanAddressing,
  type FabricInterfaceView, type PortPair,
} from '@/lib/configgen'
import { renderServiceSwitch, serviceSwitchPort } from '@/lib/perimeter'

export const SITE_VLANS = {
  lan:   { id: 10, name: 'SITE-LAN' },
  guest: { id: 20, name: 'SITE-GUEST' },
} as const

const MASK24 = '255.255.255.0'
/** Ports 1-44 are for users, 45-46 for the router, 47-48 join the pair. */
export const SITE_USER_PORTS = 44

const tier = (all: BOMDevice[], sub: string) => all.filter(d => d.subLayer === sub)

export interface SiteLan {
  /** 0-based site number, and which member of the pair this device is. */
  site: number
  member: number
  router: BOMDevice
  sw: BOMDevice
  lan:    { ip: string; vip: string; net: string; swIp: string; routerIf: string }
  /** Only SD-WAN edges segment guests; a plain router has the LAN alone. */
  guest?: { ip: string; vip: string; net: string; routerIf: string }
}

function routerPorts(r: BOMDevice): { lan: string; guest?: string } | undefined {
  if (isIosXrPlatform(r)) return undefined
  if (r.vendor === 'Juniper') return { lan: 'xe-0/1/0' }
  if (!isSdWanEdge(r)) return { lan: 'GigabitEthernet0/0/1' }
  return isViptelaOs(r) ? { lan: 'ge0/2', guest: 'ge0/3' } : { lan: 'GigabitEthernet0/0/2', guest: 'GigabitEthernet0/0/3' }
}

/** The LAN of the site a router or site switch belongs to. */
export function siteLan(dev: BOMDevice, all: BOMDevice[]): SiteLan | undefined {
  const i = tier(all, dev.subLayer).findIndex(d => d.id === dev.id)
  const router = tier(all, 'wan-edge')[i], sw = tier(all, 'site-switch')[i]
  if (i < 0 || !router || !sw || !['wan-edge', 'site-switch'].includes(dev.subLayer)) return undefined
  const ports = routerPorts(router)
  if (!ports) return undefined
  const a = sdwanAddressing(router, all, i)
  const site = Math.floor(i / 2), member = i % 2
  const net = ipAdd('10.101.0.0', site * 256), gnet = ipAdd('10.104.0.0', site * 256)
  return {
    site, member, router, sw,
    lan: { ip: a.lanIp, vip: ipAdd(net, 254), net, swIp: ipAdd(net, 251 + member), routerIf: ports.lan },
    guest: ports.guest ? { ip: a.guestIp, vip: ipAdd(gnet, 254), net: gnet, routerIf: ports.guest } : undefined,
  }
}

/** Every cable between a site's routers and switches. */
export function sitePortMap(all: BOMDevice[]): PortPair[] {
  const out: PortPair[] = []
  const sws = tier(all, 'site-switch')
  sws.forEach((sw, i) => {
    const s = siteLan(sw, all)
    if (!s) return
    const add = (n: number, routerIf: string) =>
      out.push({ a: { device: s.router.hostname, iface: routerIf }, b: { device: sw.hostname, iface: serviceSwitchPort(sw, n) }, kind: 'site' })
    add(45, s.lan.routerIf)
    if (s.guest) add(46, s.guest.routerIf)
    const peer = sws[i + 1]
    if (s.member === 0 && peer) for (const n of [47, 48]) {
      out.push({ a: { device: sw.hostname, iface: serviceSwitchPort(sw, n) }, b: { device: peer.hostname, iface: serviceSwitchPort(peer, n) }, kind: 'peer-link' })
    }
  })
  return out
}

/** Addressed interfaces, for the diagrams and the IP plan. */
export function siteView(dev: BOMDevice, all: BOMDevice[]): FabricInterfaceView[] {
  const s = siteLan(dev, all)
  if (!s) return []
  if (dev.subLayer === 'wan-edge') {
    return [
      ...(isSdWanEdge(dev) ? [] : [{ name: s.lan.routerIf, ip: `${s.lan.ip}/24`, kind: 'handoff' as const }]),
      { name: `Gateway VLAN ${SITE_VLANS.lan.id}`, ip: `${s.lan.vip}/24`, kind: 'handoff' },
    ]
  }
  return [
    ...(dev.vendor === 'Cisco' ? [{ name: `Vlan${SITE_VLANS.lan.id} (mgmt)`, ip: `${s.lan.swIp}/24`, kind: 'loopback' as const }] : []),
    { name: serviceSwitchPort(dev, 45), ip: `access VLAN ${SITE_VLANS.lan.id}`, peer: s.router.hostname, kind: 'handoff' },
    ...(s.guest ? [{ name: serviceSwitchPort(dev, 46), ip: `access VLAN ${SITE_VLANS.guest.id}`, peer: s.router.hostname, kind: 'handoff' as const }] : []),
  ]
}

/** User ports, in the shortest form each OS accepts. */
function userPorts(sw: BOMDevice): string[] {
  const last = SITE_USER_PORTS
  switch (sw.vendor) {
    case 'Juniper':          return Array.from({ length: last }, (_, i) => serviceSwitchPort(sw, i + 1))
    case 'Arista':           return [`Ethernet1-${last}`]
    case 'HPE Aruba':        return [`1/1/1-1/1/${last}`]
    case 'Extreme Networks': return [`1-${last}`]
    default:                 return [`range ${serviceSwitchPort(sw, 1)} - ${last}`]
  }
}

export function siteSwitchConfig(dev: BOMDevice, all: BOMDevice[]): string | undefined {
  if (dev.subLayer !== 'site-switch') return undefined
  const s = siteLan(dev, all)
  const { lan, guest } = SITE_VLANS
  const peer = tier(all, 'site-switch').find(d => d.id !== dev.id && siteLan(d, all)?.site === s?.site)
  const port = (n: number, vlan: { id: number; name: string }, desc: string) => ({ n, name: serviceSwitchPort(dev, n), vlan, desc })
  return renderServiceSwitch(dev, {
    role: `Site Access Switch${s ? ` (site ${s.site + 1})` : ''}`,
    note: [
      `Ports 1-${SITE_USER_PORTS} are for users and sit in VLAN ${lan.id}. Move a port to VLAN ${guest.id} for a guest device.`,
      ...(s ? [`Gateway ${s.lan.vip} is shared by the site's two routers.`] : []),
      ...(dev.vendor === 'Cisco' ? [] : [`Its own management port patches into a spare port of VLAN ${lan.id}.`]),
    ],
    vlans: s?.guest ? [lan, guest] : [lan],
    access: [
      ...userPorts(dev).map((name, i) => ({ n: i + 1, name, vlan: lan, desc: 'USER-PORT' })),
      ...(s ? [port(45, lan, `${s.router.hostname} ${s.lan.routerIf} LAN gateway`)] : []),
      ...(s?.guest ? [port(46, guest, `${s.router.hostname} ${s.guest.routerIf} guest gateway`)] : []),
    ],
    trunk: peer && s ? { ports: [47, 48], desc: `TRUNK-TO-${peer.hostname}`, root: s.member === 0 } : undefined,
    mgmtVlan: lan,
    mgmtIp: s ? { ip: s.lan.swIp, mask: MASK24, gw: s.lan.vip } : undefined,
  })
}
