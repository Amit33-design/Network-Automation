/**
 * NetDesign AI: O-RAN port plan (AQ20)
 * ====================================
 * The fronthaul tier was sized from the radio count alone, so a 500-radio
 * design billed over 1,300 cables onto 12 switches with 576 ports, and 418
 * more onto two routers with 20 ports each. No generated config named the
 * device on the other end of any port.
 *
 * This is the one description of which port joins which device. Tier sizes,
 * billed cables, switch and router configs, diagrams and the NetBox export all
 * read it.
 *
 *   Fronthaul pair   33 radios + 11 DUs + 1 grandmaster, each with one port on
 *                    both switches; one 25G uplink per switch; 2×100G between
 *                    the two switches.
 *   Midhaul block    2 routers for 3 fronthaul pairs (33 DUs) and their CUs,
 *                    each server with one port on both routers. Blocks are
 *                    joined in a 100G ring.
 */
import type { BOMDevice } from '@/types'
import { ipAdd, type PortPair } from '@/lib/configgen'

export const RU_PER_DU = 3
export const DU_PER_CU = 4
/** 33 radios + 11 DUs + grandmaster + uplink = 46 of 48 ports. */
export const RU_PER_PAIR = 33
export const DU_PER_PAIR = RU_PER_PAIR / RU_PER_DU
/** 33 DUs + at most 9 CUs + 3 fronthaul uplinks = 45 of 48 ports. */
export const PAIRS_PER_BLOCK = 3
export const DU_PER_BLOCK = DU_PER_PAIR * PAIRS_PER_BLOCK
const MAX_CU_PER_BLOCK = 9

/** Device count per tier for a number of radios. */
export function oranTiers(radios: number): Record<string, number> {
  const ru = Math.max(1, radios)
  const du = Math.ceil(ru / RU_PER_DU)
  const pairs = Math.ceil(ru / RU_PER_PAIR)
  const blocks = Math.ceil(pairs / PAIRS_PER_BLOCK)
  return {
    'oran-cu': Math.ceil(du / DU_PER_CU), 'oran-du': du, 'oran-ru': ru,
    'oran-fronthaul': pairs * 2, 'oran-midhaul': blocks * 2,
    // One UPF per midhaul block, and never a single one.
    'oran-core': Math.max(2, blocks), 'oran-timing': pairs,
  }
}

// A large design has thousands of radios and asks for its tiers once per device.
const tierCache = new WeakMap<BOMDevice[], { n: number; tiers: Map<string, BOMDevice[]>; index: Map<string, number> }>()
function plan(all: BOMDevice[]) {
  const hit = tierCache.get(all)
  if (hit?.n === all.length) return hit
  const tiers = new Map<string, BOMDevice[]>(), index = new Map<string, number>()
  for (const d of all) {
    if (!d.subLayer.startsWith('oran-')) continue
    if (!tiers.has(d.subLayer)) tiers.set(d.subLayer, [])
    const t = tiers.get(d.subLayer)!
    index.set(d.id, t.length)
    t.push(d)
  }
  const made = { n: all.length, tiers, index }
  tierCache.set(all, made)
  return made
}
const tier = (all: BOMDevice[], sub: string): BOMDevice[] => plan(all).tiers.get(sub) ?? []
/** Position of a device in its tier, or -1. */
const indexOf = (all: BOMDevice[], d: BOMDevice): number => plan(all).index.get(d.id) ?? -1
/** Index of the CU a DU homes to. Consecutive, so a DU and its CU share a block. */
export const homeCuIndex = (du: number) => Math.floor(du / DU_PER_CU)
const cuBlock = (cu: number) => Math.floor((cu * DU_PER_CU) / DU_PER_BLOCK)
const firstCuOf = (block: number) => Math.ceil((block * DU_PER_BLOCK) / DU_PER_CU)

// ── Addresses ────────────────────────────────────────────────────────────────
// F1-C and F1-U sat 256 addresses apart, so the 256th DU's F1-C address was
// the first DU's F1-U address.
export const oranIp = {
  cuF1c: (i: number) => ipAdd('10.240.1.0', i + 1),
  cuF1u: (i: number) => ipAdd('10.240.64.0', i + 1),
  upfN3: (i: number) => ipAdd('10.240.128.0', i + 1),
  duF1c: (i: number) => ipAdd('10.241.1.0', i + 1),
  duF1u: (i: number) => ipAdd('10.241.128.0', i + 1),
  duEcpri: (i: number) => ipAdd('10.242.0.0', i + 1),
  ruEcpri: (i: number) => ipAdd('10.242.128.0', i + 1),
}
/** Management-plane subnet of one fronthaul pair: a /26 with its own gateway. */
export const M_PLANE = { prefix: 26, mask: '255.255.255.192' } as const
export function mPlane(pair: number) {
  const net = ipAdd('10.243.0.0', pair * 64)
  return {
    net, vip: ipAdd(net, 62),
    ru: (slot: number) => ipAdd(net, 1 + slot),
    sw: (member: number) => ipAdd(net, 58 + member),
    router: (member: number) => ipAdd(net, 60 + member),
  }
}
/** Routed /31: the router holds .even, the server .odd. */
const p2p = (base: string, n: number) => ({ router: ipAdd(base, n * 2), host: ipAdd(base, n * 2 + 1) })
export const duP2p = (du: number, member: number) => p2p('10.250.128.0', du * 2 + member)
export const cuP2p = (cu: number, member: number) => p2p('10.250.64.0', cu * 2 + member)
export const upfP2p = (upf: number, member: number) => p2p('10.250.32.0', upf * 2 + member)
const routerP2p = (block: number, n: number) => p2p('10.250.16.0', block * 4 + n)

// ── Port names ───────────────────────────────────────────────────────────────
const sfp = (n: number) => `Ethernet1/${n}`
const twe = (n: number) => `TwentyFiveGigE0/0/0/${n}`
const hu = (n: number) => `HundredGigE0/0/1/${n}`
export const FH_PORT = {
  ru: (slot: number) => sfp(1 + slot),
  du: (slot: number) => sfp(RU_PER_PAIR + 1 + slot),
  timing: sfp(45), uplink: sfp(46), peer: [sfp(49), sfp(50)],
} as const
const MH_PORT = {
  du: (slot: number) => twe(slot),
  cu: (slot: number) => twe(DU_PER_BLOCK + slot),
  fronthaul: (q: number) => twe(DU_PER_BLOCK + MAX_CU_PER_BLOCK + q),
  peer: hu(0), next: hu(1), prev: hu(2), upf: (n: number) => hu(3 + n),
} as const

// ── Per-device wiring ────────────────────────────────────────────────────────
export interface FronthaulPort { name: string; peer: BOMDevice; peerPort: string; use: 'ru' | 'du' | 'timing' | 'uplink' | 'peer' }

/** Every used port of a fronthaul switch. */
export function fronthaulPorts(sw: BOMDevice, all: BOMDevice[]): FronthaulPort[] {
  const sws = tier(all, 'oran-fronthaul')
  const i = indexOf(all, sw)
  if (i < 0) return []
  const pair = Math.floor(i / 2), m = i % 2
  const out: FronthaulPort[] = []
  tier(all, 'oran-ru').slice(pair * RU_PER_PAIR, (pair + 1) * RU_PER_PAIR)
    .forEach((d, k) => out.push({ name: FH_PORT.ru(k), peer: d, peerPort: `port${m + 1}`, use: 'ru' }))
  tier(all, 'oran-du').slice(pair * DU_PER_PAIR, (pair + 1) * DU_PER_PAIR)
    .forEach((d, k) => out.push({ name: FH_PORT.du(k), peer: d, peerPort: `port${m + 1}`, use: 'du' }))
  const gm = tier(all, 'oran-timing')[pair]
  if (gm) out.push({ name: FH_PORT.timing, peer: gm, peerPort: `port${m + 1}`, use: 'timing' })
  const router = tier(all, 'oran-midhaul')[Math.floor(pair / PAIRS_PER_BLOCK) * 2 + m]
  if (router) out.push({ name: FH_PORT.uplink, peer: router, peerPort: MH_PORT.fronthaul(pair % PAIRS_PER_BLOCK), use: 'uplink' })
  const mate = sws[i ^ 1]
  if (mate) for (const p of FH_PORT.peer) out.push({ name: p, peer: mate, peerPort: p, use: 'peer' })
  return out
}

export interface MidhaulPort {
  name: string; peer: BOMDevice; peerPort: string
  use: 'du' | 'cu' | 'upf' | 'fronthaul' | 'router'
  /** This router's address, and the far end's. */
  ip: string; peerIp: string
  /** Addresses behind the far end that this router originates. */
  hosts?: string[]
  /** Fronthaul uplinks only: the management-plane gateway it helps provide. */
  gateway?: { vip: string; member: number }
}

/** Every used port of a midhaul router. */
export function midhaulPorts(rtr: BOMDevice, all: BOMDevice[]): MidhaulPort[] {
  const rtrs = tier(all, 'oran-midhaul')
  const i = indexOf(all, rtr)
  if (i < 0) return []
  const block = Math.floor(i / 2), m = i % 2, blocks = Math.ceil(rtrs.length / 2)
  const out: MidhaulPort[] = []
  tier(all, 'oran-du').slice(block * DU_PER_BLOCK, (block + 1) * DU_PER_BLOCK).forEach((d, k) => {
    const du = block * DU_PER_BLOCK + k
    const a = duP2p(du, m)
    out.push({ name: MH_PORT.du(k), peer: d, peerPort: `port${m + 3}`, use: 'du', ip: a.router, peerIp: a.host, hosts: [oranIp.duF1c(du), oranIp.duF1u(du)] })
  })
  tier(all, 'oran-cu').slice(firstCuOf(block), firstCuOf(block + 1)).forEach((d, k) => {
    const cu = firstCuOf(block) + k
    const a = cuP2p(cu, m)
    out.push({ name: MH_PORT.cu(k), peer: d, peerPort: `port${m + 1}`, use: 'cu', ip: a.router, peerIp: a.host, hosts: [oranIp.cuF1c(cu), oranIp.cuF1u(cu)] })
  })
  const sws = tier(all, 'oran-fronthaul')
  for (let q = 0; q < PAIRS_PER_BLOCK; q++) {
    const pair = block * PAIRS_PER_BLOCK + q, sw = sws[pair * 2 + m]
    if (!sw) continue
    const s = mPlane(pair)
    out.push({ name: MH_PORT.fronthaul(q), peer: sw, peerPort: FH_PORT.uplink, use: 'fronthaul', ip: s.router(m), peerIp: s.sw(m), gateway: { vip: s.vip, member: m } })
  }
  const mate = rtrs[i ^ 1]
  if (mate) {
    const a = routerP2p(block, 0)
    out.push({ name: MH_PORT.peer, peer: mate, peerPort: MH_PORT.peer, use: 'router', ip: m ? a.host : a.router, peerIp: m ? a.router : a.host })
  }
  // Ring between blocks: `next` of one block to `prev` of the following one.
  // Two blocks need one link, not a ring of two.
  const next = blocks > 2 || block + 1 < blocks ? rtrs[((block + 1) % blocks) * 2 + m] : undefined
  if (blocks > 1 && next) {
    const a = routerP2p(block, 1 + m)
    out.push({ name: MH_PORT.next, peer: next, peerPort: MH_PORT.prev, use: 'router', ip: a.router, peerIp: a.host })
  }
  const from = blocks > 2 ? (block + blocks - 1) % blocks : block - 1
  const prev = blocks > 1 && from >= 0 ? rtrs[from * 2 + m] : undefined
  if (prev) {
    const a = routerP2p(from, 1 + m)
    out.push({ name: MH_PORT.prev, peer: prev, peerPort: MH_PORT.next, use: 'router', ip: a.host, peerIp: a.router })
  }
  tier(all, 'oran-core').forEach((d, u) => {
    if (u % blocks !== block) return
    const a = upfP2p(u, m)
    out.push({ name: MH_PORT.upf(Math.floor(u / blocks)), peer: d, peerPort: `port${m + 1}`, use: 'upf', ip: a.router, peerIp: a.host, hosts: [oranIp.upfN3(u)] })
  })
  return out
}

/** The routed uplinks of a DU, CU or UPF: which router, and the next hop. */
export function midhaulUplinks(dev: BOMDevice, all: BOMDevice[]): Array<{ port: string; router: BOMDevice; routerPort: string; ip: string; gateway: string }> {
  const i = indexOf(all, dev)
  const rtrs = tier(all, 'oran-midhaul')
  if (i < 0 || !rtrs.length) return []
  const block = dev.subLayer === 'oran-du' ? Math.floor(i / DU_PER_BLOCK) : dev.subLayer === 'oran-cu' ? cuBlock(i) : i % Math.ceil(rtrs.length / 2)
  return rtrs.slice(block * 2, block * 2 + 2).flatMap(router => midhaulPorts(router, all)
    .filter(p => p.peer.id === dev.id)
    .map(p => ({ port: p.peerPort, router, routerPort: p.name, ip: p.peerIp, gateway: p.ip })))
}

/** The fronthaul switch ports a radio, DU or grandmaster lands on. */
export function fronthaulUplinks(dev: BOMDevice, all: BOMDevice[]): Array<{ port: string; sw: BOMDevice; swPort: string }> {
  const i = indexOf(all, dev)
  if (i < 0) return []
  const per = dev.subLayer === 'oran-ru' ? RU_PER_PAIR : dev.subLayer === 'oran-du' ? DU_PER_PAIR : 1
  const pair = Math.floor(i / per)
  const swPort = dev.subLayer === 'oran-ru' ? FH_PORT.ru(i % per) : dev.subLayer === 'oran-du' ? FH_PORT.du(i % per) : FH_PORT.timing
  return tier(all, 'oran-fronthaul').slice(pair * 2, pair * 2 + 2).map((sw, m) => ({ port: `port${m + 1}`, sw, swPort }))
}

/** The UPF a CU sends user traffic to: the one on its own routers. */
export const upfForCu = (cu: number, upfs: number) => cuBlock(cu) % upfs

/** Every O-RAN cable, once. */
export function oranPortMap(all: BOMDevice[]): PortPair[] {
  const out: PortPair[] = []
  // Port names on servers, radios and clocks are the cable plan's own numbering.
  const host = (d: BOMDevice, iface: string) => ({ device: d.hostname, iface, unconfigured: true })
  for (const sw of tier(all, 'oran-fronthaul')) {
    const me = (iface: string) => ({ device: sw.hostname, iface })
    for (const p of fronthaulPorts(sw, all)) {
      if (p.use === 'ru' || p.use === 'timing') out.push({ a: host(p.peer, p.peerPort), b: me(p.name), kind: 'oran' })
      else if (p.use === 'du') out.push({ a: me(p.name), b: host(p.peer, p.peerPort), kind: 'oran' })
      else if (p.use === 'uplink') out.push({ a: me(p.name), b: { device: p.peer.hostname, iface: p.peerPort }, kind: 'oran' })
    }
  }
  const sws = tier(all, 'oran-fronthaul')
  for (let i = 0; i + 1 < sws.length; i += 2) for (const p of FH_PORT.peer) {
    out.push({ a: { device: sws[i].hostname, iface: p }, b: { device: sws[i + 1].hostname, iface: p }, kind: 'peer-link' })
  }
  tier(all, 'oran-midhaul').forEach((r, i) => {
    const me = (iface: string) => ({ device: r.hostname, iface })
    for (const p of midhaulPorts(r, all)) {
      if (p.use === 'du') out.push({ a: host(p.peer, p.peerPort), b: me(p.name), kind: 'oran' })
      else if (p.use === 'cu' || p.use === 'upf') out.push({ a: me(p.name), b: host(p.peer, p.peerPort), kind: 'oran' })
      else if (p.use === 'router' && (p.name === MH_PORT.next || (p.name === MH_PORT.peer && i % 2 === 0))) {
        out.push({ a: me(p.name), b: { device: p.peer.hostname, iface: p.peerPort }, kind: 'oran' })
      }
    }
  })
  return out
}

/** Run length and rate of a cable, by the two tiers it joins. */
export function oranRun(from: string, to: string): { lengthM: number; speed: string } {
  const k = [from, to].map(x => x.replace('oran-', '')).join('|')
  switch (k) {
    case 'ru|fronthaul':        return { lengthM: 300, speed: '25G' }    // radio to cell-site switch
    case 'fronthaul|du':        return { lengthM: 20, speed: '25G' }     // DUs sit with the switches
    case 'timing|fronthaul':    return { lengthM: 20, speed: '1G' }
    case 'fronthaul|fronthaul': return { lengthM: 3, speed: '100G' }
    case 'midhaul|cu':          return { lengthM: 20, speed: '25G' }     // CUs sit with the routers
    case 'midhaul|midhaul':     return { lengthM: 10000, speed: '100G' } // ring; the in-pair cable is billed at the same reach
    case 'midhaul|core':        return { lengthM: 10000, speed: '100G' } // aggregation to regional core
    default:                    return { lengthM: 2000, speed: '25G' }   // cell site to aggregation
  }
}
