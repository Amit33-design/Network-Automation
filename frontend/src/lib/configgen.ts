/**
 * configgen.ts — Device configuration generators
 *
 * Design rules (enforced here):
 *  1. Each function emits ONE complete, self-contained config block — no
 *     "POLICY BLOCKS appended" sections that duplicate AAA/SNMP/NTP.
 *  2. Underlay = IS-IS for DC/GPU spine-leaf; OSPF for campus/WAN.
 *     Never both simultaneously.
 *  3. All credentials use <CHANGE-ME-*> placeholders. Never commit real secrets.
 *  4. Firewall roles produce zone-based / vendor-native configs, not router configs.
 *  5. GPU QoS includes ECN, WRED, PFC priority-3, DCQCN buffer carving.
 */

import type { AppType, BOMDevice, UseCase } from '@/types'
import { applyPolicies } from '@/lib/policies'
import { dciConfig, dciPortCount, dciPortMap, dciView, isDciRouter } from '@/lib/dci'
import { readdress, readdressAll, siteGroups, siteScope } from '@/lib/site-plan'
import {
  DU_PER_PAIR, M_PLANE, RU_PER_DU, RU_PER_PAIR, fronthaulPorts, fronthaulUplinks, homeCuIndex, mPlane,
  midhaulPorts, midhaulUplinks, oranIp, oranPortMap, upfForCu,
} from '@/lib/oran-plant'
import { siteLan, sitePortMap, siteSwitchConfig, siteView, type SiteLan } from '@/lib/branch'
import { firewallEdge, LB_ADDR, PERIMETER_VLANS, perimeterConfig, perimeterPortMap, perimeterView } from '@/lib/perimeter'

// ── Shared helpers ─────────────────────────────────────────────────────────────

/** Single management block used exactly once per config. */
/**
 * Management-plane SSH hardening — AJ1.
 *
 * Measured on generated DC designs before this existed: only 4 of 14 Cisco
 * devices had ANY ssh statement, and Arista / NVIDIA / Dell EMC had 0 of 14.
 * The NX-OS spine emitted `ssh version 2` while the leaf emitted nothing, and
 * the same spine/leaf split existed on Arista — the "fix landed on one role /
 * one vendor" signature this codebase keeps paying for. Campus was fine, so
 * the gap was specifically the fabric.
 *
 * One helper per CLI family rather than five inline copies: a duplicated
 * management plane is exactly what drifted in the first place.
 *
 * Telnet is stated EXPLICITLY rather than left to the platform default. On
 * NX-OS and OS10 the daemon is off unless a feature is enabled, but an
 * auditor reads the config, not the default — and `no feature telnet` is
 * also what stops someone re-enabling it in a later change.
 */
export type SshFamily = 'nxos' | 'eos' | 'nvue' | 'dellos10'

export function sshHardeningBlock(family: SshFamily, srcIface = ''): string {
  switch (family) {
    case 'nxos':
      return `! ── SSH / REMOTE ACCESS (AJ1) ───────────────────────────────────────────────
no feature telnet
feature ssh
ssh version 2
ssh key rsa 2048 force
ip ssh source-interface ${srcIface || 'mgmt0'}
line vty
  exec-timeout 10
  session-limit 4
!`
    case 'eos':
      return `! ── SSH / REMOTE ACCESS (AJ1) ───────────────────────────────────────────────
no management telnet
management ssh
  idle-timeout 10
  authentication mode password
  no shutdown
  vrf MGMT
    no shutdown
!`
    case 'nvue':
      return `# ── SSH / REMOTE ACCESS (AJ1) ───────────────────────────────────────────────
nv set system ssh-server state enabled
nv set system ssh-server permit-root-login no
nv set system ssh-server password-authentication yes
nv set system ssh-server vrf mgmt
#`
    case 'dellos10':
      return `! ── SSH / REMOTE ACCESS (AJ1) ───────────────────────────────────────────────
no ip telnet server enable
ip ssh server enable
ip ssh server version 2
ip ssh server vrf management
ip ssh server login-grace-time 60
!`
  }
}

/**
 * The IOS-XE management plane. `src` is the interface every management
 * service sources from, and the caller must pass one its config really
 * defines (AM3). This block used to take a VLAN number and ALSO carry a second
 * NTP/syslog/SNMP section sourced from Loopback0 (added in AA1 without
 * noticing the originals further down), so every device configured NTP and
 * syslog twice from two different interfaces — and the routers that used it
 * (ISR firewall, WAN edge) defined neither interface.
 */
export function mgmtBlock(hostname: string, src: string): string {
  return `
! ── MANAGEMENT ──────────────────────────────────────────────────────────────────
hostname ${hostname}
!
ip domain-name <CHANGE-ME-domain.example.com>
ip name-server <CHANGE-ME-dns-ip>
service timestamps log datetime msec localtime show-timezone
service timestamps debug datetime msec
service password-encryption
no service pad
no ip http server
ip http secure-server
ip http authentication aaa
no ip source-route
no ip bootp server
login block-for 60 attempts 5 within 30
login delay 2
!
banner motd ^
*******************************************************************************
*  ${hostname} — Authorized access only.  All activity is monitored.        *
*  Disconnect IMMEDIATELY if not an authorized user.                           *
*******************************************************************************
^
!
ip access-list standard MGMT-ACL
 permit <CHANGE-ME-mgmt-subnet> 0.0.0.255
 deny   any log
!
! Credentials — replace placeholders before deploying
username admin privilege 15 algorithm-type sha256 secret <CHANGE-ME-admin-password>
enable  algorithm-type sha256 secret <CHANGE-ME-enable-secret>
!
aaa new-model
!
tacacs server TACACS-PRIMARY
 address ipv4 <CHANGE-ME-tacacs-primary-ip>
 key <CHANGE-ME-tacacs-key>
 timeout 3
 single-connection
!
tacacs server TACACS-SECONDARY
 address ipv4 <CHANGE-ME-tacacs-secondary-ip>
 key <CHANGE-ME-tacacs-key>
 timeout 3
!
aaa group server tacacs+ TACACS-GROUP
 server name TACACS-PRIMARY
 server name TACACS-SECONDARY
 ip tacacs source-interface ${src}
!
aaa authentication login default group TACACS-GROUP local
aaa authentication enable default group TACACS-GROUP enable
aaa authorization console
aaa authorization exec     default group TACACS-GROUP local if-authenticated
aaa authorization commands  1 default group TACACS-GROUP local if-authenticated
aaa authorization commands 15 default group TACACS-GROUP local if-authenticated
aaa accounting exec     default start-stop group TACACS-GROUP
aaa accounting commands  1 default start-stop group TACACS-GROUP
aaa accounting commands 15 default start-stop group TACACS-GROUP
!
! SNMP v3 only — no community strings
no snmp-server system-shutdown
snmp-server view NETDESIGN-VIEW iso included
snmp-server group NETDESIGN-RO v3 priv read  NETDESIGN-VIEW
snmp-server group NETDESIGN-RW v3 priv write NETDESIGN-VIEW
snmp-server user netmon NETDESIGN-RO v3 auth sha <CHANGE-ME-snmp-auth-pass> priv aes 128 <CHANGE-ME-snmp-priv-pass>
snmp-server host <CHANGE-ME-nms-ip> traps version 3 priv netmon
snmp-server enable traps bgp
snmp-server enable traps envmon
snmp-server enable traps interface
snmp-server location <CHANGE-ME-site-location>
snmp-server contact <CHANGE-ME-noc-email>
!
ntp authenticate
ntp authentication-key 1 md5 <CHANGE-ME-ntp-key>
ntp trusted-key 1
ntp source ${src}
ntp server <CHANGE-ME-ntp-primary> prefer key 1
ntp server <CHANGE-ME-ntp-secondary> key 1
clock timezone UTC 0 0
!
logging host <CHANGE-ME-syslog-ip>
logging trap informational
logging source-interface ${src}
!
ip ssh version 2
ip ssh time-out 60
ip ssh authentication-retries 3
ip ssh source-interface ${src}
!
line vty 0 15
 access-class MGMT-ACL in
 exec-timeout 10 0
 transport input ssh
 logging synchronous
!`
}

// ── NX-OS Spine ───────────────────────────────────────────────────────────────

function nxosSpineConfig(dev: BOMDevice, idx: number, isGpu: boolean, allDevices: BOMDevice[] = [], protoFeatures: string[] = [], storage = false): string {
  idx = roleIndex(dev, allDevices, idx)
  const spineAsn = 65000
  const routerId = roleIp('10.255.1.1', RoleSlot.SpineLoopback, idx)
  // Real eBGP leaf peers derived from the fabric (leaf lo0 = 10.255.2.(i+1),
  // leaf ASN = 65001+i — matches nxosLeafConfig). eBGP EVPN: per-leaf remote-as,
  // NO route-reflector-client (RR is iBGP-only).
  const leafPeerLines = allDevices
    .filter(d => d.subLayer === 'leaf')
    .map((d, i) => `  neighbor ${roleIp('10.255.2.1', RoleSlot.LeafLoopback, i)}\n    inherit peer LEAF-PEER\n    remote-as ${65000 + Math.floor(i / 2) + 1}\n    description ${d.hostname || `LEAF-${i + 1}`}`)
    .join('\n')
  const spineBgpNeighbors = leafPeerLines || '  ! No leaves in fabric — add: neighbor <leaf-lo0>\\n    inherit peer LEAF-PEER\\n    remote-as <leaf-asn>'
  const isisNet  = `49.0001.0102.5500.${String(idx + 1).padStart(4, '0')}.00`
  const ipv6Underlay = protoFeatures.includes('IPv6 Dual-Stack')
  const routerIdV6 = `fd00:255:1::${idx + 1}`
  const fabricLinks = renderNxosFabricLinks('spine', dev, allDevices, ipv6Underlay)
  // Z3: the firewall handoff moved OFF the spine. An eBGP spine is not a VTEP
  // and holds no tenant VRF, so it could never route firewall traffic into
  // TENANT-A — the handoff now lives on the border leaves.
  const fwHandoffBlock = ''

  // GPU fabric: ECN + DCQCN + PFC lossless queuing.
  // Non-GPU: standard 4-class DSCP queuing.
  const qosBlock = isGpu ? nxosGpuQoS(dev, storage, allDevices) : nxosStdQoS()

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : DC Spine (Route-Reflector + IS-IS ABR)
! Model  : ${dev.model}
! Vendor : ${dev.vendor}
! Generated by NetDesign AI — $(date -u +%Y-%m-%dT%H:%MZ)
! IMPORTANT: Replace all <CHANGE-ME-*> tokens before deploying.
! ═══════════════════════════════════════════════════════════════

version 10.3(x) Bios:version
!
hostname ${dev.hostname}
!
! ── FEATURES ────────────────────────────────────────────────────────────────────
feature isis
feature bgp
feature pim
feature nxapi
feature interface-vlan
feature vn-segment-vlan-based
feature nv overlay
!
! Enables the EVPN control plane (§10) — without it the l2vpn evpn AF,
! the evpn MAC-VRF block and host-reachability protocol bgp are inert (Z1).
nv overlay evpn
feature lldp
feature lacp
feature bfd
!
! Multihop BFD parameters for the loopback-sourced eBGP sessions (Z5b/M-4).
bfd multihop interval 250 min_rx 250 multiplier 3
feature telemetry
!
! ── MANAGEMENT ──────────────────────────────────────────────────────────────────
ip domain-name <CHANGE-ME-domain.example.com>
ip name-server <CHANGE-ME-dns-ip>
!
banner motd ^
*******************************************************************************
*  ${dev.hostname} — Authorized access only. All sessions are monitored.    *
*  Disconnect immediately if not an authorized user.                           *
*******************************************************************************
^
!
username admin password <CHANGE-ME-admin-password> role network-admin
!
feature tacacs+
tacacs-server host <CHANGE-ME-tacacs-primary-ip> key <CHANGE-ME-tacacs-key>
tacacs-server host <CHANGE-ME-tacacs-secondary-ip> key <CHANGE-ME-tacacs-key>
aaa group server tacacs+ TACACS-GROUP
  server <CHANGE-ME-tacacs-primary-ip>
  server <CHANGE-ME-tacacs-secondary-ip>
aaa authentication login default group TACACS-GROUP local
aaa authorization exec default group TACACS-GROUP local
aaa accounting default group TACACS-GROUP
!
snmp-server user netmon network-operator auth sha <CHANGE-ME-snmp-auth-pass> priv <CHANGE-ME-snmp-priv-pass>
!
ntp server <CHANGE-ME-ntp-primary> prefer
ntp server <CHANGE-ME-ntp-secondary>
ntp source-interface mgmt0
!
logging server <CHANGE-ME-syslog-ip> 6 use-vrf management
logging source-interface mgmt0
!
${sshHardeningBlock('nxos')}
! ── MANAGEMENT VRF ───────────────────────────────────────────────────────────
vrf context management
  ip route 0.0.0.0/0 <CHANGE-ME-oob-gateway>
!
interface mgmt0
  vrf member management
  ip address <CHANGE-ME-mgmt-ip>/24
  no shutdown
!
! ── LOOPBACK INTERFACES ───────────────────────────────────────────────────────
interface loopback0
  description ROUTER-ID / BGP / IS-IS SOURCE
  ip address ${routerId}/32
  ip router isis 1${nxosIpv6LoopbackLines(routerIdV6, ipv6Underlay)}
  no shutdown
!
! ── UNDERLAY: IS-IS (single protocol — not combined with OSPF) ───────────────
! IS-IS is selected for DC spine-leaf: faster convergence, no DR election,
! lower overhead than OSPF in large-scale flat networks.
router isis 1
  net ${isisNet}
  is-type level-2-only
  address-family ipv4 unicast
    maximum-paths 64
    redistribute direct route-map CONNECTED-TO-ISIS
${nxosIsisIpv6AddressFamily(ipv6Underlay, true)}  log-adjacency-changes
  metric-style transition
!
! ── BGP / EVPN OVERLAY ───────────────────────────────────────────────────────
router bgp ${spineAsn}
  router-id ${routerId}
  bestpath as-path multipath-relax
  log-neighbor-changes
  address-family ipv4 unicast
    maximum-paths 64
    redistribute direct route-map CONNECTED-TO-BGP
  address-family l2vpn evpn
    retain route-target all
  !
  ! eBGP EVPN spine — peer template holds the common config; each leaf
  ! neighbor sets its own remote-as (unique leaf ASN). No route-reflector-
  ! client (that is iBGP-only; this is an eBGP Clos fabric per RFC 7938).
  ! ebgp-multihop: loopback-to-loopback eBGP is 2 hops (Y1).
  ! NH-UNCHANGED: the spine must NOT rewrite the EVPN next-hop to itself —
  ! it is not a VTEP; leaves must tunnel directly to the remote VTEP (Y1).
  template peer LEAF-PEER
    update-source loopback0
    ebgp-multihop 2
    timers 3 9
    ! Z5b/M-4: a plain bfd statement only arms SINGLE-hop BFD. These sessions
    ! run over the loopback (ebgp-multihop 2), so without the multihop keyword
    ! — and the matching global bfd multihop interval — the session has no BFD
    ! at all and falls back to the 9s hold timer.
    bfd multihop
    address-family ipv4 unicast
      soft-reconfiguration inbound always
    address-family l2vpn evpn
      send-community both
      route-map NH-UNCHANGED out
  !
  ! ── Leaf eBGP peers (auto-generated from the fabric) ──────────────────────
${spineBgpNeighbors}
!
! ── SPINE FABRIC INTERFACES (topology-driven from BOM port-math) ────────────
${fabricLinks}
${fwHandoffBlock}
!
${qosBlock}
!
! ── TELEMETRY (gRPC to collector) ────────────────────────────────────────────
telemetry
  destination-group 1
    ip address <CHANGE-ME-telemetry-collector-ip> port 57500 protocol gRPC encoding GPB
  sensor-group 1
    data-source NX-API
    path sys/intf depth unbounded
  sensor-group 2
    data-source NX-API
    path sys/bgp depth unbounded
  sensor-group 3
    data-source NX-API
    path sys/isis depth unbounded
  subscription 1
    dst-grp 1
    snsr-grp 1 sample-interval 10000
    snsr-grp 2 sample-interval 30000
    snsr-grp 3 sample-interval 30000
!
! ── ROUTE MAPS ───────────────────────────────────────────────────────────────
route-map CONNECTED-TO-ISIS permit 10
  match tag 100
route-map CONNECTED-TO-BGP  permit 10
  match ip address prefix-list LOOPBACKS
route-map NH-UNCHANGED permit 10
  set ip next-hop unchanged
ip prefix-list LOOPBACKS seq 5 permit 10.255.0.0/16 ge 32
ip prefix-list LOOPBACKS seq 10 permit 10.254.0.0/16 ge 32
`
}

// ── HA-pair helper (vPC / MLAG / HSRP / VRRP / STP root pairing) ───────────────
// Devices within a layer are deployed as HA pairs: idx 0&1 share pair 1, idx
// 2&3 share pair 2, etc. (matches generateHostnames() in bom.ts, which assigns
// rack letters per pair and alternates the trailing 01/02 unit number within a
// pair). isPrimary (even idx) is the active/root member of the pair.
/**
 * Index of a device WITHIN ITS OWN TIER (Z5/M-7). Everything role-scoped — the
 * vPC/MLAG pair id, the loopback, the ASN — used the GLOBAL device index, so
 * an ODD number of preceding devices (three spines, say) split an HA pair
 * across two pairIds: mismatched vPC domain, anycast VTEP, peer-link and ASN.
 * Fabric-fatal and completely silent. Falls back to the caller's index when
 * `allDevices` is empty (single-device calls).
 */
export function roleIndex(dev: BOMDevice, allDevices: BOMDevice[], fallback: number): number {
  if (!allDevices.length) return fallback
  const i = siteScope(dev, allDevices).filter(d => d.subLayer === dev.subLayer).findIndex(d => d.id === dev.id)
  return i >= 0 ? i : fallback
}

export function haPairInfo(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): { pairId: number; isPrimary: boolean; peerHostname: string; domainId: string } {
  const tierIdx = roleIndex(dev, allDevices, idx)
  const pairId = Math.floor(tierIdx / 2) + 1
  const isPrimary = tierIdx % 2 === 0
  const peerHostname = dev.hostname.replace(/0([12])$/, (_m, n) => (n === '1' ? '02' : '01'))
  const domainId = dev.hostname.replace(/0[12]$/, '')
  return { pairId, isPrimary, peerHostname, domainId }
}

/**
 * Leaf ASN on vendors that multihome with EVPN Ethernet segments (no
 * peer-link): one per leaf. Pairs that share a VTEP (vPC, MLAG, VLT) share one
 * ASN instead and sync state over their peer-link.
 */
const evpnMhLeafAsn = (idx: number) => 65001 + idx

/**
 * What a leaf pair shares when it multihomes servers (AP5): the pair's
 * anycast VTEP address (the VLT / MLAG peers present ONE tunnel endpoint, so
 * a multihomed server's MACs sit behind one next-hop), the /31 for the
 * backup iBGP session across the peer-link, a common LACP system MAC, and an
 * ESI for vendors that multihome with EVPN instead of a peer-link. Derived
 * from the tier-scoped pair id, so both members compute the same values.
 */
export interface LeafPairPlan {
  pairId: number
  isPrimary: boolean
  peerHostname: string
  /** Shared VTEP source address of the pair. */
  vtepVip: string
  /** This member's / the peer's end of the backup /31 across the peer-link. */
  localIp: string
  peerIp: string
  /** Common LACP system MAC presented to multihomed servers (locally administered). */
  lacpMac: string
  /** EVPN type-0 ESI in dotted 10-byte form (00XX.XXXX.XXXX.XXXX.XXXX). */
  esi: string
}

export function leafPairPlan(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): LeafPairPlan {
  const { pairId, isPrimary, peerHostname } = haPairInfo(dev, idx, allDevices)
  const hex4 = (n: number) => n.toString(16).padStart(4, '0')
  const mac2 = (n: number) => (n & 0xff).toString(16).padStart(2, '0')
  return {
    pairId, isPrimary, peerHostname,
    vtepVip: roleIp('10.254.1.1', RoleSlot.VpcVip, pairId - 1),
    localIp: ipAdd('10.253.1.0', (pairId - 1) * 2 + (isPrimary ? 0 : 1)),
    peerIp:  ipAdd('10.253.1.0', (pairId - 1) * 2 + (isPrimary ? 1 : 0)),
    lacpMac: `02:00:00:00:${mac2(pairId >> 8)}:${mac2(pairId)}`,
    esi: `0002.0000.0000.0001.${hex4(pairId)}`,
  }
}

// ── CLOS fabric link plan (Enterprise upgrade A5) ──────────────────────────────
// Derives real spine↔leaf P2P links from buildDeviceList() port-math
// (dev.uplinks / dev.ports) instead of a single static "replicate per cabling
// matrix" comment. Each leaf's uplink ports are distributed round-robin across
// the spines; spine configs derive the matching reverse links so both ends of
// every link agree on the /31 subnet without manual cabling notes.
interface FabricLink {
  /** 0-based index among this device's fabric-facing ports */
  ifIndex: number
  peerHostname: string
  /** human-readable peer description, e.g. "spine 1" or "leaf 3" */
  peerLabel: string
  /** 0-based parallel-link number between this device and its peer */
  linkNum: number
  /** local-side P2P /31 address, e.g. "10.99.3.17/31" */
  localIp: string
  /** local-side P2P IPv6 /127 address (Enterprise upgrade A6), e.g. "fd00:99:3::11/127" */
  localIpv6: string
  /** the FAR end of the same /31, no mask — the underlay BGP peer (AM6) */
  peerIp: string
  /** the peer's index within its own tier (leaf index on a spine, spine index on a leaf) */
  peerIdx: number
}

function closFabricLinks(role: 'spine' | 'leaf', dev: BOMDevice, allDevices: BOMDevice[]): FabricLink[] {
  allDevices = siteScope(dev, allDevices)
  const spines = allDevices.filter(d => d.subLayer === 'spine')
  const leaves = allDevices.filter(d => d.subLayer === 'leaf')
  const spineCount = spines.length || 2
  const leafCount = leaves.length || 1
  const leafUplinks = leaves[0]?.uplinks || dev.uplinks || 2

  const links: FabricLink[] = []

  // Y2: leaf uplink i lands on spine (leafIdx + i) % spineCount — STAGGERED
  // round-robin. The old `i % spineCount` start-at-spine-1 scheme meant every
  // leaf wired the same first `uplinks` spines: with uplinks < spineCount the
  // remaining spines were completely dark (yet still BGP-peered), and the
  // first spines absorbed more links than they have ports.
  // Z7: a FLAT /31 index inside 10.99.0.0/16 (32 768 links). The old
  // `10.99.<leafNum>.<(spineNum-1)*16 + linkNum*2>` scheme silently emitted
  // invalid addresses past 254 leaves or 16 spines. Both ends derive the same
  // index from (leafIdx, spineIdx, linkNum), so the /31 still matches.
  const maxParallel = Math.max(1, Math.ceil(leafUplinks / spineCount))
  const perLeaf = spineCount * maxParallel
  const p2pIndex = (leafIdx: number, spineIdx: number, linkNum: number) =>
    leafIdx * perLeaf + spineIdx * maxParallel + linkNum

  if (role === 'leaf') {
    const leafIdx = Math.max(0, leaves.findIndex(d => d.id === dev.id))
    const leafNum = leafIdx + 1
    for (let i = 0; i < leafUplinks; i++) {
      const spineIdx = (leafIdx + i) % spineCount
      const linkNum = Math.floor(i / spineCount)
      const spineNum = spineIdx + 1
      const octet = (spineNum - 1) * 16 + linkNum * 2
      links.push({
        ifIndex: i,
        peerHostname: spines[spineIdx]?.hostname || `SPINE-${spineNum}`,
        peerLabel: `spine ${spineNum}`,
        linkNum,
        localIp: `${ipAdd('10.99.1.0', p2pIndex(leafIdx, spineIdx, linkNum) * 2 + 1)}/31`,
        localIpv6: `fd00:99:${leafNum}::${octet + 1}/127`,
        peerIp: ipAdd('10.99.1.0', p2pIndex(leafIdx, spineIdx, linkNum) * 2),
        peerIdx: spineIdx,
      })
    }
  } else {
    const spineIdx = Math.max(0, spines.findIndex(d => d.id === dev.id))
    const spineNum = spineIdx + 1
    let ifIndex = 0
    for (let leafNum = 1; leafNum <= leafCount; leafNum++) {
      const leafIdx = leafNum - 1
      for (let i = 0; i < leafUplinks; i++) {
        if ((leafIdx + i) % spineCount !== spineIdx) continue
        const linkNum = Math.floor(i / spineCount)
        const octet = (spineNum - 1) * 16 + linkNum * 2
        links.push({
          ifIndex: ifIndex++,
          peerHostname: leaves[leafNum - 1]?.hostname || `LEAF-${leafNum}`,
          peerLabel: `leaf ${leafNum}`,
          linkNum,
          localIp: `${ipAdd('10.99.1.0', p2pIndex(leafIdx, spineIdx, linkNum) * 2)}/31`,
          localIpv6: `fd00:99:${leafNum}::${octet}/127`,
          peerIp: ipAdd('10.99.1.0', p2pIndex(leafIdx, spineIdx, linkNum) * 2 + 1),
          peerIdx: leafIdx,
        })
      }
    }
    // A spine cannot terminate more links than it has ports; anything beyond
    // is a design error already flagged by validateBOM's fan-out warning.
    if (dev.ports && links.length > dev.ports) links.length = dev.ports
  }
  return links
}

/** Gbps value of a speed label ('400G'→400, '1T'→1000, '10G'→10). */
function speedToGbps(speed: string | undefined): number {
  const m = /([\d.]+)\s*(t|g|m)?/i.exec((speed || '').trim())
  if (!m) return 0
  const n = parseFloat(m[1])
  if (!isFinite(n) || n <= 0) return 0
  const u = (m[2] || 'g').toLowerCase()
  return u === 't' ? n * 1000 : u === 'm' ? n / 1000 : n
}

/**
 * Fabric rate mismatch (Z2). Most spine SKUs in the catalog are 400G while
 * leaf uplinks are 100G, so the spine's QSFP-DD cage has to be told to run the
 * 100G optic the BOM bills — left on its native rate the port simply never
 * links. Returns the rate to pin on the LOCAL side, or null when both ends of
 * the fabric link already run at the same speed.
 */
function fabricRateMismatch(
  role: 'spine' | 'leaf',
  dev: BOMDevice,
  allDevices: BOMDevice[],
): { localGbps: number; linkGbps: number; linkSpeed: string } | null {
  const peers = allDevices.filter(d => d.subLayer === (role === 'spine' ? 'leaf' : 'spine'))
  if (!peers.length) return null
  // A leaf reaches the fabric on its dedicated uplink block when it has one.
  const localSpeed = role === 'leaf' ? (dev.uplinkSpeed ?? dev.speed) : dev.speed
  const peerSpeed = role === 'spine' ? (peers[0].uplinkSpeed ?? peers[0].speed) : peers[0].speed
  const localGbps = speedToGbps(localSpeed)
  const peerGbps = speedToGbps(peerSpeed)
  if (!localGbps || !peerGbps || localGbps <= peerGbps) return null
  return { localGbps, linkGbps: peerGbps, linkSpeed: peerSpeed }
}

/**
 * Renders CLOS fabric links as NX-OS (IS-IS, `Ethernet1/N`) interface stanzas.
 * `ipv6Enabled` (Enterprise upgrade A6) adds a matching IPv6 /127 address and
 * `ipv6 router isis 1` for dual-stack underlay.
 */
function renderNxosFabricLinks(role: 'spine' | 'leaf', dev: BOMDevice, allDevices: BOMDevice[], ipv6Enabled = false): string {
  const links = closFabricLinks(role, dev, allDevices)
  const dirLabel = role === 'leaf' ? 'UPLINK' : 'DOWNLINK'
  const rate = fabricRateMismatch(role, dev, allDevices)
  // Z2: pin the rate when the two ends are not native-matched (400G cage
  // running the 100G optic the BOM bills). `speed` is in Mbps on NX-OS.
  const rateLine = rate ? `
  speed ${rate.linkGbps * 1000}` : ''
  return links.map(link => `interface ${fabricPort(dev, role, link.ifIndex).name}
  description ${dirLabel}: ${link.peerHostname} (${link.peerLabel}, link ${link.linkNum + 1})
  no switchport${rateLine}
  mtu 9216
  ip address ${link.localIp}
  ip router isis 1${ipv6Enabled ? `
  ipv6 address ${link.localIpv6}
  ipv6 router isis 1` : ''}
  isis network point-to-point
  isis metric 10
  no shutdown`).join('\n!\n')
}

/**
 * Renders CLOS fabric links as Arista EOS (IS-IS, `EthernetN`) interface stanzas.
 * `ipv6Enabled` (Enterprise upgrade A6) adds a matching IPv6 /127 address —
 * `isis enable UNDERLAY` already covers both AFs once IS-IS IPv6 AF is active.
 */
function renderAristaFabricLinks(role: 'spine' | 'leaf', dev: BOMDevice, allDevices: BOMDevice[], ipv6Enabled = false): string {
  const links = closFabricLinks(role, dev, allDevices)
  const dirLabel = role === 'leaf' ? 'UPLINK' : 'DOWNLINK'
  const rate = fabricRateMismatch(role, dev, allDevices)
  const rateLine = rate ? `
  speed forced ${rate.linkGbps}gfull` : ''
  return links.map(link => `interface ${fabricPort(dev, role, link.ifIndex).name}
  description ${dirLabel}: ${link.peerHostname} (${link.peerLabel}, link ${link.linkNum + 1})
  no switchport${rateLine}
  mtu 9214
  ip address ${link.localIp}${ipv6Enabled ? `
  ipv6 address ${link.localIpv6}` : ''}
  isis enable UNDERLAY
  isis network point-to-point
  isis metric 10
  no shutdown`).join('\n!\n')
}

/**
 * Border leaves (Z3) — the leaves that own the north-south handoff. The
 * firewall used to attach to the SPINES, which cannot work in any design: an
 * eBGP spine is not a VTEP and carries no tenant VRF, so it has nothing to
 * route the firewall's traffic INTO. Attaching to the last leaf pair (already
 * a vPC/MLAG pair, so the handoff is redundant) puts the firewall next to the
 * TENANT-A VRF and the type-5 default it needs to originate.
 */
export function borderLeaves(allDevices: BOMDevice[]): BOMDevice[] {
  const sites = siteGroups(allDevices)
  if (sites.length > 1) return sites.flatMap(borderLeaves)
  const leaves = allDevices.filter(d => d.subLayer === 'leaf')
  if (leaves.length <= 2) return leaves
  // Last MLAG pair. Leaves are emitted in pair order (idx 0&1, 2&3, …), so an
  // even leaf count makes the final two a complete pair.
  return leaves.slice(-2)
}

/** True when this leaf owns the firewall handoff. */
export function isBorderLeaf(dev: BOMDevice, allDevices: BOMDevice[]): boolean {
  return borderLeaves(allDevices).some(d => d.id === dev.id)
}

/**
 * Firewall↔fabric handoff plan (Y7/A-M3, re-homed in Z3): the BOM cables every
 * firewall to the border leaves (DC) or every distribution switch (campus),
 * and both ends must configure those ports — they used to land on unconfigured
 * interfaces. Each handoff is a routed /31: fabric side .0
 * (10.98.<myIdx+1>.<fwIdx*2>), FW side .1. Border-leaf ports sit just above
 * the host block; distribution ports after the core uplink. Ports beyond the
 * SKU are dropped rather than overflowed (validateBOM errors on that).
 */
/**
 * Firewalls are deployed as active/passive HA clusters of two consecutive BOM
 * firewalls (AN10). Every vendor in the catalogue does it the same way: the
 * pair shares ONE data-plane address per segment that floats to whichever unit
 * is active — Juniper SRX reth interfaces, PAN-OS HA config sync, FortiGate
 * FGCP virtual MACs, FTD failover with a standby address. A lone firewall is a
 * cluster of one.
 */
export interface FirewallCluster { index: number; members: BOMDevice[] }

export function firewallClusters(allDevices: BOMDevice[]): FirewallCluster[] {
  return clustersIn(allDevices, 'firewall', 0)
}

function clustersIn(allDevices: BOMDevice[], sub: string, base: number): FirewallCluster[] {
  const fws = allDevices.filter(d => d.subLayer === sub)
  const out: FirewallCluster[] = []
  for (let i = 0; i < fws.length; i += 2) out.push({ index: base + out.length, members: fws.slice(i, i + 2) })
  return out
}

/** The cluster a firewall belongs to, and its position in it (0 = preferred active). */
export function clusterOf(fw: BOMDevice, allDevices: BOMDevice[]): { cluster: FirewallCluster; member: number } | undefined {
  allDevices = siteScope(fw, allDevices)
  // Perimeter clusters number on from the internal ones: both sit on the
  // transit VLAN, where a shared HA group id would mean a shared virtual MAC.
  const own = firewallClusters(allDevices)
  for (const c of fw.subLayer === 'perimeter-fw' ? clustersIn(allDevices, 'perimeter-fw', own.length) : own) {
    const m = c.members.findIndex(d => d.id === fw.id)
    if (m >= 0) return { cluster: c, member: m }
  }
  return undefined
}

/** First transit VLAN for firewall handoff segments (each switch × cluster gets its own). */
export const FW_TRANSIT_VLAN_BASE = 3900

/**
 * One firewall-facing port on a border leaf / distribution switch. Both units
 * of a cluster plug into the SAME switch-side transit VLAN as access ports, and
 * the switch routes for the segment on an SVI: the floating firewall address
 * moves between the units, so it cannot sit on two routed /31 ports — and
 * Juniper requires each node's reth members to land on a SEPARATE switch LAG,
 * never one bundle across both nodes, which plain access ports satisfy.
 */
export interface FwHandoffLink {
  port: number
  /** The switch interface name the renderer configures for `port` (AP1). */
  name: string
  fw: BOMDevice
  cluster: number
  vlan: number
  /** Switch SVI address (.1 of the /29). */
  ip: string
  /** Firewall floating / active address (.2). */
  fwIp: string
  /** Firewall standby address (.3) — used by FTD failover interface monitoring. */
  fwStandbyIp: string
  /** Network address of the /29. */
  net: string
}

/** A switch's firewall segment for one cluster: one SVI, one port per unit. */
export interface FwHandoffSegment {
  cluster: number; vlan: number; ip: string; fwIp: string; fwStandbyIp: string; net: string
  ports: number[]; fws: BOMDevice[]
}

export const FW_HANDOFF_PREFIX = 29
export const FW_HANDOFF_MASK = '255.255.255.248'
export const FW_HANDOFF_WILDCARD = '0.0.0.7'

export function fwHandoffPlan(
  dev: BOMDevice,
  allDevices: BOMDevice[],
  role: 'border-leaf' | 'distribution' | 'core',
): FwHandoffLink[] {
  allDevices = siteScope(dev, allDevices)
  const clusters = firewallClusters(allDevices)
  if (!clusters.length) return []
  // AQ14: in a three-tier campus the perimeter lands on the core, once, not on
  // every distribution pair.
  if (role === 'distribution' && campusCores(allDevices).length) return []
  if (role === 'border-leaf' && !isBorderLeaf(dev, allDevices)) return []
  const peers = role === 'border-leaf'
    ? borderLeaves(allDevices)
    : allDevices.filter(d => d.subLayer === role)
  const myIdx = Math.max(0, peers.findIndex(d => d.id === dev.id))
  const fwCount = clusters.reduce((n, c) => n + c.members.length, 0)
  // Both roles take the TOP of the host/access block, leaving the uplink block
  // free for the fabric/core links and the peer-link (Z3/Z4).
  const firstFree = role === 'border-leaf'
    ? leafHostPortMax(dev, allDevices) + 1
    : Math.max(1, (role === 'core' ? coreAccessMax(dev) : dev.ports || 48) - fwCount + 1)
  const out: FwHandoffLink[] = []
  let port = firstFree
  for (const c of clusters) {
    const net = fwHandoffIp(myIdx, c.index, clusters.length)
    for (const fw of c.members) {
      out.push({
        port, name: handoffPortName(dev, port), fw, cluster: c.index,
        vlan: FW_TRANSIT_VLAN_BASE + myIdx * clusters.length + c.index,
        ip: ipAdd(net, 1), fwIp: ipAdd(net, 2), fwStandbyIp: ipAdd(net, 3), net,
      })
      port++
    }
  }
  return out.filter(x => x.port <= (dev.ports || 48))
}

/**
 * Interface name of firewall-facing port `n` on a border leaf or distribution
 * switch — the one place this is decided, used by every renderer and by the
 * cable exports (AP1).
 */
export function handoffPortName(dev: BOMDevice, n: number): string {
  switch (dev.vendor) {
    case 'Arista': return aristaIf(dev, n)
    case 'Juniper': return `${dev.subLayer === 'core' ? 'et' : 'xe'}-0/0/${n - 1}`
    case 'Nokia': return `ethernet-1/${n}`
    case 'NVIDIA': return `swp${n}`
    case 'Dell EMC': return `ethernet1/1/${n}`
    case 'HPE Aruba': return `1/1/${n}`
    case 'Extreme Networks': return String(n)
    case 'Fortinet': return `port${n}`
    default: return dev.subLayer === 'distribution' || dev.subLayer === 'core' ? hostIf(dev, n) : `Ethernet1/${n}`
  }
}

/** Group a switch's firewall ports into one segment per cluster. */
export function fwHandoffSegments(links: FwHandoffLink[]): FwHandoffSegment[] {
  const by = new Map<number, FwHandoffSegment>()
  for (const x of links) {
    const s = by.get(x.cluster) ?? { cluster: x.cluster, vlan: x.vlan, ip: x.ip, fwIp: x.fwIp, fwStandbyIp: x.fwStandbyIp, net: x.net, ports: [], fws: [] }
    s.ports.push(x.port); s.fws.push(x.fw)
    by.set(x.cluster, s)
  }
  return [...by.values()]
}

/** One interface as a diagram should show it — taken from the config allocators. */
export interface FabricInterfaceView { name: string; ip: string; peer?: string; kind: 'loopback' | 'fabric' | 'handoff' }

/**
 * The addressed interfaces of a spine, leaf or firewall, computed by the SAME
 * allocators the config generators use (AO1). The LLD diagram drew hardcoded
 * addresses — 177 of its 181 interface IPs appeared in no generated config —
 * so the document engineers cable and address from described a different
 * network. Interface names are exact for Cisco NX-OS and Arista EOS (the
 * renderers' own port arithmetic); other vendors get the port number.
 */
export function fabricInterfaceView(dev: BOMDevice, allDevices: BOMDevice[], useCase: UseCase | '' = ''): FabricInterfaceView[] {
  return readdressAll(interfaceView(dev, siteScope(dev, allDevices), useCase), dev.site)
}

function interfaceView(dev: BOMDevice, allDevices: BOMDevice[], useCase: UseCase | ''): FabricInterfaceView[] {
  const out: FabricInterfaceView[] = []
  const tierIdx = roleIndex(dev, allDevices, 0)
  // Cumulus fabric links are BGP unnumbered (Y6) — no /31 exists to show.
  const unnumbered = dev.vendor === 'NVIDIA'
  if (dev.subLayer === 'spine' || dev.subLayer === 'leaf') {
    const isSpine = dev.subLayer === 'spine'
    out.push({
      name: 'Loopback0', kind: 'loopback',
      ip: `${isSpine ? roleIp('10.255.1.1', RoleSlot.SpineLoopback, tierIdx) : roleIp('10.255.2.1', RoleSlot.LeafLoopback, tierIdx)}/32`,
    })
    for (const l of closFabricLinks(isSpine ? 'spine' : 'leaf', dev, allDevices)) {
      out.push({ name: fabricPort(dev, isSpine ? 'spine' : 'leaf', l.ifIndex).name, ip: unnumbered ? 'unnumbered' : l.localIp, peer: l.peerHostname, kind: 'fabric' })
    }
    if (!isSpine) {
      for (const g of fwHandoffSegments(fwHandoffPlan(dev, allDevices, 'border-leaf'))) {
        out.push({ name: `SVI VLAN ${g.vlan}`, ip: `${g.ip}/${FW_HANDOFF_PREFIX}`, kind: 'handoff' })
        g.ports.forEach((p, i) => out.push({ name: handoffPortName(dev, p), ip: `access VLAN ${g.vlan}`, peer: g.fws[i].hostname, kind: 'handoff' }))
      }
      out.push(...dciView(dev, allDevices))
    }
  } else if (dev.subLayer === 'core') {
    out.push({ name: 'Loopback0', ip: `${campusCoreLoopback(tierIdx)}/32`, kind: 'loopback' })
    for (const l of campusCoreLinks(dev, allDevices)) out.push({ name: l.name, ip: `${l.localIp}/31`, peer: l.peer.hostname, kind: 'fabric' })
    const peer = coreInterconnect(dev, allDevices)
    if (peer) out.push({ name: `SVI VLAN ${CORE_ICL.vlan}`, ip: `${peer.localIp}/31`, peer: peer.peer.hostname, kind: 'fabric' })
    for (const g of fwHandoffSegments(fwHandoffPlan(dev, allDevices, 'core'))) {
      out.push({ name: `SVI VLAN ${g.vlan}`, ip: `${g.ip}/${FW_HANDOFF_PREFIX}`, kind: 'handoff' })
      g.ports.forEach((p, i) => out.push({ name: handoffPortName(dev, p), ip: `access VLAN ${g.vlan}`, peer: g.fws[i].hostname, kind: 'handoff' }))
    }
  } else if (dev.subLayer === 'distribution' || dev.subLayer === 'access') {
    // AO3: campus switches, from the campus allocators (AN7/AN8).
    if (dev.subLayer === 'distribution') {
      out.push({ name: 'Loopback0', ip: `${roleIp('10.255.3.1', RoleSlot.CampusLoopback, tierIdx)}/32`, kind: 'loopback' })
      for (const l of campusCoreLinks(dev, allDevices)) out.push({ name: l.name, ip: `${l.localIp}/31`, peer: l.peer.hostname, kind: 'fabric' })
      const wl = wlcLinks(allDevices).find(x => x.dist.id === dev.id)
      if (wl) out.push({ name: `Vlan${WLAN_VLANS.wlc.id} (WLC)`, ip: `${ipAdd(WLAN_VLANS.wlc.net, tierIdx + 1)}/24`, peer: wl.wlc.hostname, kind: 'fabric' })
    }
    out.push({ name: `Vlan${CAMPUS_VLANS.mgmt.id} (mgmt)`, ip: `${campusMgmtIp(dev, allDevices, tierIdx)}/24`, kind: 'loopback' })
    if (dev.subLayer === 'distribution') {
      for (const g of fwHandoffSegments(fwHandoffPlan(dev, allDevices, 'distribution'))) {
        out.push({ name: `SVI VLAN ${g.vlan}`, ip: `${g.ip}/${FW_HANDOFF_PREFIX}`, kind: 'handoff' })
        g.ports.forEach((p, i) => out.push({ name: handoffPortName(dev, p), ip: `access VLAN ${g.vlan}`, peer: g.fws[i].hostname, kind: 'handoff' }))
      }
    }
  } else if (dev.subLayer === 'wlc') {
    const m = campusWlcs(allDevices).findIndex(d => d.id === dev.id)
    const link = wlcLinks(allDevices).find(l => l.wlc.id === dev.id)
    out.push({ name: `Vlan${WLAN_VLANS.wlc.id} (WMI, shared)`, ip: `${WLAN_VLANS.wlc.ip}/24`, kind: 'loopback' })
    if (m >= 0 && campusWlcs(allDevices).length > 1) out.push({ name: `RMI chassis ${m + 1}`, ip: `${WLAN_VLANS.wlc.rmi[m]}/24`, kind: 'loopback' })
    link?.pairs.forEach(x => out.push({ name: x.wlcIf, ip: 'Port-channel1', peer: link.dist.hostname, kind: 'fabric' }))
  } else if (dev.subLayer === 'wan-edge') {
    // AO4: WAN edges, from the same allocators as their configs.
    if (isSdWanEdge(dev)) {
      const a = sdwanAddressing(dev, allDevices, tierIdx)
      const v = isViptelaOs(dev)
      out.push({ name: 'system-ip', ip: `${a.sysIp}/32`, kind: 'loopback' })
      out.push({ name: v ? 'ge0/0' : 'GigabitEthernet0/0/0', ip: `${a.wanIp}/30`, kind: 'fabric' })
      if (!isDciRouter(dev, allDevices)) {
        out.push({ name: v ? 'ge0/2' : 'GigabitEthernet0/0/2', ip: `${a.lanIp}/24`, kind: 'handoff' })
        out.push({ name: v ? 'ge0/3' : 'GigabitEthernet0/0/3', ip: `${a.guestIp}/24`, kind: 'handoff' })
      }
    } else {
      out.push({ name: dev.vendor === 'Juniper' ? 'lo0.0' : 'Loopback0', ip: `${wanLoopbackIp(dev, allDevices, tierIdx)}/32`, kind: 'loopback' })
    }
    out.push(...dciView(dev, allDevices), ...siteView(dev, allDevices))
  } else if (dev.subLayer === 'site-switch') {
    out.push(...siteView(dev, allDevices))
  } else if (dev.subLayer.startsWith('oran-')) {
    // AO4: O-RAN elements, from the allocators their configs use (AQ20).
    const uplinks = () => midhaulUplinks(dev, allDevices).map(u => ({ name: u.port, ip: `${u.ip}/31`, peer: u.router.hostname, kind: 'fabric' as const }))
    if (dev.subLayer === 'oran-cu') {
      out.push({ name: 'F1-C', ip: `${oranIp.cuF1c(tierIdx)}/32`, kind: 'loopback' })
      out.push({ name: 'F1-U', ip: `${oranIp.cuF1u(tierIdx)}/32`, kind: 'fabric' }, ...uplinks())
    } else if (dev.subLayer === 'oran-du') {
      const cu = oranHomeCu(tierIdx, allDevices)
      out.push({ name: 'F1-C', ip: `${oranIp.duF1c(tierIdx)}/32`, peer: cu.hostname, kind: 'fabric' })
      out.push({ name: 'F1-U', ip: `${oranIp.duF1u(tierIdx)}/32`, peer: cu.hostname, kind: 'fabric' })
      out.push({ name: `eCPRI (VLAN ${ORAN_FRONTHAUL_VLAN})`, ip: oranIp.duEcpri(tierIdx), kind: 'handoff' }, ...uplinks())
    } else if (dev.subLayer === 'oran-ru') {
      out.push({ name: `eCPRI (VLAN ${ORAN_FRONTHAUL_VLAN})`, ip: oranIp.ruEcpri(tierIdx), peer: oranServingDu(tierIdx, allDevices), kind: 'fabric' })
      out.push({ name: 'M-plane', ip: `${mPlane(Math.floor(tierIdx / RU_PER_PAIR)).ru(tierIdx % RU_PER_PAIR)}/${M_PLANE.prefix}`, kind: 'loopback' })
    } else if (dev.subLayer === 'oran-fronthaul') {
      out.push({ name: `Vlan${ORAN_MGMT_VLAN} (mgmt)`, ip: `${mPlane(Math.floor(tierIdx / 2)).sw(tierIdx % 2)}/${M_PLANE.prefix}`, kind: 'loopback' })
    } else if (dev.subLayer === 'oran-midhaul') {
      out.push({ name: 'Loopback0', ip: `${ipAdd('10.250.1.0', tierIdx + 1)}/32`, kind: 'loopback' })
      for (const p of midhaulPorts(dev, allDevices)) {
        out.push(p.use === 'fronthaul'
          ? { name: `${p.name}.${ORAN_MGMT_VLAN}`, ip: `${p.ip}/${M_PLANE.prefix}`, peer: p.peer.hostname, kind: 'handoff' }
          : { name: p.name, ip: `${p.ip}/31`, peer: p.peer.hostname, kind: 'fabric' })
      }
    } else if (dev.subLayer === 'oran-core') {
      out.push({ name: 'N3', ip: `${oranIp.upfN3(tierIdx)}/32`, kind: 'loopback' }, ...uplinks())
    }
  } else if (dev.subLayer === 'firewall' || dev.subLayer === 'perimeter-fw') {
    out.push(...perimeterView(dev, allDevices, useCase))
    // AN10: the floating inside address of the HA cluster, one per switch.
    firewallHandoffs(dev, allDevices, useCase).forEach((h, i) => {
      out.push({ name: firewallInsideIf(dev, i), ip: `${h.fwIp}/${FW_HANDOFF_PREFIX}`, peer: h.peer.hostname, kind: 'handoff' })
    })
  } else {
    out.push(...perimeterView(dev, allDevices, useCase))
  }
  return out
}

/** A firewall's end of one fabric / distribution handoff /31 (AN8). */
export interface FirewallHandoff {
  peer: BOMDevice
  /** Switch SVI address — the firewall's next hop back into the fabric. */
  peerIp: string
  /** Floating address the active unit holds (identical on both units). */
  fwIp: string
  /** Standby unit's address, for vendors that monitor the standby side (FTD). */
  fwStandbyIp: string
  /** Switch-side transit VLAN this segment rides on. */
  vlan: number
  net: string
  /** This unit's physical port index on the switch (for documentation). */
  peerPort: number
}

/**
 * The firewall interface that carries handoff `i` (one per switch), named as
 * each platform names it. Shared by the generators and the LLD (AN10).
 * Index 0 is the outside interface on every platform, so inside starts at 1.
 */
export function firewallInsideIf(fw: BOMDevice, i: number): string {
  if (/\bsrx/i.test(fw.model)) return `reth${i + 1}.0`
  if (fw.vendor === 'Palo Alto') return `ethernet1/${i + 2}`
  if (fw.vendor === 'Fortinet') return `port${i + 2}`
  return `Ethernet1/${i + 2}`
}

/** Use cases whose firewall hands off to the border leaves rather than distribution. */
const FABRIC_HANDOFF_USE_CASES = new Set<string>(['dc', 'gpu', 'multisite'])

/** The switches a design's firewalls land on: border leaves, else the campus core, else distribution. */
export function handoffPeers(allDevices: BOMDevice[], useCase: UseCase | '' = ''): { role: 'border-leaf' | 'distribution' | 'core'; peers: BOMDevice[] } {
  if (FABRIC_HANDOFF_USE_CASES.has(useCase)) return { role: 'border-leaf', peers: borderLeaves(allDevices) }
  const cores = campusCores(allDevices)
  if (cores.length) return { role: 'core', peers: cores }
  return { role: 'distribution', peers: allDevices.filter(d => d.subLayer === 'distribution') }
}

/**
 * Every handoff a firewall terminates, read from each PEER's own
 * `fwHandoffPlan` so the two ends cannot disagree — including when a peer runs
 * out of ports and drops one (AN8). Before this only the FTD manifest derived
 * its side; PAN-OS, FortiGate and SRX left the inside interface a placeholder,
 * so every /31 the fabric configured pointed at an address nothing held.
 */
export function firewallHandoffs(fw: BOMDevice, allDevices: BOMDevice[], useCase: UseCase | '' = ''): FirewallHandoff[] {
  allDevices = siteScope(fw, allDevices)
  if (fw.subLayer === 'perimeter-fw') {
    // AQ16: its inside is the transit segment to the internal firewall.
    const peer = allDevices.find(d => d.subLayer === 'firewall')
    const t = PERIMETER_VLANS.transit
    return peer ? [{ peer, peerIp: firewallEdge(peer, allDevices).outside!.ip, fwIp: ipAdd('10.96.20.0', 1), fwStandbyIp: ipAdd('10.96.20.0', 2), vlan: t.id, net: '10.96.20.0', peerPort: 0 }] : []
  }
  const { role, peers } = handoffPeers(allDevices, useCase)
  const out: FirewallHandoff[] = []
  for (const peer of peers) {
    const x = fwHandoffPlan(peer, allDevices, role).find(y => y.fw.id === fw.id)
    if (x) out.push({ peer, peerIp: x.ip, fwIp: x.fwIp, fwStandbyIp: x.fwStandbyIp, vlan: x.vlan, net: x.net, peerPort: x.port })
  }
  return out
}

/**
 * Every firewall transit segment in the design, one per switch × cluster, as
 * the IPAM export must declare it (AN10): VLAN, /29, the switch SVI address
 * and the cluster's floating address.
 */
export function firewallTransitPlan(allDevices: BOMDevice[], useCase: UseCase | '' = ''): Array<FwHandoffSegment & { peer: BOMDevice }> {
  const { role, peers } = handoffPeers(allDevices, useCase)
  return peers.flatMap(peer => fwHandoffSegments(fwHandoffPlan(peer, allDevices, role)).map(g => ({ ...readdressAll(g, peer.site), peer })))
}

/**
 * Physical interface of a firewall unit that carries handoff `i` (AN10/AP1).
 * For a non-SRX firewall the physical port IS the inside interface; an SRX
 * chassis cluster carries reth i+1 on one member port per node, named as the
 * cluster names it (node 1 renumbered by the platform's FPC constant).
 */
export function firewallMemberPort(fw: BOMDevice, allDevices: BOMDevice[], i: number): string {
  if (!/\bsrx/i.test(fw.model)) return firewallInsideIf(fw, i)
  const prof = srxProfile(fw.model)
  const node0 = prof ? prof.data(i + 1) : `xe-0/0/${i + 1}`
  const where = clusterOf(fw, allDevices)
  return where && where.cluster.members.length === 2 && where.member === 1 ? srxNode1If(node0, fw.model) : node0
}

/** One cabled port pair whose interfaces the config engine assigns (AP1). */
export interface PortPair {
  a: PortEnd
  b: PortEnd
  kind: 'fabric' | 'firewall' | 'peer-link' | 'campus' | 'core' | 'ap' | 'wlc' | 'host' | 'perimeter' | 'oob' | 'site' | 'dci' | 'oran'
}
/**
 * One end of a cabled pair. `unconfigured` marks an end the config engine
 * does not generate a config for (a GPU server NIC): its name is the cable
 * plan's convention, not something a generated config sets (AP4).
 */
export interface PortEnd { device: string; iface: string; unconfigured?: boolean }

/**
 * A leaf's n-th server-facing port, named as that leaf's config names it
 * (AP4). Host ports are the block below the fabric uplinks — the same block
 * the firewall handoff takes its top ports from — so the naming is shared
 * with `handoffPortName`.
 */
export function leafHostPort(dev: BOMDevice, n: number): string {
  return handoffPortName(dev, n)
}

/**
 * Leaf↔server runs, landed on real leaf host ports (AP4). Server NIC r of
 * server s is run k = s·nics + r, and runs go round-robin across the leaves,
 * so a server's NICs land on consecutive leaves — i.e. both members of a leaf
 * pair — and each leaf fills its host block from port 1. A leaf whose host
 * block is full (a border leaf gives its top ports to the firewalls) is
 * skipped. Stops when either side runs out of ports, matching the BOM count.
 */
export function hostPortPlan(allDevices: BOMDevice[]): PortPair[] {
  const leaves = allDevices.filter(d => d.subLayer === 'leaf')
  const hosts = allDevices.filter(d => d.subLayer === 'gpu-compute')
  if (!leaves.length || !hosts.length) return []
  const cap = leaves.map(l => leafHostPortMax(l, allDevices))
  const used = leaves.map(() => 0)
  const out: PortPair[] = []
  let next = 0
  for (const h of hosts) {
    for (let r = 0; r < Math.max(1, h.ports || 1); r++) {
      let tries = 0
      while (tries < leaves.length && used[next] >= cap[next]) { next = (next + 1) % leaves.length; tries++ }
      if (tries === leaves.length) return out
      used[next]++
      out.push({
        a: { device: leaves[next].hostname, iface: leafHostPort(leaves[next], used[next]) },
        b: { device: h.hostname, iface: `eth${r + 1}`, unconfigured: true },
        kind: 'host',
      })
      next = (next + 1) % leaves.length
    }
  }
  return out
}

/**
 * Every cable whose two interfaces the generated configs actually configure,
 * computed from the same allocators the renderers use: spine↔leaf fabric links
 * (both ends paired by their shared /31) and firewall↔border-leaf /
 * distribution handoffs (switch port from `fwHandoffPlan`, firewall port from
 * `firewallMemberPort`). The NetBox DCIM export lands cables on these, so the
 * cable plant names the interfaces the configs configure (AP1).
 */
export function physicalPortMap(allDevices: BOMDevice[], useCase: UseCase | '' = ''): PortPair[] {
  return siteGroups(allDevices).flatMap(g => fabricPortMap(g, useCase))
}

function fabricPortMap(allDevices: BOMDevice[], useCase: UseCase | ''): PortPair[] {
  const out: PortPair[] = []
  const byHost = new Map(allDevices.map(d => [d.hostname, d]))
  const spineLinks = new Map<string, FabricLink[]>()
  for (const leaf of allDevices.filter(d => d.subLayer === 'leaf')) {
    for (const l of closFabricLinks('leaf', leaf, allDevices)) {
      const spine = byHost.get(l.peerHostname)
      if (!spine) continue
      if (!spineLinks.has(spine.hostname)) spineLinks.set(spine.hostname, closFabricLinks('spine', spine, allDevices))
      const local = l.localIp.split('/')[0]
      const sl = spineLinks.get(spine.hostname)!.find(x => x.peerIp === local)
      if (!sl) continue
      out.push({
        a: { device: spine.hostname, iface: fabricPort(spine, 'spine', sl.ifIndex).name },
        b: { device: leaf.hostname, iface: fabricPort(leaf, 'leaf', l.ifIndex).name },
        kind: 'fabric',
      })
    }
  }
  // Campus: the i-th access switch of a block lands on downlink port i+1 of both
  // of that block's distribution switches, inside their access-trunk range.
  for (const block of campusBlocks(allDevices)) {
    block.access.forEach((acc, i) => {
      const ups = campusAccessUplinks(acc)
      block.dists.slice(0, 2).forEach((dist, m) => {
        if (i + 1 > campusDownlinkMax(dist, allDevices)) return
        out.push({
          a: { device: dist.hostname, iface: campusDownlinkPort(dist, i + 1) },
          b: { device: acc.hostname, iface: ups[m] },
          kind: 'campus',
        })
      })
    })
  }
  // AQ15: access points and wireless controllers.
  for (const acc of allDevices.filter(d => d.subLayer === 'access')) {
    for (const x of accessApPorts(acc, allDevices)) {
      out.push({ a: { device: acc.hostname, iface: x.name }, b: { device: x.ap.hostname, iface: 'eth0', unconfigured: true }, kind: 'ap' })
    }
  }
  const wlcs = campusWlcs(allDevices)
  if (wlcs.length === 2) out.push({ a: { device: wlcs[0].hostname, iface: 'RP' }, b: { device: wlcs[1].hostname, iface: 'RP' }, kind: 'peer-link' })
  for (const l of wlcLinks(allDevices)) {
    for (const x of l.pairs) out.push({ a: { device: l.dist.hostname, iface: x.distIf }, b: { device: l.wlc.hostname, iface: x.wlcIf }, kind: 'wlc' })
  }
  // AQ14: routed /31s from every distribution switch to both core switches.
  for (const core of campusCores(allDevices)) {
    for (const l of campusCoreLinks(core, allDevices)) {
      out.push({ a: { device: core.hostname, iface: l.name }, b: { device: l.peer.hostname, iface: l.peerName }, kind: 'core' })
    }
  }
  // HA peer-links: consecutive pair members, member port i to member port i.
  for (const tier of ['leaf', 'distribution', 'core']) {
    const devs = allDevices.filter(d => d.subLayer === tier && peerLinkPorts(d).length > 0)
    for (let i = 0; i + 1 < devs.length; i += 2) {
      const [a, b] = [peerLinkPorts(devs[i]), peerLinkPorts(devs[i + 1])]
      a.forEach((ifA, m) => b[m] && out.push({
        a: { device: devs[i].hostname, iface: ifA },
        b: { device: devs[i + 1].hostname, iface: b[m] },
        kind: 'peer-link',
      }))
    }
  }
  out.push(...hostPortPlan(allDevices))
  const { role, peers } = handoffPeers(allDevices, useCase)
  for (const peer of peers) {
    for (const x of fwHandoffPlan(peer, allDevices, role)) {
      const i = firewallHandoffs(x.fw, allDevices, useCase).findIndex(h => h.peer.id === peer.id)
      if (i < 0) continue
      out.push({
        a: { device: x.fw.hostname, iface: firewallMemberPort(x.fw, allDevices, i) },
        b: { device: peer.hostname, iface: x.name },
        kind: 'firewall',
      })
    }
  }
  out.push(...perimeterPortMap(allDevices, useCase), ...sitePortMap(allDevices), ...dciPortMap(allDevices), ...oranPortMap(allDevices))
  return out
}

/** Networks behind the firewall's inside, which it routes back to the handoffs. */
export function firewallInsideNets(useCase: UseCase | '' = '', allDevices: BOMDevice[] = [], peer?: BOMDevice): Array<{ cidr: string; net: string; mask: string; label: string }> {
  return FABRIC_HANDOFF_USE_CASES.has(useCase)
    ? [
        { cidr: '10.10.0.0/16',  net: '10.10.0.0',  mask: '255.255.0.0', label: 'tenant subnets' },
        { cidr: '10.255.0.0/16', net: '10.255.0.0', mask: '255.255.0.0', label: 'fabric loopbacks' },
      ]
    : (peer && peer.subLayer === 'distribution' ? [campusBlockOf(peer, allDevices)] : campusBlocks(allDevices)).flatMap(({ id, mgmt }) => {
        // Each block's networks are reached only through its own pair.
        const p = id === 1 ? 'site' : `block${id}`
        return [
          { cidr: `<CHANGE-ME-${p}-data-subnet>`, net: `<CHANGE-ME-${p}-data-network>`, mask: `<CHANGE-ME-${p}-data-mask>`, label: `VLAN ${CAMPUS_VLANS.data.id} ${CAMPUS_VLANS.data.name}` },
          { cidr: mgmt.subnet, net: mgmt.net, mask: '255.255.255.0', label: 'campus MGMT' },
          ...(campusAps(allDevices).length ? [{ cidr: `<CHANGE-ME-${p}-ap-subnet>`, net: `<CHANGE-ME-${p}-ap-network>`, mask: `<CHANGE-ME-${p}-ap-mask>`, label: `VLAN ${WLAN_VLANS.ap.id} ${WLAN_VLANS.ap.name}` }] : []),
          // Tunnelled client VLANs live on the first block, where the controllers are.
          ...(id === 1 && campusWlcs(allDevices).length ? [
            { cidr: WLAN_VLANS.wlc.subnet, net: WLAN_VLANS.wlc.net, mask: '255.255.255.0', label: 'wireless controllers' },
            ...[WLAN_VLANS.corp, WLAN_VLANS.guest].map(v => {
              const k = v.name.toLowerCase()
              return { cidr: `<CHANGE-ME-${k}-subnet>`, net: `<CHANGE-ME-${k}-network>`, mask: `<CHANGE-ME-${k}-mask>`, label: `VLAN ${v.id} ${v.name}` }
            }),
          ] : []),
        ]
      })
}

/**
 * IOS-style interface-name prefix implied by a port speed (Z4). A campus SKU
 * whose commands name a port type the chassis does not have is rejected
 * outright — the C9500-48Y4C has TwentyFiveGigE1/0/x + HundredGigE1/0/49-52
 * and NO TenGigabitEthernet at all, so every data-plane line the generator
 * previously emitted for it failed.
 */
function iosIfPrefix(speed: string | undefined): string {
  const g = speedToGbps(speed)
  if (g >= 100) return 'HundredGigE1/0/'
  if (g >= 40)  return 'FortyGigabitEthernet1/0/'
  if (g >= 25)  return 'TwentyFiveGigE1/0/'
  if (g >= 10)  return 'TenGigabitEthernet1/0/'
  return 'GigabitEthernet1/0/'
}

/**
 * Arista interface name for port `n` (Z5b/A3-6). The 7800R3 is a MODULAR
 * chassis — its ports are `Ethernet<slot>/<port>`, and a flat `Ethernet1`
 * simply does not exist on it. Fixed-config boxes keep the flat form.
 */
/**
 * Port number and interface name of fabric link `ifIndex` on a spine or leaf,
 * exactly as that vendor's renderer configures it (AP1). The renderers and the
 * cable exports (NetBox DCIM) both call this, so the interface a cable lands
 * on is by construction the interface the config configures — the DCIM export
 * used to invent sequential `Ethernet1/N` names that matched no config.
 */
export function fabricPort(dev: BOMDevice, role: 'spine' | 'leaf', ifIndex: number): { n: number; name: string } {
  const v = dev.vendor
  if (v === 'NVIDIA') {
    // Spine: one swp per assigned leaf link; leaf: the TOP `uplinks` swps (Y6).
    const ports = dev.ports || 64
    const up = Math.max(2, dev.uplinks || 2)
    const n = role === 'spine' ? ifIndex + 1 : ports - up + ifIndex + 1
    return { n, name: `swp${n}` }
  }
  if (v === 'Juniper') {
    // Junos counts from 0; leaf uplinks start after the access ports (Y5).
    const n = (role === 'leaf' ? (dev.ports || 48) : 0) + ifIndex + 1
    return { n, name: `et-0/0/${n - 1}` }
  }
  const defPorts = v === 'Cisco' || v === 'HPE Aruba' ? 48 : 32
  const base = role === 'leaf'
    ? (dev.uplinkStart ? dev.uplinkStart - 1 : Math.max(0, (dev.ports || defPorts) - (dev.uplinks || 0)))
    : 0
  const n = base + ifIndex + 1
  const name = v === 'Arista' ? aristaIf(dev, n)
    : v === 'Nokia' ? `ethernet-1/${n}`
    : v === 'Dell EMC' ? `ethernet1/1/${n}`
    : v === 'HPE Aruba' ? `1/1/${n}`
    : v === 'Extreme Networks' ? String(n)
    : `Ethernet1/${n}`
  return { n, name }
}

/**
 * Highest port the lossless QoS policy must cover (AQ8): the host block AND the
 * fabric uplinks. `dev.ports` counts host ports only, so on a SKU with a
 * dedicated uplink block (93180YC-FX: 1-48 + 49-54) a `1-${ports}` range left
 * PFC off every uplink and the fabric dropped RoCE under congestion.
 */
function qosPortMax(dev: BOMDevice, allDevices: BOMDevice[]): number {
  const role = dev.subLayer === 'spine' ? 'spine' as const : 'leaf' as const
  return Math.max(dev.ports || 32, ...closFabricLinks(role, dev, allDevices).map(l => fabricPort(dev, role, l.ifIndex).n))
}

/**
 * The two peer-link member interfaces of an HA pair member, or `[]` when this
 * vendor/tier builds no peer-link (AP2). One decision shared by the renderers,
 * the BOM (which bills peer-link cables only where a peer-link is configured)
 * and the cable exports. Built by NX-OS vPC and EOS MLAG leaves and by IOS-XE
 * and EXOS campus distribution. Not by Junos or SR Linux, which multihome with
 * EVPN ESI (no peer-link by design), nor by the other leaf or distribution
 * generators, whose configs build none.
 */
export function peerLinkPorts(dev: BOMDevice): string[] {
  if (dev.subLayer === 'leaf' && (dev.vendor === 'Cisco' || dev.vendor === 'Arista')) {
    // Leftover dedicated uplink ports when the SKU has a dedicated range,
    // else the two ports just below the fabric uplinks (X7/Y2).
    const p1 = dev.uplinkStart
      ? dev.uplinkStart + (dev.uplinks || 0)
      : Math.max(1, (dev.ports || (dev.vendor === 'Cisco' ? 48 : 32)) - (dev.uplinks || 0) - 1)
    return dev.vendor === 'Cisco' ? [`Ethernet1/${p1}`, `Ethernet1/${p1 + 1}`] : [aristaIf(dev, p1), aristaIf(dev, p1 + 1)]
  }
  if (dev.subLayer === 'leaf' && (dev.vendor === 'Dell EMC' || dev.vendor === 'Extreme Networks')) {
    // AP5: the VLTi (Dell) / ISC (Extreme) — the two ports just below the
    // fabric uplinks, the block `leafHostPortMax` already reserves.
    const p1 = dev.uplinkStart
      ? dev.uplinkStart + (dev.uplinks || 0)
      : Math.max(1, (dev.ports || 48) - (dev.uplinks || 0) - 1)
    return [handoffPortName(dev, p1), handoffPortName(dev, p1 + 1)]
  }
  if (dev.subLayer === 'core') {
    // AQ14: the core interconnect — the dedicated uplink block when the SKU has
    // one, else the last two ports.
    if (dev.uplinkStart) return [uplinkIf(dev, 1), uplinkIf(dev, 2)]
    return [campusDownlinkPort(dev, (dev.ports || 32) - 1), campusDownlinkPort(dev, dev.ports || 32)]
  }
  if (dev.subLayer === 'distribution' && dev.vendor === 'Cisco') {
    // On the 100G uplink block, below the core uplink (Z4).
    return [uplinkIf(dev, 1), uplinkIf(dev, Math.min(2, dev.uplinks || 4))]
  }
  if (dev.subLayer === 'distribution' && dev.vendor === 'Extreme Networks') {
    // EXOS numbers uplinks after the host ports; the first two form the LAG.
    const up = (dev.ports || 48) + 1
    return [String(up), String(up + 1)]
  }
  return []
}

/**
 * The two uplinks of a campus access switch — UPLINK-1 to the first switch
 * of its distribution block, UPLINK-2 to the second (split, never a cross-chassis bundle, Y3) — on the SKU's
 * UPLINK block (AP3). Arista and Juniper used host ports: the 720XP-48Y6's
 * Ethernet47/48 and the EX4400-48T's ge-0/0/46-47 are 1G RJ45 access ports,
 * while the BOM billed 25G optics for these runs. Arista's six SFP28 uplinks
 * follow port 48; the EX4400's 4x25G extension module sits in PIC 2.
 */
export function campusAccessUplinks(dev: BOMDevice): [string, string] {
  const p = dev.ports || 48
  switch (dev.vendor) {
    case 'Arista': return [aristaIf(dev, p + 1), aristaIf(dev, p + 2)]
    case 'Juniper': return ['et-0/2/0', 'et-0/2/1']
    case 'Fortinet': return [`port${p + 1}`, `port${p + 2}`]
    case 'HPE Aruba': return [`1/1/${p + 1}`, `1/1/${p + 2}`]
    case 'Extreme Networks': return [String(p + 1), String(p + 2)]
    default: return [uplinkIf(dev, 1), uplinkIf(dev, Math.min(2, dev.uplinks || 2))]
  }
}

/** Downlink port `n` (1-based) of a campus distribution switch, in its configured access-trunk range (AP3). */
export function campusDownlinkPort(dev: BOMDevice, n: number): string {
  switch (dev.vendor) {
    case 'Arista': return aristaIf(dev, n)
    case 'Juniper': return `${dev.subLayer === 'core' ? 'et' : 'xe'}-0/0/${n - 1}`
    case 'Fortinet': return `port${n}`
    case 'HPE Aruba': return `1/1/${n}`
    case 'Extreme Networks': return String(n)
    default: return hostIf(dev, n)
  }
}

/** Highest access-facing downlink port of a campus distribution switch (the firewall handoff takes the top). */
export function campusDownlinkMax(dev: BOMDevice, allDevices: BOMDevice[]): number {
  const fw = fwHandoffPlan(dev, allDevices, 'distribution').length + (wlcLinks(allDevices).find(l => l.dist.id === dev.id)?.pairs.length ?? 0)
  const ports = dev.ports || 48
  return Math.max(1, ports - (dev.vendor === 'HPE Aruba' ? Math.max(4, fw) : fw))
}

function aristaIf(dev: BOMDevice, n: number | string): string {
  return `${dev.portIf ?? 'Ethernet'}${n}`
}

/** Host/access-port interface name for port `n` (1-based). */
function hostIf(dev: BOMDevice, n: number): string {
  return `${dev.portIf ?? iosIfPrefix(dev.speed)}${n}`
}

/**
 * Uplink-port interface name for uplink `n` (1-based within the uplink block).
 * `uplinkStart` is where that block begins: 49 for an in-chassis block
 * (C9500 HundredGigE1/0/49-52), 1 for a separate uplink module
 * (C9200-NM-4X → TenGigabitEthernet1/1/1-4).
 */
function uplinkIf(dev: BOMDevice, n: number): string {
  const prefix = dev.uplinkIf ?? iosIfPrefix(dev.uplinkSpeed ?? dev.speed)
  return `${prefix}${(dev.uplinkStart ?? 1) + n - 1}`
}

// ── Address plan arithmetic (Z7) ──────────────────────────────────────────────
// Every scheme used to build addresses by string interpolation into a single
// octet — `10.99.${leafNum}.${(spineNum-1)*16 + linkNum*2}`, `10.255.2.${idx+1}`
// — so past 254 leaves / 16 spines / ~250 devices the generator SILENTLY
// emitted invalid IPs like `10.255.2.300`. All of it now goes through real
// 32-bit arithmetic, and the roles whose /24 can fill up spill into a
// dedicated overflow supernet instead of overflowing an octet.

function ipToInt(ip: string): number {
  const o = ip.split('.').map(Number)
  return ((o[0] << 24) >>> 0) + (o[1] << 16) + (o[2] << 8) + o[3]
}

function intToIp(n: number): string {
  const v = n >>> 0
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].join('.')
}

/** `base` advanced by `offset` addresses — never produces an octet > 255. */
export function ipAdd(base: string, offset: number): string {
  return intToIp(ipToInt(base) + Math.max(0, Math.trunc(offset)))
}

/**
 * Scale-overflow supernet: 10.100.0.0/14 (10.100–10.103), reserved and used by
 * no other scheme. A role's first 254 devices keep their documented /24
 * (10.255.1.x spines, 10.255.2.x leaves, 10.254.0.x VTEPs, …) so existing
 * designs are byte-identical; device 255 onward continues here.
 */
// Well clear of every allocated block. It used to be 10.100.0.0, and with six
// role slots of 16384 it spans into 10.101.x — which is where the SD-WAN
// service VPNs live, so a fabric with more than 254 leaves would have put
// loopbacks on top of site LANs. Writing the plan down as ADDRESS_PLAN is
// what surfaced it (AF3).
const OVERFLOW_SUPERNET = '10.128.0.0'
const OVERFLOW_SLOT_SIZE = 16384
const ROLE_POOL = 254

/** Overflow slots — one per role that addresses out of a single /24. */
/**
 * Every address range the generators can emit — the one place that says so.
 *
 * `lib/ipam.ts` used to author its own list, so the artifact whose entire job
 * is to be the source of truth contradicted the running config on every
 * documented block, and declared `10.100.0.0/23` as P2P fabric — which is
 * OVERFLOW_SUPERNET, the range reserved below for loopbacks past device 254.
 * NetBox would have handed out addresses the generators were already using.
 *
 * Anything added to a generator belongs here too; the IPAM export is built
 * from this list and a test asserts no generated IP falls outside it (AF3).
 */
export interface AddressRange {
  label: string
  /** CIDR the generators allocate from. */
  prefix: string
  purpose: string
  /** Use cases this range appears in; omitted = all. */
  useCases?: string[]
}

export const ADDRESS_PLAN: AddressRange[] = [
  { label: 'PERIMETER',          prefix: '10.96.0.0/16',  purpose: 'DMZ (10.96.10.0/24: firewall .1, load balancers .10-.12, VIPs from .100) and the transit between the two firewall layers (10.96.20.0/29) (AQ16)',
    useCases: ['dc', 'campus', 'multisite'] },
  { label: 'FIREWALL HA LINKS',  prefix: '10.97.0.0/16',  purpose: 'Back-to-back control (HA1) and sync (HA2) /30s between the units of a firewall HA cluster (AN10)' },
  { label: 'FIREWALL HANDOFF',   prefix: '10.98.0.0/16',  purpose: '/29 per switch × firewall HA cluster: switch SVI .1, floating firewall .2, standby .3 (AN10)' },
  { label: 'P2P FABRIC LINKS',   prefix: '10.99.0.0/16',  purpose: '/31 per leaf↔spine link, flat index (Z7); in a campus, per distribution↔core link (AQ14)' },
  { label: 'ROLE OVERFLOW',      prefix: '10.128.0.0/14', purpose: 'Reserved — loopbacks past the 254th device of a role (Z7). Do NOT allocate.' },
  { label: 'SITE LAN', prefix: '10.100.0.0/14', purpose: 'LAN of each WAN site, one /24 per site from 10.101.0.0',
    useCases: ['wan', 'multicloud', 'aviatrix'] },
  { label: 'SITE GUEST', prefix: '10.104.0.0/14', purpose: 'Guest and IoT segment of each SD-WAN site, one /24 per site',
    useCases: ['wan', 'multicloud', 'aviatrix'] },
  { label: 'O-RAN F1 / eCPRI',   prefix: '10.240.0.0/14', purpose: 'CU F1 and UPF N3 (.240.x), DU F1 (.241.x), eCPRI (.242.x), management plane, one /26 per fronthaul pair (.243.x) (AQ20)',
    useCases: ['oran'] },
  { label: 'O-RAN MIDHAUL',      prefix: '10.250.0.0/16', purpose: 'Midhaul router-ids (.1.x) and routed /31s to routers (.16.x), UPFs (.32.x), CUs (.64.x) and DUs (.128.x) (AQ20)',
    useCases: ['oran'] },
  { label: 'MLAG PEERING',       prefix: '10.253.0.0/16', purpose: '/31 per MLAG pair across the peer-link (Z7)' },
  { label: 'VTEP / vPC VIP',     prefix: '10.254.0.0/16', purpose: 'Anycast VTEP source and vPC virtual IP (X7)' },
  { label: 'LOOPBACKS + MGMT SVI', prefix: '10.255.0.0/16', purpose: 'Router-IDs (spine .1.x, leaf .2.x, campus .3.x, WAN edge .4.x, campus core .5.x, internet edge .6.x) and the campus management SVIs (wireless controllers .98.x; one /24 per distribution block from .99.0, gateway .254)' },
  { label: 'TENANT / SERVER',    prefix: '10.10.0.0/16',  purpose: 'Anycast gateway and tenant subnets behind the fabric; also the SD-WAN system-ip block at 10.10.101.x' },
]

export const RoleSlot = {
  SpineLoopback:  0,
  LeafLoopback:   1,
  Vtep:           2,
  VpcVip:         3,
  CampusLoopback: 4,
  CampusMgmt:     5,
  WanLoopback:    6,
  CoreLoopback:   7,
  EdgeLoopback:   8,
} as const
type RoleSlot = (typeof RoleSlot)[keyof typeof RoleSlot]

/** Nth address of a role (0-based), overflowing safely past the /24. */
export function roleIp(primary: string, slot: RoleSlot, idx: number): string {
  if (idx < ROLE_POOL) return ipAdd(primary, idx)
  return ipAdd(ipAdd(OVERFLOW_SUPERNET, slot * OVERFLOW_SLOT_SIZE), idx - ROLE_POOL)
}

/**
 * Router-id / Loopback0 of a non-SD-WAN WAN edge (AO4), tier-scoped. Juniper
 * MX used `10.253.1.<globalIdx+1>` — the MLAG/vPC peering pool — and IOS-XR
 * `10.255.10.<globalIdx+1>`, both from the GLOBAL device index, so a
 * multisite design numbered its first WAN router 17 and could overflow an
 * octet; IOS-XE left it a placeholder. One allocator for all three.
 */
export function wanLoopbackIp(dev: BOMDevice, allDevices: BOMDevice[], idx: number): string {
  return roleIp('10.255.4.1', RoleSlot.WanLoopback, roleIndex(dev, allDevices, idx))
}

/**
 * Network address of the firewall handoff /29 between switch `peerIdx` and
 * firewall cluster `clusterIdx`, shared by BOTH ends so they can never drift.
 * Flat index inside 10.98.0.0/16 (AN10: a /29 per switch × cluster, not a /31
 * per firewall — the address floats between the units of an HA pair).
 */
export function fwHandoffIp(peerIdx: number, clusterIdx: number, clusterCount: number): string {
  return ipAdd('10.98.1.0', (peerIdx * Math.max(1, clusterCount) + clusterIdx) * 8)
}

/**
 * Address of `member` (0/1) on HA link `link` (0 = control/HA1, 1 = data
 * sync/HA2) of firewall cluster `clusterIdx`: a /30 per link inside
 * 10.97.0.0/16, so each unit's peer address is the other unit's own (AN10).
 */
export function fwHaLinkIp(clusterIdx: number, link: 0 | 1, member: number): string {
  return ipAdd('10.97.0.0', clusterIdx * 8 + link * 4 + 1 + member)
}

/**
 * Highest server-facing port on a leaf: the access block below the fabric
 * uplinks. A border leaf gives up the top of that block to the firewall
 * handoffs (Z3), so the two never claim the same interface.
 */
export function leafHostPortMax(dev: BOMDevice, allDevices: BOMDevice[] = []): number {
  const base = dev.uplinkStart
    ? (dev.ports || 48)
    : Math.max(1, (dev.ports || 48) - (dev.uplinks || 0) - 2)
  if (!isBorderLeaf(dev, allDevices)) return base
  allDevices = siteScope(dev, allDevices)
  const fwCount = allDevices.filter(d => d.subLayer === 'firewall').length
  return Math.max(1, base - fwCount - dciPortCount(allDevices))
}

/**
 * Renders CLOS fabric links as Junos set-commands (Y5/J-C1/J-C2): every fabric
 * interface gets a `family inet` /31 (the underlay carried no IPv4 before —
 * IS-IS formed ISO adjacencies but BGP-over-loopback could never establish),
 * `family iso` for IS-IS, jumbo MTU, and its IS-IS interface statement. Junos
 * ports are 0-based; leaf uplinks sit after the access ports (QFX5120-48Y:
 * et-0/0/48+); spine downlinks fill from et-0/0/0, topology-driven.
 */
function renderJuniperFabricLinks(role: 'spine' | 'leaf', dev: BOMDevice, allDevices: BOMDevice[]): string {
  const links = closFabricLinks(role, dev, allDevices)
  const dirLabel = role === 'leaf' ? 'UPLINK' : 'DOWNLINK'
  const rate = fabricRateMismatch(role, dev, allDevices)
  const lines: string[] = []
  for (const link of links) {
    const ifName = fabricPort(dev, role, link.ifIndex).name
    lines.push(
      `set interfaces ${ifName} description "${dirLabel}: ${link.peerHostname} (${link.peerLabel}, link ${link.linkNum + 1})"`,
      ...(rate ? [`set interfaces ${ifName} speed ${rate.linkGbps}g`] : []),
      `set interfaces ${ifName} mtu 9216`,
      `set interfaces ${ifName} unit 0 family inet address ${link.localIp}`,
      `set interfaces ${ifName} unit 0 family iso`,
      `set protocols isis interface ${ifName}.0 point-to-point`,
    )
  }
  return lines.join('\n')
}

// ── IPv6 dual-stack underlay helpers (Enterprise upgrade A6) ───────────────────
// Gated by protoFeatures.includes('IPv6 Dual-Stack'); applies to NX-OS + Arista
// IS-IS spine-leaf underlay only (loopbacks + fabric P2P links). ULA prefix
// fd00:255:<role>::<idx> mirrors the 10.255.<role>.<idx> router-id scheme.
function nxosIpv6LoopbackLines(addr: string, ipv6Enabled: boolean): string {
  return ipv6Enabled ? `
  ipv6 address ${addr}/128
  ipv6 router isis 1` : ''
}

function nxosIsisIpv6AddressFamily(ipv6Enabled: boolean, redistribute = false): string {
  if (!ipv6Enabled) return ''
  return `  address-family ipv6 unicast
    maximum-paths 64
${redistribute ? '    redistribute direct route-map CONNECTED-TO-ISIS\n' : ''}`
}

function aristaIpv6LoopbackLines(addr: string, ipv6Enabled: boolean): string {
  return ipv6Enabled ? `
  ipv6 address ${addr}/128` : ''
}

function aristaIsisIpv6AddressFamily(ipv6Enabled: boolean): string {
  return ipv6Enabled ? `  address-family ipv6 unicast
    maximum-paths 64
` : ''
}

// ── Multisite EVPN DCI route-targets (Enterprise upgrade A7) ───────────────────
// Shared DCI route-target namespace stretched across all sites. Site-local
// routes keep `auto` RTs (scoped to each site's ASN); VNIs that must be
// extended over the DCI additionally import/export `${DCI_RT_ASN}:<vni>`,
// which is identical on every site — so cross-site leaking is opt-in per VNI.
/**
 * The DC tenant overlay every fabric vendor configures (AN6). One definition,
 * shared with the IPAM export, so the plan sent to NetBox is the overlay the
 * switches actually run. Nokia, Dell and Extreme used VNI 10001 while the
 * other four used 10010, and the IPAM plan declared VNIs no generator used.
 */
export const TENANT_OVERLAY = {
  vlan: 10,
  vlanName: 'SERVERS',
  vrf: 'TENANT-A',
  l2vni: 10010,
  l3vni: 50000,
  rtL2: '65000:10010',
  rtL3: '65000:50000',
} as const

export const DCI_RT_ASN = 65100

/** One bridged segment of the DC tenant overlay (a VLAN stretched over a VNI). */
export interface OverlaySegment {
  vlan: number
  name: string
  l2vni: number
  /** Fabric-wide route-target, `asn:vni`. */
  rt: string
  /** Shared anycast gateway address, and the leaf's own address where the NOS needs one. */
  gw: string
  ownIp: string
}

const seg = (vlan: number, name: string, l2vni: number, key: string): OverlaySegment =>
  ({ vlan, name, l2vni, rt: `65000:${l2vni}`, gw: `<CHANGE-ME-${key}-anycast-gw>`, ownIp: `<CHANGE-ME-${key}-svi-ip>` })

const SERVER_SEGMENT = seg(TENANT_OVERLAY.vlan, TENANT_OVERLAY.vlanName, TENANT_OVERLAY.l2vni, 'tenant')

/** Storage segments, present when the storage workload is selected (AQ9). */
export const STORAGE_SEGMENTS: readonly OverlaySegment[] = [
  seg(201, 'STORAGE-ISCSI', 10201, 'iscsi'),
  seg(202, 'STORAGE-NVMEOF', 10202, 'nvmeof'),
]

/** The segments every VTEP of a fabric carries. */
export function overlaySegments(appTypes: readonly AppType[] = []): OverlaySegment[] {
  return appTypes.includes('storage') ? [SERVER_SEGMENT, ...STORAGE_SEGMENTS] : [SERVER_SEGMENT]
}

/**
 * What overlay a design's leaves really run, for the IPAM export and the
 * diagrams. A Cumulus GPU fabric is pure L3 (Y6) and has no segments; EXOS
 * gets the L2VNIs but no tenant VRF gateway or L3VNI (see extremeExosConfig).
 */
export function fabricOverlay(useCase: UseCase | '', devices: BOMDevice[], appTypes: readonly AppType[] = []): { segments: OverlaySegment[]; l3: boolean } {
  const leaf = devices.find(d => d.subLayer === 'leaf')
  if (leaf?.vendor === 'NVIDIA' && useCase === 'gpu') return { segments: [], l3: false }
  return { segments: overlaySegments(appTypes), l3: leaf?.vendor !== 'Extreme Networks' }
}

/**
 * The campus VLAN plan (AN7), one constant for every campus generator and for
 * the IPAM export. Each vendor used to invent its own — Cisco 10/20/99, Arista
 * and Juniper 100/200/300/400/999, Aruba 10 MANAGEMENT / 20 DATA, Fortinet
 * 10/20/30/999 — while `genVLANs('campus')` declared yet another list, so the
 * source of truth sent to NetBox matched at most one vendor. Cisco's plan is
 * the reference: data 10, voice 20 (only with the voice app type), and the
 * management / native VLAN 99 whose /24 and HSRP/VRRP VIP are in ADDRESS_PLAN.
 */
export const CAMPUS_VLANS = {
  data:  { id: 10, name: 'DATA' },
  voice: { id: 20, name: 'VOICE' },
  mgmt:  { id: 99, name: 'MGMT-NATIVE', subnet: '10.255.99.0/24', vip: '10.255.99.254' },
} as const

/** One distribution pair and the access switches homed to it (AQ13). */
export interface CampusBlock {
  /** 1-based block number. */
  id: number
  dists: BOMDevice[]
  access: BOMDevice[]
  /** The block's own management subnet: no Layer 2 joins two blocks. */
  mgmt: { id: number; name: string; subnet: string; net: string; vip: string }
}

/**
 * The campus split into distribution blocks. Every access switch used to land
 * on the FIRST distribution pair, however many the BOM had: a large campus put
 * 134 links on a 48-port switch and left the other pairs empty. All pairs also
 * answered for one management subnet and one gateway address, although nothing
 * bridges them. Block 1 keeps the documented 10.255.99.0/24; block n uses
 * 10.255.(98+n).0/24.
 */
export function campusBlocks(allDevices: BOMDevice[]): CampusBlock[] {
  const dists = allDevices.filter(d => d.subLayer === 'distribution')
  const access = allDevices.filter(d => d.subLayer === 'access')
  const n = Math.max(1, Math.floor(dists.length / 2))
  // Contiguous and even, so two access switches of one closet share a block.
  const per = Math.max(2, 2 * Math.ceil(access.length / n / 2))
  return Array.from({ length: n }, (_, i) => {
    const base = `10.255.${CAMPUS_MGMT_OCTET + i}`
    return {
      id: i + 1,
      dists: dists.slice(i * 2, i === n - 1 ? undefined : i * 2 + 2),
      access: access.slice(i * per, i === n - 1 ? undefined : (i + 1) * per),
      mgmt: { ...CAMPUS_VLANS.mgmt, subnet: `${base}.0/24`, net: `${base}.0`, vip: `${base}.254` },
    }
  })
}
const CAMPUS_MGMT_OCTET = 99

export function campusBlockOf(dev: BOMDevice, allDevices: BOMDevice[]): CampusBlock {
  const blocks = campusBlocks(allDevices)
  return blocks.find(b => b.dists.some(d => d.id === dev.id) || b.access.some(d => d.id === dev.id)) ?? blocks[0]
}

/**
 * A campus switch's management SVI address, in its own block's /24. Access
 * starts after the block's distribution switches (AF3) — indexing each tier
 * from zero gave DIST-A01 and ACC-A01 the same address.
 */
export function campusMgmtIp(dev: BOMDevice, allDevices: BOMDevice[], idx = 0): string {
  const b = campusBlockOf(dev, allDevices)
  const at = [...b.dists, ...b.access].findIndex(d => d.id === dev.id)
  const host = at >= 0 ? at : idx
  return b.id === 1 ? roleIp('10.255.99.1', RoleSlot.CampusMgmt, host) : ipAdd(b.mgmt.net, host + 1)
}

/** The distribution switches a campus access switch's two uplinks land on. */
export function campusUplinkPeers(dev: BOMDevice, allDevices: BOMDevice[]): string[] {
  const peers = campusBlockOf(dev, allDevices).dists.slice(0, 2).map(d => d.hostname)
  return peers.length ? peers : ['distribution 1', 'distribution 2']
}

// ── Campus core (AQ14) ────────────────────────────────────────────────────────
// Two core switches, routed /31s to every distribution switch, OSPF area 0. No
// user VLAN reaches the core. The pair is joined by a two-member LACP trunk
// that carries only services VLANs: the /31 between the cores rides on an SVI.

/** Core interconnect: its own VLAN and /31, at the top of the P2P range. */
export const CORE_ICL = { vlan: 97, name: 'CORE-INTERCONNECT', net: '10.99.255.0' } as const

/** First VLAN of the distribution↔core links on platforms that route only on SVIs (FortiSwitch). */
const CORE_P2P_VLAN_BASE = 3801

export function campusCores(allDevices: BOMDevice[]): BOMDevice[] {
  return allDevices.filter(d => d.subLayer === 'core').slice(0, 2)
}

export function campusCoreLoopback(idx: number): string {
  return roleIp('10.255.5.1', RoleSlot.CoreLoopback, idx)
}

/** Highest core port below the interconnect: links, services and firewalls share 1..n. */
function coreAccessMax(dev: BOMDevice): number {
  return (dev.ports || 32) - (dev.uplinkStart ? 0 : 2)
}

/** The two uplinks of a distribution switch, to core 1 and core 2. */
export function campusCoreUplinks(dev: BOMDevice): [string, string] {
  const p = dev.ports || 48
  switch (dev.vendor) {
    case 'Arista': return [aristaIf(dev, p + 1), aristaIf(dev, p + 2)]
    case 'Juniper': return [`et-0/0/${p}`, `et-0/0/${p + 1}`]
    case 'Fortinet': return [`port${p + 1}`, `port${p + 2}`]
    case 'HPE Aruba': return [`1/1/${p + 1}`, `1/1/${p + 2}`]
    // EXOS and IOS-XE keep the first two uplinks for the pair's peer-link.
    case 'Extreme Networks': return [String(p + 3), String(p + 4)]
    default: return [uplinkIf(dev, 3), uplinkIf(dev, 4)]
  }
}

export interface CampusCoreLink {
  name: string; peerName: string; peer: BOMDevice
  localIp: string; peerIp: string; net: string
  /** VLAN of the link where the platform needs an SVI for it. */
  vlan: number
}

/** Core↔distribution links as either end sees them: core port n serves distribution switch n. */
export function campusCoreLinks(dev: BOMDevice, allDevices: BOMDevice[]): CampusCoreLink[] {
  const cores = campusCores(allDevices)
  const dists = allDevices.filter(d => d.subLayer === 'distribution')
  const link = (c: number, i: number): CampusCoreLink => {
    const net = ipAdd('10.99.0.0', (i * 2 + c) * 2)
    const core = { name: campusDownlinkPort(cores[c], i + 1), ip: net }
    const dist = { name: campusCoreUplinks(dists[i])[c], ip: ipAdd(net, 1) }
    const [me, other, peer] = dev.subLayer === 'core' ? [core, dist, dists[i]] : [dist, core, cores[c]]
    return { name: me.name, peerName: other.name, peer, localIp: me.ip, peerIp: other.ip, net, vlan: CORE_P2P_VLAN_BASE + i * 2 + c }
  }
  if (dev.subLayer === 'core') {
    const c = cores.findIndex(d => d.id === dev.id)
    return c < 0 ? [] : dists.slice(0, coreAccessMax(dev)).map((_, i) => link(c, i))
  }
  const i = dists.findIndex(d => d.id === dev.id)
  return i < 0 ? [] : cores.map((_, c) => link(c, i))
}

/** This core's end of the core-to-core /31. */
export function coreInterconnect(dev: BOMDevice, allDevices: BOMDevice[]): { peer: BOMDevice; localIp: string; peerIp: string } | undefined {
  const cores = campusCores(allDevices)
  const i = cores.findIndex(d => d.id === dev.id)
  if (i < 0 || cores.length < 2) return undefined
  return { peer: cores[1 - i], localIp: ipAdd(CORE_ICL.net, i), peerIp: ipAdd(CORE_ICL.net, 1 - i) }
}

// ── Campus wireless (AQ15) ────────────────────────────────────────────────────
// Three architectures, by access-switch vendor:
//  - Cisco: a Catalyst 9800 HA pair on the first distribution pair, client
//    traffic tunnelled to it (CAPWAP), so client VLANs exist only there.
//  - Fortinet: the FortiGate is the controller; traffic is tunnelled to it.
//  - Juniper, Arista, HPE Aruba, Extreme: managed from the vendor's cloud. The
//    AP bridges clients into the data VLAN at the access switch.

export const WLAN_VLANS = {
  ap:    { id: 30, name: 'AP-MGMT' },
  corp:  { id: 40, name: 'WLAN-CORP' },
  guest: { id: 50, name: 'WLAN-GUEST' },
  wlc:   { id: 98, name: 'WIRELESS-MGMT', subnet: '10.255.98.0/24', net: '10.255.98.0', vip: '10.255.98.254', ip: '10.255.98.10', rmi: ['10.255.98.11', '10.255.98.12'] },
} as const

const CLOUD_WLAN: Record<string, string> = {
  Juniper: 'Juniper Mist', Arista: 'Arista CloudVision CUE', 'HPE Aruba': 'HPE Aruba Networking Central', 'Extreme Networks': 'ExtremeCloud IQ',
}

const campusAps = (all: BOMDevice[]) => all.filter(d => d.subLayer === 'ap')
const campusWlcs = (all: BOMDevice[]) => all.filter(d => d.subLayer === 'wlc').slice(0, 2)

/** How this design's access points are controlled, or undefined when it has none. */
export function wirelessControl(allDevices: BOMDevice[]): { mode: 'wlc' | 'fortigate' | 'cloud'; label: string } | undefined {
  const ap = campusAps(allDevices)[0]
  if (!ap) return undefined
  if (ap.vendor === 'Fortinet') return { mode: 'fortigate', label: 'FortiGate wireless controller' }
  if (CLOUD_WLAN[ap.vendor]) return { mode: 'cloud', label: `cloud-managed (${CLOUD_WLAN[ap.vendor]})` }
  return { mode: 'wlc', label: 'Catalyst 9800 HA SSO pair' }
}

/** Access points on one access switch: dealt round-robin, taking the top host ports. */
export function accessApPorts(dev: BOMDevice, allDevices: BOMDevice[]): Array<{ n: number; name: string; ap: BOMDevice }> {
  const access = allDevices.filter(d => d.subLayer === 'access')
  const i = access.findIndex(d => d.id === dev.id)
  if (i < 0) return []
  return campusAps(allDevices).filter((_, k) => k % access.length === i)
    .map((ap, j) => ({ n: (dev.ports || 48) - j, ap }))
    .filter(x => x.n >= 1)
    .map(x => ({ ...x, name: accessHostPort(dev, x.n) }))
    .reverse()
}

/** Host port `n` of a campus access switch, as its config names it. */
function accessHostPort(dev: BOMDevice, n: number): string {
  return dev.vendor === 'Juniper' ? `ge-0/0/${n - 1}` : campusDownlinkPort(dev, n)
}

/** Highest user port of an access switch, below its access points. */
function accessUserMax(dev: BOMDevice, allDevices: BOMDevice[]): number {
  return Math.max(1, (dev.ports || 48) - accessApPorts(dev, allDevices).length)
}

export interface WlcLink { wlc: BOMDevice; dist: BOMDevice; pairs: Array<{ wlcIf: string; distIf: string }> }

/** Controller uplinks: unit n takes a two-member LACP bundle to member n of the first distribution pair. */
export function wlcLinks(allDevices: BOMDevice[]): WlcLink[] {
  const wlcs = campusWlcs(allDevices)
  if (!wlcs.length) return []
  const dists = campusBlocks(allDevices)[0].dists
  return wlcs.flatMap((wlc, m) => {
    const dist = dists[m]
    if (!dist) return []
    const top = (dist.ports || 48) - fwHandoffPlan(dist, allDevices, 'distribution').length
    return [{ wlc, dist, pairs: [0, 1].map(k => ({ wlcIf: hostIf(wlc, k), distIf: campusDownlinkPort(dist, top - 1 + k) })) }]
  })
}

/** Site-assigned user addressing differs per block, so its placeholders do too. */
function perBlockPlaceholders(cfg: string, dev: BOMDevice, allDevices: BOMDevice[]): string {
  const { id } = campusBlockOf(dev, allDevices)
  return id === 1 ? cfg : cfg.replace(/<CHANGE-ME-vlan(\d+)-/g, `<CHANGE-ME-block${id}-vlan$1-`)
}

// ── NX-OS Leaf ────────────────────────────────────────────────────────────────

function nxosLeafConfig(dev: BOMDevice, idx: number, isGpu: boolean, allDevices: BOMDevice[] = [], protoFeatures: string[] = [], isMultisite = false, appTypes: AppType[] = []): string {
  const storage = appTypes.includes('storage')
  idx = roleIndex(dev, allDevices, idx)
  const segs = overlaySegments(appTypes)
  // Z5/M-6: PAIR-based ASN — both vPC members share one AS (parity with the
  // Arista Y4 fix). With different ASNs the pair's shared anycast VTEP is
  // advertised from two ASes, so remote leaves see it as two distinct origins.
  const leafAsn  = 65000 + Math.floor(roleIndex(dev, allDevices, idx) / 2) + 1
  const routerId = roleIp('10.255.2.1', RoleSlot.LeafLoopback, idx)
  const vtepIp   = roleIp('10.254.0.1', RoleSlot.Vtep, idx)
  // Host/server ports: the access block below the fabric uplinks (a border
  // leaf gives up the top of it to the firewall handoffs — Z3).
  const hostPortMax = leafHostPortMax(dev, allDevices)
  // Real spine eBGP peers — ONLY the spines this leaf actually has a link to
  // (Z1): with uplinks < spineCount the staggered planner wires a subset, and
  // peering the rest left permanently-Idle sessions whose loopbacks are >2 hops
  // away (ebgp-multihop 2 can never reach them).
  const linkedSpineNames = new Set(closFabricLinks('leaf', dev, allDevices).map(l => l.peerHostname))
  const spinePeerLines = allDevices
    .filter(d => d.subLayer === 'spine')
    .map((d, i) => ({ d, i }))
    .filter(x => linkedSpineNames.size === 0 || linkedSpineNames.has(x.d.hostname))
    .map(x => `  neighbor ${roleIp('10.255.1.1', RoleSlot.SpineLoopback, x.i)}\n    inherit peer SPINE-PEER\n    description ${x.d.hostname || `SPINE-${x.i + 1}`}`)
    .join('\n')
  const leafBgpNeighbors = spinePeerLines || '  ! No spines in fabric — add: neighbor <spine-lo0>\\n    inherit peer SPINE-PEER'
  const isisNet  = `49.0001.0102.5501.${String(idx + 1).padStart(4, '0')}.00`
  const ipv6Underlay = protoFeatures.includes('IPv6 Dual-Stack')
  const routerIdV6 = `fd00:255:2::${idx + 1}`
  const qosBlock = isGpu ? nxosGpuQoS(dev, storage, allDevices) : nxosStdQoS()
  const fabricLinks = renderNxosFabricLinks('leaf', dev, allDevices, ipv6Underlay)
  // Z3 — north-south handoff. The firewall used to attach to the SPINES, which
  // have no tenant VRF and are not VTEPs, so nothing could route into TENANT-A
  // and no default was ever originated into the fabric. The border leaves now
  // own the handoff inside the VRF and originate the type-5 default.
  const fwLinks = fwHandoffPlan(dev, allDevices, 'border-leaf')
  const fwSegs = fwHandoffSegments(fwLinks)
  const fwHandoffBlock = fwLinks.length ? `
! ── FIREWALL HANDOFF (AN10) ──────────────────────────────────────────────────
! The firewall pair is one active/passive HA cluster whose inside address
! floats between the units, so both units plug into one transit VLAN here and
! the leaf routes for it on an SVI inside TENANT-A.
${fwSegs.map(g => `vlan ${g.vlan}
  name FW-TRANSIT-${g.cluster + 1}`).join('\n')}
!
${fwLinks.map(x => `interface ${x.name}
  description FW-HANDOFF: ${x.fw.hostname}
  switchport
  switchport mode access
  switchport access vlan ${x.vlan}
  spanning-tree port type edge
  mtu 9216
  no shutdown`).join('\n!\n')}
!
${fwSegs.map(g => `interface Vlan${g.vlan}
  description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
  vrf member TENANT-A
  mtu 9216
  ip address ${g.ip}/${FW_HANDOFF_PREFIX}
  no shutdown`).join('\n!\n')}
!
! Default route toward the cluster's floating inside address, in the tenant VRF.
vrf context TENANT-A
${fwSegs.map(g => `  ip route 0.0.0.0/0 ${g.fwIp}`).join('\n')}
!` : ''
  // The tenant VRF BGP block: without it no type-5 (IP-prefix) routes are
  // advertised at all. On a border leaf it also originates the default the
  // rest of the fabric needs for north-south traffic (Z3).
  const tenantVrfBgp = `  !
  vrf TENANT-A
    address-family ipv4 unicast
      advertise l2vpn evpn
      redistribute direct route-map ALLOW-ALL
      maximum-paths 64${fwLinks.length ? `
      ! Border leaf: inject the perimeter default into EVPN as a type-5 route.
      default-information originate always
      redistribute static route-map ALLOW-ALL` : ''}`
  const { pairId, isPrimary, peerHostname } = haPairInfo(dev, idx, allDevices)
  const vpcRolePriority = isPrimary ? 8192 : 16384
  // vPC anycast VTEP VIP — shared secondary on loopback1 for the HA pair, so
  // multihomed traffic hashes to one logical VTEP (X7).
  const vpcVtepVip = roleIp('10.254.1.1', RoleSlot.VpcVip, pairId - 1)
  // Backup L3 peering /31 across the peer-link, in the same 10.253/16 pool the
  // Arista MLAG peering uses (flat index, Z7).
  const vpcBackupLocalIp = ipAdd('10.253.1.0', (pairId - 1) * 2 + (isPrimary ? 0 : 1))
  const vpcBackupPeerIp  = ipAdd('10.253.1.0', (pairId - 1) * 2 + (isPrimary ? 1 : 0))
  // Peer-link members: on SKUs with a dedicated uplink range, use the
  // leftover dedicated high-speed ports (93180: uplinks on 49-52 → peer-link
  // 53-54); otherwise the two ports just below the fabric uplinks.
  const [plIf1, plIf2] = peerLinkPorts(dev)
  const dciL3RtLines = isMultisite ? `
    route-target import ${DCI_RT_ASN}:50000 evpn
    route-target export ${DCI_RT_ASN}:50000 evpn` : ''
  const dciL2RtLines = (vni: number) => isMultisite ? `
    route-target import ${DCI_RT_ASN}:${vni}
    route-target export ${DCI_RT_ASN}:${vni}` : ''
  const dciComment = isMultisite ? `
! Multisite DCI: site-local routes use auto RTs (per-site ASN scope); the
! explicit ${DCI_RT_ASN}:<vni> RTs below are the shared DCI namespace stretched
! across all sites — only VNIs carrying these RTs are leaked over the DCI.` : ''

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : DC Leaf (ToR / VTEP)
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

version 10.3(x) Bios:version
!
hostname ${dev.hostname}
!
feature isis
feature bgp
feature vn-segment-vlan-based
feature nv overlay
!
! Enables the EVPN control plane (§10) — without it the l2vpn evpn AF,
! the evpn MAC-VRF block and host-reachability protocol bgp are inert (Z1).
nv overlay evpn
feature interface-vlan
feature lacp
feature vpc
feature lldp
feature telemetry
feature bfd
!
! Multihop BFD parameters for the loopback-sourced eBGP sessions (Z5b/M-4).
bfd multihop interval 250 min_rx 250 multiplier 3
!
username admin password <CHANGE-ME-admin-password> role network-admin
!
feature tacacs+
tacacs-server host <CHANGE-ME-tacacs-primary-ip> key <CHANGE-ME-tacacs-key>
tacacs-server host <CHANGE-ME-tacacs-secondary-ip> key <CHANGE-ME-tacacs-key>
aaa group server tacacs+ TACACS-GROUP
  server <CHANGE-ME-tacacs-primary-ip>
  server <CHANGE-ME-tacacs-secondary-ip>
aaa authentication login default group TACACS-GROUP local
aaa authorization exec default group TACACS-GROUP local
aaa accounting default group TACACS-GROUP
!
ntp server <CHANGE-ME-ntp-primary> prefer
ntp server <CHANGE-ME-ntp-secondary>
ntp source-interface mgmt0
!
logging server <CHANGE-ME-syslog-ip> 6 use-vrf management
!
${sshHardeningBlock('nxos')}
! ── MANAGEMENT VRF ───────────────────────────────────────────────────────────
vrf context management
  ip route 0.0.0.0/0 <CHANGE-ME-oob-gateway>
!
interface mgmt0
  vrf member management
  ip address <CHANGE-ME-mgmt-ip>/24
  no shutdown
!
! ── TENANT VRF / VNI (example — replicate per tenant) ────────────────────────${dciComment}
vrf context TENANT-A
  vni 50000
  rd auto
  address-family ipv4 unicast
    ! Explicit fabric-wide RTs (65000:<vni>) — auto-RT derives ASN:VNI, and
    ! with unique per-leaf eBGP ASNs no leaf would import any other leaf (Y1).
    route-target import 65000:50000 evpn
    route-target export 65000:50000 evpn${dciL3RtLines}
!
${segs.map(g => `vlan ${g.vlan}
  name ${g.name}
  vn-segment ${g.l2vni}`).join('\n')}
vlan 900
  name L3VNI-TENANT-A
  vn-segment 50000
!
! ── ANYCAST GATEWAY (distributed default gateway on every leaf) ──────────────
fabric forwarding anycast-gateway-mac 0000.0aaa.0001
!
! Tenant SVI — same anycast IP on every leaf (edit subnet per tenant/VNI).
${segs.map(g => `interface Vlan${g.vlan}
  description ${g.name}
  no shutdown
  mtu 9216
  vrf member TENANT-A
  ip address ${g.gw}/24
  fabric forwarding mode anycast-gateway
!`).join('\n')}
! L3VNI core SVI — inter-VNI (symmetric IRB) routing for VRF TENANT-A.
interface Vlan900
  no shutdown
  vrf member TENANT-A
  ip forward
!
! ── LOOPBACKS ────────────────────────────────────────────────────────────────
interface loopback0
  description ROUTER-ID / BGP SOURCE
  ip address ${routerId}/32
  ip router isis 1${nxosIpv6LoopbackLines(routerIdV6, ipv6Underlay)}
  no shutdown
!
interface loopback1
  description VTEP SOURCE (secondary = vPC anycast VTEP VIP shared with ${peerHostname})
  ip address ${vtepIp}/32
  ip address ${vpcVtepVip}/32 secondary
  ip router isis 1
  no shutdown
!
! ── UNDERLAY: IS-IS only (no OSPF — one routing protocol per domain) ─────────
router isis 1
  net ${isisNet}
  is-type level-2-only
  address-family ipv4 unicast
    maximum-paths 64
${nxosIsisIpv6AddressFamily(ipv6Underlay)}  log-adjacency-changes
  metric-style transition
!
! ── BGP / EVPN ───────────────────────────────────────────────────────────────
router bgp ${leafAsn}
  router-id ${routerId}
  bestpath as-path multipath-relax
  log-neighbor-changes
  address-family ipv4 unicast
    network ${routerId}/32
    network ${vtepIp}/32
    network ${vpcVtepVip}/32
    maximum-paths 64
  address-family l2vpn evpn
  !
  ! Z5/M-2: with a PIP (loopback1 primary) + VIP (secondary) vPC VTEP AND an
  ! L3VNI, type-5 routes must be sourced from the PIP and carry the pair's
  ! virtual RMAC — otherwise the peer imports them with the VIP next-hop and
  ! symmetric-IRB traffic is dropped by the wrong-MAC check.
  advertise-pip
  advertise virtual-rmac
  !
  template peer SPINE-PEER
    remote-as 65000
    update-source loopback0
    ebgp-multihop 2
    timers 3 9
    ! Z5b/M-4: a plain bfd statement only arms SINGLE-hop BFD. These sessions
    ! run over the loopback (ebgp-multihop 2), so without the multihop keyword
    ! — and the matching global bfd multihop interval — the session has no BFD
    ! at all and falls back to the 9s hold timer.
    bfd multihop
    address-family ipv4 unicast
      soft-reconfiguration inbound always
    address-family l2vpn evpn
      send-community both
  !
  ! ── Spine eBGP peers (auto-generated from the fabric) ─────────────────────
${leafBgpNeighbors}
  !
  ! Z5/M-6: iBGP across the vPC peer-link. A member that loses every fabric
  ! uplink still reaches the fabric through its peer instead of black-holing.
  neighbor ${vpcBackupPeerIp}
    remote-as ${leafAsn}
    description vPC-PEER ${peerHostname}
    update-source Vlan3999
    address-family ipv4 unicast
      next-hop-self
    address-family l2vpn evpn
      send-community both
${tenantVrfBgp}
!
route-map ALLOW-ALL permit 10
!
! ── VXLAN NVE (VTEP) ─────────────────────────────────────────────────────────
interface nve1
  no shutdown
  host-reachability protocol bgp
  source-interface loopback1
${segs.map(g => `  member vni ${g.l2vni}
    ingress-replication protocol bgp`).join('\n')}
  member vni 50000 associate-vrf
!
! ── EVPN MAC-VRF (L2VNI route-targets) ───────────────────────────────────────
evpn
${segs.map(g => `  vni ${g.l2vni} l2
    rd auto
    route-target import ${g.rt}
    route-target export ${g.rt}${dciL2RtLines(g.l2vni)}`).join('\n')}
!
! ── UPLINKS (topology-driven from BOM port-math) ─────────────────────────────
${fabricLinks}
!
! ── SERVER / HOST PORTS (Z1 — the tenant VLAN had no member ports, so VLAN 10,
! the anycast gateway and the NVE served nothing that could physically attach) ─
interface Ethernet1/1-${hostPortMax}
  description SERVER-ACCESS (tenant VLAN 10${segs.length > 1 ? ' untagged, storage VLANs tagged' : ''})
  switchport
${segs.length > 1 ? `  switchport mode trunk
  switchport trunk native vlan ${segs[0].vlan}
  switchport trunk allowed vlan ${segs.map(g => g.vlan).join(',')}
  spanning-tree port type edge trunk` : `  switchport mode access
  switchport access vlan 10
  spanning-tree port type edge`}
  spanning-tree bpduguard enable
  mtu 9216
  no shutdown
!
! Dual-homed servers: bundle the pair member's matching port into a vPC
! port-channel, e.g.  interface port-channel101 / vpc 101 / switchport access vlan 10
vpc orphan-port suspend
${fwHandoffBlock}
!
${qosBlock}
!
! ── vPC BACKUP ROUTED PATH (Z5/M-6 — iBGP peering VLAN over the peer-link) ───
vlan 3999
  name VPC-PEER-L3
!
interface Vlan3999
  description VPC-PEER-L3 to ${peerHostname}
  no shutdown
  mtu 9216
  ip address ${vpcBackupLocalIp}/31
  ip router isis 1
  isis network point-to-point
!
! ── vPC PEER-LINK (HA pair with ${peerHostname}) ──────────────────────────────
vpc domain ${pairId}
  role priority ${vpcRolePriority}
  peer-switch
  peer-keepalive destination <CHANGE-ME-${peerHostname}-mgmt-ip> source <CHANGE-ME-${dev.hostname}-mgmt-ip> vrf management
  peer-gateway
  ip arp synchronize
  auto-recovery
  delay restore 150
!
interface port-channel${pairId}
  description vPC-PEER-LINK to ${peerHostname}
  switchport
  switchport mode trunk
  spanning-tree port type network
  vpc peer-link
!
interface ${plIf1}
  description vPC-PEER-LINK member 1 to ${peerHostname}
  switchport
  switchport mode trunk
  channel-group ${pairId} mode active
  no shutdown
!
interface ${plIf2}
  description vPC-PEER-LINK member 2 to ${peerHostname}
  switchport
  switchport mode trunk
  channel-group ${pairId} mode active
  no shutdown
!
telemetry
  destination-group 1
    ip address <CHANGE-ME-telemetry-collector-ip> port 57500 protocol gRPC encoding GPB
  sensor-group 1
    data-source NX-API
    path sys/intf depth unbounded
  sensor-group 2
    data-source NX-API
    path sys/bgp depth unbounded
  subscription 1
    dst-grp 1
    snsr-grp 1 sample-interval 10000
    snsr-grp 2 sample-interval 30000
`
}

// ── Storage networking blocks (G-A11) ────────────────────────────────────────

/**
 * Fabric QoS code points, one plan for every vendor (AQ8).
 *
 * NVMe/RoCE *is* RoCEv2, so storage shares the RoCE no-drop class. It used to
 * have its own "priority 6" no-drop class on DSCP 48 — but CS6 is what
 * routing protocols and CNPs are marked with, so IS-IS, BGP and the congestion
 * notifications themselves were eligible to be paused; and only one
 * network-qos policy can be attached, so with RoCE present it did nothing.
 * TCP storage (iSCSI, NVMe/TCP) recovers from loss itself: it gets a
 * guaranteed share and ECN, not PFC.
 */
export const FABRIC_QOS = { roceDscp: 26, cnpDscp: 48, storageTcpDscp: 18 } as const

/** TCP ports of the storage protocols: iSCSI, NVMe/TCP I/O, NVMe/TCP discovery. */
const STORAGE_TCP_PORTS = [3260, 4420, 8009] as const

const storageAcl = (name: string) => `ip access-list ${name}
${STORAGE_TCP_PORTS.flatMap(p => [`  permit tcp any any eq ${p}`, `  permit tcp any eq ${p} any`]).join('\n')}`

// ── NX-OS QoS blocks ──────────────────────────────────────────────────────────

function nxosStdQoS(): string {
  return `! ── QoS — Standard 4-class DSCP (non-GPU) ──────────────────────────────────
class-map type qos match-any CM-VOICE
  match dscp ef
class-map type qos match-any CM-VIDEO
  match dscp af41 af42
class-map type qos match-any CM-CRITICAL
  match dscp af31 af32 cs3
class-map type qos match-any CM-BULK
  match dscp af11 af12 cs1
!
policy-map type qos PM-INGRESS-CLASSIFY
  class CM-VOICE
    set qos-group 6
  class CM-VIDEO
    set qos-group 5
  class CM-CRITICAL
    set qos-group 4
  class class-default
    set qos-group 0
!
policy-map type queuing PM-EGRESS-QUEUING
  class type queuing c-out-8q-q6
    priority level 1
  class type queuing c-out-8q-q5
    bandwidth remaining percent 25
  class type queuing c-out-8q-q4
    bandwidth remaining percent 35
  class type queuing c-out-8q-q-default
    bandwidth remaining percent 40
!
! Z5/M-5: the routed fabric ports set MTU per-interface, but the L2 paths —
! the vPC peer-link and the server access ports — inherit the system default
! of 1500, so a VXLAN-encapsulated frame is dropped on those paths. A
! network-qos jumbo MTU covers every switched port.
policy-map type network-qos PM-JUMBO
  class type network-qos class-default
    mtu 9216
!
system qos
  service-policy type qos          input  PM-INGRESS-CLASSIFY
  service-policy type queuing      output PM-EGRESS-QUEUING
  service-policy type network-qos  PM-JUMBO`
}

/**
 * NX-OS GPU/RoCEv2 lossless QoS (AM7), after Cisco's Nexus 9000 RoCEv2 design.
 * The previous block was not lossless in three ways: the RDMA queue carried
 * NO ECN marking (only the lossy queues did), so DCQCN never received a
 * congestion signal for RoCE traffic; PFC was never enabled on a single port
 * (the per-port lines were a comment); and it defined custom queuing and
 * network-qos classes, where Nexus 9000 only accepts its system classes
 * (`c-out-8q-qN` / `c-8q-nqN`). It also set `congestion-control ecn` under
 * network-qos (not a command there) and enabled FabricPath forwarding mode on
 * a VXLAN/IS-IS fabric.
 */
function nxosGpuQoS(dev: BOMDevice, storage = false, allDevices: BOMDevice[] = []): string {
  const ports = qosPortMax(dev, allDevices)
  const leaf = dev.subLayer === 'leaf'
  return `! ── QoS — GPU/RoCEv2 lossless fabric (PFC + ECN/DCQCN) ─────────────────────
!   DSCP 26 (RoCEv2 data${storage ? ', NVMe/RoCE' : ''}) → qos-group 3 → PFC priority 3, no-drop, ECN-marked
!   DSCP 48 (CNP)         → qos-group 7 → strict priority, so congestion
!                                          notifications are never queued${storage ? `
!   DSCP 18 (iSCSI, NVMe/TCP) → qos-group 4 → guaranteed share + ECN, no PFC` : ''}
!   everything else       → qos-group 0 (lossy)
!
class-map type qos match-all CM-ROCE
  match dscp 26
class-map type qos match-all CM-CNP
  match dscp 48
${storage ? `${leaf ? `! The leaf marks TCP storage at the edge; the spines then match on DSCP.
${storageAcl('ACL-STORAGE-TCP')}
!
` : ''}class-map type qos match-any CM-STORAGE-TCP
${leaf ? '  match access-group name ACL-STORAGE-TCP\n' : ''}  match dscp ${FABRIC_QOS.storageTcpDscp}
` : ''}!
policy-map type qos PM-INGRESS-CLASSIFY
  class CM-ROCE
    set qos-group 3
  class CM-CNP
    set qos-group 7
${storage ? `  class CM-STORAGE-TCP
    set qos-group 4
${leaf ? `    set dscp ${FABRIC_QOS.storageTcpDscp}\n` : ''}` : ''}  class class-default
    set qos-group 0
!
! Egress queuing — system queue classes. ECN marks the RDMA queue itself:
! that is the signal DCQCN rate-limits on. Marking only lossy queues (as
! before) leaves RoCE with PFC pauses as its only brake.
policy-map type queuing PM-EGRESS-QUEUING
  class type queuing c-out-8q-q7
    priority level 1
  class type queuing c-out-8q-q3
    bandwidth remaining percent 60
    random-detect minimum-threshold 150 kbytes maximum-threshold 3000 kbytes drop-probability 7 weight 0 ecn
${storage ? `  class type queuing c-out-8q-q4
    bandwidth remaining percent 20
    random-detect minimum-threshold 150 kbytes maximum-threshold 3000 kbytes drop-probability 7 weight 0 ecn
` : ''}  class type queuing c-out-8q-q-default
    bandwidth remaining percent ${storage ? 20 : 40}
!
policy-map type network-qos PM-PFC-LOSSLESS
  class type network-qos c-8q-nq3
    pause pfc-cos 3
    mtu 9216
  class type network-qos c-8q-nq-default
    mtu 9216
!
system qos
  service-policy type qos input PM-INGRESS-CLASSIFY
  service-policy type queuing output PM-EGRESS-QUEUING
  service-policy type network-qos PM-PFC-LOSSLESS
!
! PFC watchdog: a host stuck sending pauses must not freeze the fabric.
priority-flow-control watch-dog-interval on
!
! PFC is negotiated per port; hosts rarely speak DCBX, so it is forced on.
interface Ethernet1/1-${ports}
  priority-flow-control mode on
  service-policy type qos input PM-INGRESS-CLASSIFY${leaf ? `
!
! Traffic leaving a VXLAN tunnel is classified on the NVE, not on the uplink:
! without this, decapsulated RoCE lands in the lossy default queue.
interface nve1
  service-policy type qos input PM-INGRESS-CLASSIFY` : ''}`
}

// ── Arista EOS ────────────────────────────────────────────────────────────────

/**
 * The EOS management plane — one definition for every Arista generator.
 * The spine and leaf each carried their own copy, and the campus generator
 * used the IOS-XE `mgmtBlock` instead: `aaa new-model`, a `tacacs server NAME`
 * block, `ip http secure-server` and `login block-for` are all IOS-XE, and EOS
 * rejects them. It also sourced NTP/syslog/TACACS from a `Vlan10` the campus
 * switch never defined, and emitted `hostname` twice. Every service here is
 * pinned to `vrf MGMT` with `Management1` (Z5b/A3-3).
 */
export function eosMgmtBlock(): string {
  return `! ── MANAGEMENT ──────────────────────────────────────────────────────────────
ip domain-name <CHANGE-ME-domain.example.com>
ip name-server <CHANGE-ME-dns-ip>
!
username admin privilege 15 role network-admin secret sha512 <CHANGE-ME-admin-password>
!
aaa authentication login default group tacacs+ local
aaa authorization exec default group tacacs+ local
aaa accounting exec default start-stop group tacacs+
!
! Z5b/A3-3: every mgmt service must be pinned to the SAME VRF as Management1.
! Left in the default VRF (as they were) they have no route to the OOB
! network at all, so TACACS, NTP, syslog and SNMP were all non-functional.
tacacs-server host <CHANGE-ME-tacacs-primary-ip> vrf MGMT key <CHANGE-ME-tacacs-key>
tacacs-server host <CHANGE-ME-tacacs-secondary-ip> vrf MGMT key <CHANGE-ME-tacacs-key>
ip tacacs vrf MGMT source-interface Management1
!
snmp-server engineID local f5717f000001
snmp-server vrf MGMT
snmp-server group NETDESIGN-RO v3 priv
snmp-server user NETDESIGN-USER NETDESIGN-RO v3 auth sha <CHANGE-ME-snmp-auth-pass> priv aes <CHANGE-ME-snmp-priv-pass>
!
ntp server vrf MGMT <CHANGE-ME-ntp-primary> prefer iburst
ntp server vrf MGMT <CHANGE-ME-ntp-secondary> iburst
ntp source vrf MGMT Management1
!
logging vrf MGMT host <CHANGE-ME-syslog-ip>
logging vrf MGMT source-interface Management1
!
${sshHardeningBlock('eos')}
! ── MANAGEMENT INTERFACE (OOB, dedicated VRF) ───────────────────────────────
vrf instance MGMT
!
interface Management1
  description OOB-MANAGEMENT
  vrf MGMT
  ip address <CHANGE-ME-mgmt-ip>/24
!
ip route vrf MGMT 0.0.0.0/0 <CHANGE-ME-oob-gateway>`
}

function aristaSpineConfig(dev: BOMDevice, idx: number, isGpu: boolean, allDevices: BOMDevice[] = [], protoFeatures: string[] = [], storage = false): string {
  idx = roleIndex(dev, allDevices, idx)
  const asn      = 65000
  const routerId = roleIp('10.255.1.1', RoleSlot.SpineLoopback, idx)
  // System-ID must be exactly 12 hex digits (3×4). padStart avoids the overflow
  // past `000${n}` for idx≥9 that produced an invalid 13/14-digit NET.
  const isisNet  = `0101.0255.${String(idx + 1).padStart(4, '0')}`
  const ipv6Underlay = protoFeatures.includes('IPv6 Dual-Stack')
  const routerIdV6 = `fd00:255:1::${idx + 1}`
  const qos      = isGpu ? aristaGpuQoS(dev, storage, allDevices) : ''
  const fabricLinks = renderAristaFabricLinks('spine', dev, allDevices, ipv6Underlay)
  // Z3: firewall handoff moved to the border leaves (a spine has no tenant VRF).
  const fwHandoffBlock = ''
  // Real eBGP leaf peers from the fabric (leaf lo0 10.255.2.(i+1)). Leaf ASNs
  // are PAIR-based (65000 + pairId — an MLAG pair shares one ASN, Y4/A-M2).
  const spineLeafPeers = allDevices
    .filter(d => d.subLayer === 'leaf')
    .flatMap((d, i) => [
      `  neighbor ${roleIp('10.255.2.1', RoleSlot.LeafLoopback, i)} peer group LEAF-PEER`,
      `  neighbor ${roleIp('10.255.2.1', RoleSlot.LeafLoopback, i)} remote-as ${65000 + Math.floor(i / 2) + 1}`,
      `  neighbor ${roleIp('10.255.2.1', RoleSlot.LeafLoopback, i)} description ${d.hostname || `LEAF-${i + 1}`}`,
    ])
    .join('\n')
  const spineLeafPeerBlock = spineLeafPeers || '  ! No leaves in fabric — add: neighbor <leaf-lo0> peer group LEAF-PEER / remote-as <leaf-asn>'

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : DC Spine
! OS     : Arista EOS
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

hostname ${dev.hostname}
!
${eosMgmtBlock()}
!
! ── ROUTING: IS-IS underlay (single protocol — no OSPF) ─────────────────────
! EOS defaults to L2-only — without ip routing the box will not forward (Y1).
ip routing
ip routing vrf MGMT
service routing protocols model multi-agent
!
router isis UNDERLAY
  net 49.0001.${isisNet}.00
  is-type level-2
  address-family ipv4 unicast
    maximum-paths 64
    fast-reroute ti-lfa
${aristaIsisIpv6AddressFamily(ipv6Underlay)}!
! ── LOOPBACK ────────────────────────────────────────────────────────────────
interface Loopback0
  description ROUTER-ID / BGP SOURCE
  ip address ${routerId}/32${aristaIpv6LoopbackLines(routerIdV6, ipv6Underlay)}
  isis enable UNDERLAY
  isis passive
!
! ── DOWNLINK INTERFACES (topology-driven from BOM port-math) ────────────────
${fabricLinks}
${fwHandoffBlock}
!
! ── BGP / EVPN OVERLAY ───────────────────────────────────────────────────────
router bgp ${asn}
  router-id ${routerId}
  no bgp default ipv4-unicast
  distance bgp 20 200 200
  maximum-paths 64
  graceful-restart
  !
  ! eBGP EVPN spine — flat EOS peer-group syntax; per-leaf remote-as (unique
  ! leaf ASN). No route-reflector-client (RR is iBGP-only).
  neighbor LEAF-PEER peer group
  neighbor LEAF-PEER update-source Loopback0
  neighbor LEAF-PEER bfd
  neighbor LEAF-PEER ebgp-multihop 3
  neighbor LEAF-PEER send-community extended
  neighbor LEAF-PEER maximum-routes 12000
  ! ── Leaf eBGP peers (auto-generated from the fabric) ──────────────────────
${spineLeafPeerBlock}
  !
  address-family ipv4
    neighbor LEAF-PEER activate
  address-family evpn
    neighbor LEAF-PEER activate
    ! The spine is NOT a VTEP: it must re-advertise EVPN routes with the
    ! ORIGINATING leaf's VTEP as next-hop. Without this an eBGP spine rewrites
    ! next-hop to its own Loopback0 and every VXLAN tunnel black-holes (Z1 —
    ! parity with the NX-OS NH-UNCHANGED route-map from Y1).
    neighbor LEAF-PEER next-hop-unchanged
!
${qos}
!
${aristaTelemetryBlock()}
!
! ── BANNER ───────────────────────────────────────────────────────────────────
banner login
*******************************************************************************
*  ${dev.hostname} — Authorized access only.                               *
*******************************************************************************
EOF
`
}

function aristaLeafConfig(dev: BOMDevice, idx: number, isGpu: boolean, allDevices: BOMDevice[] = [], protoFeatures: string[] = [], isMultisite = false, appTypes: AppType[] = []): string {
  const storage = appTypes.includes('storage')
  idx = roleIndex(dev, allDevices, idx)
  const segs = overlaySegments(appTypes)
  const { pairId, isPrimary, peerHostname, domainId } = haPairInfo(dev, idx, allDevices)
  // EOS/AVD practice: an MLAG pair shares ONE ASN (Y4/A-M2) — with per-device
  // ASNs the shared anycast VTEP is advertised from two different AS numbers
  // and the pair cannot run the required peer-link iBGP session.
  const leafAsn  = 65000 + pairId
  const routerId = roleIp('10.255.2.1', RoleSlot.LeafLoopback, idx)
  // EOS MLAG + EVPN: BOTH pair members share ONE Loopback1 VTEP IP (anycast
  // VTEP) — with unique VTEPs the pair appears as two separate VTEPs and
  // multihomed traffic is black-holed/duplicated (X7 / audit A-M4).
  const vtepIp   = roleIp('10.254.0.1', RoleSlot.Vtep, pairId - 1)
  // Deterministic MLAG peer /31 on Vlan4094 (primary .0, secondary .1).
  const mlagLocalIp = ipAdd('10.253.1.0', (pairId - 1) * 2 + (isPrimary ? 0 : 1))
  const mlagPeerIp  = ipAdd('10.253.1.0', (pairId - 1) * 2 + (isPrimary ? 1 : 0))
  // Peer-link members: leftover dedicated uplink ports when the SKU has a
  // dedicated range, else the two ports just below the fabric uplinks.
  const [plIf1, plIf2] = peerLinkPorts(dev)
  // Valid 12-hex system-id (padStart); the old `000${idx+101}` overflowed to
  // 13/14 digits and EOS rejected the NET, so the underlay never started.
  const isisNet  = `0102.5500.${String(idx + 1).padStart(4, '0')}`
  const ipv6Underlay = protoFeatures.includes('IPv6 Dual-Stack')
  const routerIdV6 = `fd00:255:2::${idx + 1}`
  const qos      = isGpu ? aristaGpuQoS(dev, storage, allDevices) : ''
  const fabricLinks = renderAristaFabricLinks('leaf', dev, allDevices, ipv6Underlay)
  // Real spine peers from the fabric (spine lo0 10.255.1.(i+1), ASN 65000).
  // Host/server ports: the access block below the uplinks + peer-link members
  // (a border leaf gives up its top ports to the firewall handoffs — Z3).
  const hostPortMax = leafHostPortMax(dev, allDevices)
  // Z3 — north-south handoff on the border leaves, inside TENANT-A.
  const fwLinks = fwHandoffPlan(dev, allDevices, 'border-leaf')
  const fwSegs = fwHandoffSegments(fwLinks)
  const fwHandoffBlock = fwLinks.length ? `
! ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster; the inside
!    address floats between the units, so the leaf routes on an SVI) ─────────
${fwSegs.map(g => `vlan ${g.vlan}
   name FW-TRANSIT-${g.cluster + 1}`).join('\n')}
!
${fwLinks.map(x => `interface ${x.name}
  description FW-HANDOFF: ${x.fw.hostname}
  switchport mode access
  switchport access vlan ${x.vlan}
  spanning-tree portfast
  mtu 9214
  no shutdown`).join('\n!\n')}
!
${fwSegs.map(g => `interface Vlan${g.vlan}
  description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
  vrf TENANT-A
  mtu 9214
  ip address ${g.ip}/${FW_HANDOFF_PREFIX}
  no shutdown`).join('\n!\n')}
!
${fwSegs.map(g => `ip route vrf TENANT-A 0.0.0.0/0 ${g.fwIp}`).join('\n')}
!` : ''
  // Border leaf injects the perimeter default into EVPN as a type-5 route so
  // the rest of the fabric has a north-south path (Z3).
  const tenantDefaultOriginate = fwLinks.length ? `
    ! Border leaf: originate the perimeter default into the tenant VRF.
    redistribute static
    network 0.0.0.0/0` : ''
  // Only the spines this leaf actually links to (Z1 — see nxosLeafConfig).
  const linkedSpines = new Set(closFabricLinks('leaf', dev, allDevices).map(l => l.peerHostname))
  const leafSpinePeers = allDevices
    .filter(d => d.subLayer === 'spine')
    .map((d, i) => ({ d, i }))
    .filter(x => linkedSpines.size === 0 || linkedSpines.has(x.d.hostname))
    .map(x => `  neighbor ${roleIp('10.255.1.1', RoleSlot.SpineLoopback, x.i)} peer group SPINE-PEER`)
    .join('\n')
  const leafSpinePeerBlock = leafSpinePeers || '  ! No spines in fabric — add: neighbor <spine-lo0> peer group SPINE-PEER'
  // Site-local MAC-VRF RT uses the fabric (spine) ASN so all leaves in the
  // site share it; the DCI RT is the cross-site stretched namespace (A7).
  const dciL2RtLines = (vni: number) => isMultisite ? `
    route-target import evpn ${DCI_RT_ASN}:${vni}
    route-target export evpn ${DCI_RT_ASN}:${vni}` : ''
  const dciL3RtLines = isMultisite ? `
    route-target import evpn ${DCI_RT_ASN}:50000
    route-target export evpn ${DCI_RT_ASN}:50000` : ''

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : DC Leaf (VTEP)
! OS     : Arista EOS
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

hostname ${dev.hostname}
!
service routing protocols model multi-agent
!
${eosMgmtBlock()}
!
! EOS defaults to L2-only — without ip routing the box will not forward (Y1).
ip routing
ip routing vrf MGMT
!
! ── IS-IS UNDERLAY (single protocol) ────────────────────────────────────────
router isis UNDERLAY
  net 49.0001.${isisNet}.00
  is-type level-2
  address-family ipv4 unicast
    maximum-paths 64
${aristaIsisIpv6AddressFamily(ipv6Underlay)}!
interface Loopback0
  ip address ${routerId}/32${aristaIpv6LoopbackLines(routerIdV6, ipv6Underlay)}
  isis enable UNDERLAY
  isis passive
!
interface Loopback1
  description VTEP SOURCE
  ip address ${vtepIp}/32
  isis enable UNDERLAY
  isis passive
!
! ── UPLINKS to spines (topology-driven from BOM port-math) ──────────────────
${fabricLinks}
!
! ── VLANs (tenant L2 domains — mapped to VNIs on Vxlan1) ────────────────────
! No trunk group here: EOS prunes a VLAN that HAS a trunk group off every trunk
! outside that group. Only the peering VLAN 4094 belongs in MLAG_PEER; tenant
! VLANs cross the peer-link and the server trunks because they carry no group.
${segs.map(g => `vlan ${g.vlan}
  name ${g.name}`).join('\n')}
!
! ── SERVER / HOST PORTS (Z1 — the tenant VLAN had no member ports) ───────────
interface ${aristaIf(dev, `1-${hostPortMax}`)}
  description SERVER-ACCESS (tenant VLAN 10${segs.length > 1 ? ' untagged, storage VLANs tagged' : ''})
${segs.length > 1 ? `  switchport mode trunk
  switchport trunk native vlan ${segs[0].vlan}
  switchport trunk allowed vlan ${segs.map(g => g.vlan).join(',')}` : `  switchport mode access
  switchport access vlan 10`}
  spanning-tree portfast
  spanning-tree bpduguard enable
  mtu 9214
  no shutdown
!${fwHandoffBlock}
! ── BGP / EVPN ───────────────────────────────────────────────────────────────
router bgp ${leafAsn}
  router-id ${routerId}
  no bgp default ipv4-unicast
  maximum-paths 64 ecmp 64
  !
  ! eBGP EVPN leaf — flat EOS peer-group syntax; all spines share ASN 65000.
  neighbor SPINE-PEER peer group
  neighbor SPINE-PEER remote-as 65000
  neighbor SPINE-PEER update-source Loopback0
  neighbor SPINE-PEER bfd
  neighbor SPINE-PEER ebgp-multihop 3
  neighbor SPINE-PEER send-community extended
  neighbor SPINE-PEER maximum-routes 12000
  ! ── Spine eBGP peers (auto-generated from the fabric) ─────────────────────
${leafSpinePeerBlock}
  !
  ! MLAG peer-link iBGP (Y4/A-M2): if one member loses all uplinks, routes
  ! still reach it across Vlan4094 through its pair peer.
  neighbor MLAG-PEER peer group
  neighbor MLAG-PEER remote-as ${leafAsn}
  neighbor MLAG-PEER next-hop-self
  neighbor ${mlagPeerIp} peer group MLAG-PEER
  neighbor ${mlagPeerIp} description ${peerHostname}
  !
  address-family ipv4
    neighbor SPINE-PEER activate
    neighbor MLAG-PEER activate
    ! Z5b/A3-5: both loopbacks are already advertised by IS-IS (each carries
    ! isis enable UNDERLAY). Re-originating them into BGP makes every overlay
    ! next-hop resolve through a BGP route — a recursive next-hop that EOS
    ! will not install, so the VXLAN tunnels never come up.
  address-family evpn
    neighbor SPINE-PEER activate
  !
${segs.map(g => `  vlan ${g.vlan}
    rd ${routerId}:${g.l2vni}
    route-target both ${g.rt}${dciL2RtLines(g.l2vni)}
    redistribute learned
  !`).join('\n')}
  vrf TENANT-A
    rd ${routerId}:50000
    route-target import evpn 65000:50000
    route-target export evpn 65000:50000${dciL3RtLines}
    redistribute connected${tenantDefaultOriginate}
!
! ── TENANT VRF / ANYCAST GATEWAY (Y4/A-M1 — parity with NX-OS X1) ───────────
vrf instance TENANT-A
ip routing vrf TENANT-A
!
ip virtual-router mac-address 00:1c:73:00:00:99
!
${segs.map(g => `interface Vlan${g.vlan}
  description ${g.name} ANYCAST-GW
  mtu 9214
  vrf TENANT-A
  ip address virtual ${g.gw}/24
!`).join('\n')}
! ── VXLAN ────────────────────────────────────────────────────────────────────
interface Vxlan1
  description VTEP
  vxlan source-interface Loopback1
  vxlan udp-port 4789
${segs.map(g => `  vxlan vlan ${g.vlan} vni ${g.l2vni}`).join('\n')}
  vxlan vrf TENANT-A vni 50000
  vxlan learn-restrict any
!
! ── MLAG (HA pair with ${peerHostname}) ─────────────────────────────────────
vlan 4094
  name MLAG_PEER
  trunk group MLAG_PEER
!
interface Vlan4094
  description MLAG_PEER_L3_PEERING
  no autostate
  ip address ${mlagLocalIp}/31
!
interface Port-Channel${pairId}00
  description MLAG_PEER_LINK to ${peerHostname}
  switchport mode trunk
  switchport trunk group MLAG_PEER
!
interface ${plIf1}
  description MLAG_PEER_LINK member 1 to ${peerHostname}
  channel-group ${pairId}00 mode active
!
interface ${plIf2}
  description MLAG_PEER_LINK member 2 to ${peerHostname}
  channel-group ${pairId}00 mode active
!
mlag configuration
  domain-id ${domainId}MLAG${pairId}
  local-interface Vlan4094
  peer-address ${mlagPeerIp}
  peer-link Port-Channel${pairId}00
  reload-delay mlag 300
  reload-delay non-mlag 330
!
${qos}
!
${aristaTelemetryBlock()}`
}

function aristaTelemetryBlock(): string {
  return `! ── TELEMETRY (gNMI streaming + eAPI) ───────────────────────────────────────
management api gnmi
  transport grpc default
    port 6030
  provider eos-native
!
management api http-commands
  protocol https port 443
  no shutdown
  vrf MGMT
    no shutdown
!
daemon TerminAttr
  exec /usr/bin/TerminAttr -ingestgrpcurl=<CHANGE-ME-telemetry-collector-ip>:9910 -smashexcludes=ale,flexCounter,hardware,kni,pulse,strata -ingestexclude=/Sysdb/cell/1/agent,/Sysdb/cell/2/agent -taillogs
  no shutdown`
}

/**
 * Arista EOS GPU/RoCEv2 lossless QoS (AM7). The previous block was mostly not
 * EOS: `interface profile`, `pfc enable`, `pfc mode on`, `pfc priority N
 * no-drop` and `pfc pause disable` are not EOS commands, and it put ECN on
 * tx-queue 0 (lossy) while the RDMA queue got none — so DCQCN never saw a
 * congestion mark for RoCE traffic. Real EOS: a `qos profile` carrying
 * `priority-flow-control` and per-queue `random-detect ecn`, applied to ports
 * with `service-profile`.
 */
function aristaGpuQoS(dev: BOMDevice, storage = false, allDevices: BOMDevice[] = []): string {
  const ports = qosPortMax(dev, allDevices)
  const markTcp = storage && dev.subLayer === 'leaf'
  return `! ── QoS — GPU/RoCEv2 lossless fabric (PFC + ECN/DCQCN) ─────────────────────
!   DSCP 26 (RoCEv2 data) → TC3 → PFC priority 3, no-drop, ECN-marked
!   DSCP 48 (CNP)         → TC6 → strict priority
qos map dscp 26 to traffic-class 3
qos map dscp 48 to traffic-class 6
${storage ? `! iSCSI and NVMe/TCP → TC5: guaranteed share + ECN, no PFC
qos map dscp ${FABRIC_QOS.storageTcpDscp} to traffic-class 5
` : ''}!
${markTcp ? `! The leaf marks TCP storage at the edge; the spines then match on DSCP.
${storageAcl('ACL-STORAGE-TCP')}
!
class-map type qos match-any CM-STORAGE-TCP
   match ip access-group ACL-STORAGE-TCP
!
policy-map type quality-of-service PM-STORAGE-MARK
   class CM-STORAGE-TCP
      set dscp ${FABRIC_QOS.storageTcpDscp}
      set traffic-class 5
!
` : ''}qos profile GPU-LOSSLESS
   qos trust dscp
   priority-flow-control on
   priority-flow-control priority 3 no-drop
   priority-flow-control pause watchdog
   tx-queue 3
      bandwidth percent 60
      random-detect ecn minimum-threshold 150 kbytes maximum-threshold 3000 kbytes max-mark-probability 10
${storage ? `   tx-queue 5
      bandwidth percent 20
      random-detect ecn minimum-threshold 150 kbytes maximum-threshold 3000 kbytes max-mark-probability 10
` : ''}   tx-queue 6
      priority strict
!
priority-flow-control pause watchdog default timeout 0.2
!
interface ${aristaIf(dev, 1)}-${ports}
   service-profile GPU-LOSSLESS${markTcp ? '\n   service-policy type qos input PM-STORAGE-MARK' : ''}`
}

/**
 * Management port by platform. Every Junos config used fxp0, which exists on
 * MX and SRX only: QFX and EX4650 have em0, other EX me0, and Junos OS Evolved
 * switches (QFX5130 and later) re0:mgmt-0.
 */
export function junosMgmtIf(model: string): string {
  if (/QFX5(?:13|22|23|24|7)/i.test(model)) return 're0:mgmt-0'
  if (/QFX|EX46/i.test(model)) return 'em0'
  if (/\bEX\d/i.test(model)) return 'me0'
  return 'fxp0'
}

// ── Juniper QFX ───────────────────────────────────────────────────────────────

// Junos RoCEv2 / DCB lossless block for GPU/AI fabrics — PFC on the RDMA
// no-loss forwarding class (priority 3 / DSCP 26), ECN via WRED drop-profile,
// and a guaranteed-bandwidth scheduler. Mirrors the NX-OS/Arista lossless
// intent so a Juniper GPU fabric passes validator V-09 and is deployable.
function juniperRoceBlock(storage = false, leaf = false): string {
  const ports = leaf ? ['et-*', 'xe-*'] : ['et-*']
  return `
!
# ── RoCEv2 / DCB lossless fabric (PFC pri-3 no-drop · ECN · DCQCN) ──────────
# 'import default' keeps CS6 (IS-IS, BGP, CNP) in network-control: a custom
# classifier without it sends every unlisted code point to best-effort.
set class-of-service forwarding-classes class RDMA queue-num 3 no-loss
set class-of-service classifiers dscp RDMA-DSCP import default
set class-of-service classifiers dscp RDMA-DSCP forwarding-class RDMA loss-priority low code-points 011010
set class-of-service congestion-notification-profile RDMA-PFC input dscp code-point 011010 pfc
set class-of-service drop-profiles ECN-WRED interpolate fill-level [ 70 90 ] drop-probability [ 0 100 ]
set class-of-service schedulers RDMA-SCHED transmit-rate percent 60
set class-of-service schedulers RDMA-SCHED explicit-congestion-notification
set class-of-service schedulers RDMA-SCHED drop-profile-map loss-priority low protocol any drop-profile ECN-WRED
set class-of-service schedulers NC-SCHED priority strict-high
set class-of-service schedulers BE-SCHED transmit-rate percent ${storage ? 20 : 40}
set class-of-service scheduler-maps RDMA-MAP forwarding-class RDMA scheduler RDMA-SCHED
set class-of-service scheduler-maps RDMA-MAP forwarding-class network-control scheduler NC-SCHED
set class-of-service scheduler-maps RDMA-MAP forwarding-class best-effort scheduler BE-SCHED
${storage ? `# NVMe/RoCE shares the RDMA class. iSCSI and NVMe/TCP get a guaranteed share and
# ECN, not PFC — storage hosts must mark them AF21 (DSCP ${FABRIC_QOS.storageTcpDscp}).
set class-of-service forwarding-classes class STORAGE-TCP queue-num 5
set class-of-service classifiers dscp RDMA-DSCP forwarding-class STORAGE-TCP loss-priority low code-points ${FABRIC_QOS.storageTcpDscp.toString(2).padStart(6, '0')}
set class-of-service schedulers STORAGE-SCHED transmit-rate percent 20
set class-of-service schedulers STORAGE-SCHED explicit-congestion-notification
set class-of-service schedulers STORAGE-SCHED drop-profile-map loss-priority low protocol any drop-profile ECN-WRED
set class-of-service scheduler-maps RDMA-MAP forwarding-class STORAGE-TCP scheduler STORAGE-SCHED
` : ''}${ports.map(p => `set class-of-service interfaces ${p} unit 0 classifiers dscp RDMA-DSCP
set class-of-service interfaces ${p} congestion-notification-profile RDMA-PFC
set class-of-service interfaces ${p} scheduler-map RDMA-MAP`).join('\n')}
`
}

// Juniper QFX spine — IS-IS underlay + eBGP EVPN route-reflection to leaves.
// A spine is NOT a VTEP: no switch-options vtep-source / vrf-target here.
function juniperSpineConfig(dev: BOMDevice, idx: number, protoFeatures: string[] = [], needsRoce = false, allDevices: BOMDevice[] = [], storage = false): string {
  idx = roleIndex(dev, allDevices, idx)
  const lo0ip = roleIp('10.255.1.1', RoleSlot.SpineLoopback, idx)
  const isoNet = `49.0001.0101.0255.${String(idx + 1).padStart(4, '0')}.00`
  const roceBlock = needsRoce ? juniperRoceBlock(storage) : ''
  const fabricLinks = renderJuniperFabricLinks('spine', dev, allDevices)
  // Real eBGP leaf peers from the fabric (leaf lo0 10.255.2.(i+1), ASN 65001+i).
  const leafNeighborLines = allDevices
    .filter(d => d.subLayer === 'leaf')
    .map((_d, i) => `set protocols bgp group LEAVES neighbor ${roleIp('10.255.2.1', RoleSlot.LeafLoopback, i)} peer-as ${65001 + i}`)
    .join('\n')
  const spineLeafNeighbors = leafNeighborLines || 'set protocols bgp group LEAVES neighbor <CHANGE-ME-leaf-lo0> peer-as <CHANGE-ME-leaf-asn>'
  const ipv6 = protoFeatures.includes('IPv6 Dual-Stack')
  const v6Block = ipv6 ? `
!
# ── IPv6 dual-stack underlay (IS-IS multi-topology) ────────────────────────
set interfaces lo0 unit 0 family inet6 address <CHANGE-ME-lo0-v6>/128
set interfaces et-0/0/0 unit 0 family inet6 address <CHANGE-ME-fabric-v6-a>/127
set interfaces et-0/0/1 unit 0 family inet6 address <CHANGE-ME-fabric-v6-b>/127
set protocols isis topologies ipv6-unicast
` : ''

  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : DC Spine (EVPN route-reflector / underlay)
# OS     : Juniper Junos (QFX)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

set system host-name ${dev.hostname}
set system domain-name <CHANGE-ME-domain.example.com>
set system name-server <CHANGE-ME-dns-ip>
set system login user admin class super-user authentication encrypted-password "<CHANGE-ME-admin-password>"
set system services ssh root-login deny
set system services ssh protocol-version v2
set system services netconf ssh
!
# ── AAA (single block — no duplication) ────────────────────────────────────
set system authentication-order [ tacplus password ]
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> secret "<CHANGE-ME-tacacs-key>"
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> single-connection
!
set system syslog host <CHANGE-ME-syslog-ip> any info
set system ntp server <CHANGE-ME-ntp-primary> prefer
set system ntp server <CHANGE-ME-ntp-secondary>
!
# ── MANAGEMENT ──────────────────────────────────────────────────────────────
set interfaces ${junosMgmtIf(dev.model)} unit 0 description "OOB-MANAGEMENT"
set interfaces ${junosMgmtIf(dev.model)} unit 0 family inet address <CHANGE-ME-mgmt-ip>/24
# Z5b/J3-4: the OOB default used to sit in inet.0 — a DATA-PLANE default route
# pointed out the management port, so any unresolved production traffic was
# sent to the OOB network. The management-instance knob puts ${junosMgmtIf(dev.model)} and its
# default route in the dedicated mgmt_junos routing instance instead.
set system management-instance
set routing-instances mgmt_junos routing-options static route 0.0.0.0/0 next-hop <CHANGE-ME-oob-gateway>
!
# ── LOOPBACK (family iso carries the IS-IS NET / system-id) ─────────────────
set interfaces lo0 unit 0 description "ROUTER-ID/BGP/ISIS-SOURCE"
set interfaces lo0 unit 0 family inet address ${lo0ip}/32
set interfaces lo0 unit 0 family iso address ${isoNet}
!
# ── FABRIC DOWNLINKS (topology-driven from the BOM — family inet /31 +
# family iso on every link; the underlay carried no IPv4 before, Y5/J-C1) ────
${fabricLinks}
!
# ── UNDERLAY: IS-IS only (no OSPF) ───────────────────────────────────────────
set protocols isis interface lo0.0 passive
set protocols isis level 1 disable
set protocols isis level 2 authentication-type md5
set protocols isis level 2 authentication-key "<CHANGE-ME-isis-auth-key>"
set protocols isis export LOOPBACKS-TO-ISIS
!
# ── BGP / EVPN (spine peers DOWN to leaves; multipath; not a VTEP) ──────────
set routing-options autonomous-system 65000
set protocols bgp group LEAVES type external
set protocols bgp group LEAVES local-address ${lo0ip}
set protocols bgp group LEAVES multihop ttl 3
# The spine is NOT a VTEP: no-nexthop-change preserves the originating leaf's
# VTEP as the EVPN next-hop. Without it the spine rewrites next-hop to its own
# lo0 and every VXLAN tunnel black-holes (Z1 — parity with NX-OS Y1).
set protocols bgp group LEAVES multihop no-nexthop-change
set protocols bgp group LEAVES multipath
set protocols bgp group LEAVES family evpn signaling
set protocols bgp group LEAVES family inet unicast
set protocols bgp group LEAVES export LOOPBACKS-TO-BGP
set protocols bgp group LEAVES bfd-liveness-detection minimum-interval 300 multiplier 3
# ── Leaf eBGP peers (auto-generated from the fabric; peer-as = leaf ASN) ────
${spineLeafNeighbors}
!
# ── POLICY ───────────────────────────────────────────────────────────────────
set policy-options policy-statement LOOPBACKS-TO-ISIS term 1 from interface lo0.0
set policy-options policy-statement LOOPBACKS-TO-ISIS term 1 then accept
set policy-options policy-statement LOOPBACKS-TO-BGP  term 1 from interface lo0.0
set policy-options policy-statement LOOPBACKS-TO-BGP  term 1 then accept
${v6Block}${roceBlock}`.replace(/^!$/gm, '#')
}

function juniperLeafConfig(dev: BOMDevice, idx: number, isMultisite = false, protoFeatures: string[] = [], needsRoce = false, appTypes: AppType[] = [], allDevices: BOMDevice[] = []): string {
  idx = roleIndex(dev, allDevices, idx)
  const segs = overlaySegments(appTypes)
  const leafAsn = 65001 + idx
  const isoNet  = `49.0001.0102.5500.${String(idx + 1).padStart(4, '0')}.00`
  // Real spine peers from the fabric (spine lo0 10.255.1.(i+1), ASN 65000).
  // Only the spines this leaf actually links to (Z1 — see nxosLeafConfig).
  const linkedSpineSet = new Set(closFabricLinks('leaf', dev, allDevices).map(l => l.peerHostname))
  const spineNeighborLines = allDevices
    .filter(d => d.subLayer === 'spine')
    .map((d, i) => ({ d, i }))
    .filter(x => linkedSpineSet.size === 0 || linkedSpineSet.has(x.d.hostname))
    .map(x => `set protocols bgp group SPINE-RR neighbor ${roleIp('10.255.1.1', RoleSlot.SpineLoopback, x.i)} peer-as 65000`)
    .join('\n')
  const leafSpineNeighbors = spineNeighborLines || 'set protocols bgp group SPINE-RR neighbor <CHANGE-ME-spine-lo0> peer-as 65000'
  const fabricLinks = renderJuniperFabricLinks('leaf', dev, allDevices)
  // Z3 — north-south handoff on the border leaves, inside the TENANT-A vrf,
  // with the perimeter default originated into EVPN as a type-5 route. It used
  // to hang off the spines, which carry no tenant VRF at all.
  const { pairId: esiPair, peerHostname: esiPeer } = haPairInfo(dev, idx, allDevices)
  const jHostMax = leafHostPortMax(dev, allDevices)
  const fwLinks = fwHandoffPlan(dev, allDevices, 'border-leaf')
  const fwSegs = fwHandoffSegments(fwLinks)
  const fwHandoffBlock = fwLinks.length ? `#
# ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster — the inside
#    address floats between the units, so the leaf routes on an IRB) ────────
${fwSegs.flatMap(g => [
  `set vlans FW-TRANSIT-${g.cluster + 1} vlan-id ${g.vlan}`,
  `set vlans FW-TRANSIT-${g.cluster + 1} l3-interface irb.${g.vlan}`,
  `set interfaces irb unit ${g.vlan} family inet address ${g.ip}/${FW_HANDOFF_PREFIX}`,
  `set routing-instances TENANT-A interface irb.${g.vlan}`,
  `set routing-instances TENANT-A routing-options static route 0.0.0.0/0 next-hop ${g.fwIp}`,
]).join('\n')}
${fwLinks.flatMap(x => [
  `set interfaces ${x.name} description "FW-HANDOFF: ${x.fw.hostname}"`,
  `set interfaces ${x.name} unit 0 family ethernet-switching interface-mode access`,
  `set interfaces ${x.name} unit 0 family ethernet-switching vlan members FW-TRANSIT-${x.cluster + 1}`,
]).join('\n')}
set policy-options policy-statement ORIGINATE-DEFAULT from route-filter 0.0.0.0/0 exact
set policy-options policy-statement ORIGINATE-DEFAULT then accept
set routing-instances TENANT-A protocols evpn ip-prefix-routes export ORIGINATE-DEFAULT
` : ''
  const ipv6 = protoFeatures.includes('IPv6 Dual-Stack')
  const roceBlock = needsRoce ? juniperRoceBlock(appTypes.includes('storage'), true) : ''
  const v6Block = ipv6 ? `
!
# ── IPv6 dual-stack underlay (IS-IS multi-topology) ────────────────────────
set interfaces lo0 unit 0 family inet6 address <CHANGE-ME-lo0-v6>/128
set interfaces et-0/0/48 unit 0 family inet6 address <CHANGE-ME-fabric-v6-a>/127
set interfaces et-0/0/49 unit 0 family inet6 address <CHANGE-ME-fabric-v6-b>/127
set protocols isis topologies ipv6-unicast
` : ''
  const lo0ip   = roleIp('10.255.2.1', RoleSlot.LeafLoopback, idx)
  // Multisite DCI: site-local VNIs use the auto/site RT; VNIs stretched across
  // sites additionally carry the shared ${DCI_RT_ASN}:<vni> RT so only those
  // VNIs are leaked over the DCI (mirrors the NX-OS/Arista A7 behavior).
  const dciBlock = isMultisite ? `
!
# ── Multisite DCI: L2VNIs carry ${DCI_RT_ASN}:<vni> (vni-options above) ──────
# AN5: TENANT-A carries BOTH the site L3 RT and the stretched DCI RT. Junos
# takes one vrf-target, so two RTs need import/export policies. This block
# used to set a DCI RT on a routing-instance EVPN-L3 that did not exist, plus
# a 'switch-options vrf-target auto' that contradicted the explicit target
# below — and auto RTs derive from the local AS, which differs per leaf pair.
set policy-options community RT-SITE-L3 members target:65000:50000
set policy-options community RT-DCI-L3 members target:${DCI_RT_ASN}:50000
set policy-options policy-statement TENANT-A-EXPORT term 1 then community add RT-SITE-L3
set policy-options policy-statement TENANT-A-EXPORT term 1 then community add RT-DCI-L3
set policy-options policy-statement TENANT-A-EXPORT term 1 then accept
set policy-options policy-statement TENANT-A-IMPORT term 1 from community [ RT-SITE-L3 RT-DCI-L3 ]
set policy-options policy-statement TENANT-A-IMPORT term 1 then accept
set routing-instances TENANT-A vrf-import TENANT-A-IMPORT
set routing-instances TENANT-A vrf-export TENANT-A-EXPORT
` : ''

  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : DC Leaf (ToR / VTEP)
# OS     : Juniper Junos (QFX)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

set system host-name ${dev.hostname}
set system domain-name <CHANGE-ME-domain.example.com>
set system name-server <CHANGE-ME-dns-ip>
set system login user admin class super-user authentication encrypted-password "<CHANGE-ME-admin-password>"
set system services ssh root-login deny
set system services ssh protocol-version v2
set system services netconf ssh
!
# ── AAA (single block — no duplication) ────────────────────────────────────
set system authentication-order [ tacplus password ]
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> secret "<CHANGE-ME-tacacs-key>"
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> single-connection
set system tacplus-server <CHANGE-ME-tacacs-secondary-ip> secret "<CHANGE-ME-tacacs-key>"
!
set system syslog host <CHANGE-ME-syslog-ip> any info
set system ntp server <CHANGE-ME-ntp-primary> prefer
set system ntp server <CHANGE-ME-ntp-secondary>
!
# ── MANAGEMENT ──────────────────────────────────────────────────────────────
set interfaces ${junosMgmtIf(dev.model)} unit 0 description "OOB-MANAGEMENT"
set interfaces ${junosMgmtIf(dev.model)} unit 0 family inet address <CHANGE-ME-mgmt-ip>/24
# Z5b/J3-4: the OOB default used to sit in inet.0 — a DATA-PLANE default route
# pointed out the management port, so any unresolved production traffic was
# sent to the OOB network. The management-instance knob puts ${junosMgmtIf(dev.model)} and its
# default route in the dedicated mgmt_junos routing instance instead.
set system management-instance
set routing-instances mgmt_junos routing-options static route 0.0.0.0/0 next-hop <CHANGE-ME-oob-gateway>
!
# ── LOOPBACK (family iso carries the IS-IS NET / system-id) ─────────────────
set interfaces lo0 unit 0 description "ROUTER-ID/BGP/ISIS-SOURCE"
set interfaces lo0 unit 0 family inet address ${lo0ip}/32
set interfaces lo0 unit 0 family iso address ${isoNet}
!
# ── FABRIC UPLINKS (topology-driven from the BOM — family inet /31 +
# family iso on every link; the underlay carried no IPv4 before, Y5/J-C1) ────
${fabricLinks}
!
# ── UNDERLAY: IS-IS only (no OSPF) ───────────────────────────────────────────
set protocols isis interface lo0.0 passive
set protocols isis level 1 disable
set protocols isis level 2 authentication-type md5
set protocols isis level 2 authentication-key "<CHANGE-ME-isis-auth-key>"
set protocols isis export LOOPBACKS-TO-ISIS
!
# ── BGP / EVPN (eBGP over loopback needs local-address + multihop) ──────────
set routing-options autonomous-system ${leafAsn}
set protocols bgp group SPINE-RR type external
set protocols bgp group SPINE-RR local-address ${lo0ip}
set protocols bgp group SPINE-RR multihop ttl 3
${leafSpineNeighbors}
set protocols bgp group SPINE-RR multipath
set protocols bgp group SPINE-RR export LOOPBACKS-TO-BGP
set protocols bgp group SPINE-RR family evpn signaling
set protocols bgp group SPINE-RR family inet unicast
set protocols bgp group SPINE-RR bfd-liveness-detection minimum-interval 300 multiplier 3
!
# ── EVPN / VXLAN ─────────────────────────────────────────────────────────────
${segs.map(g => `set vlans V${g.vlan} vlan-id ${g.vlan}
set vlans V${g.vlan} description "${g.name}"
set vlans V${g.vlan} vxlan vni ${g.l2vni}
set vlans V${g.vlan} l3-interface irb.${g.vlan}`).join('\n')}
#
# ── SERVER / HOST PORTS + IRB ANYCAST GATEWAY (Z1 — Juniper was the only
# vendor with no tenant gateway and no access ports; NX-OS got this in X1,
# Arista in Y4) ──────────────────────────────────────────────────────────────
# AP4: the whole host block is configured (it was one port and a "repeat"
# comment). The block's last port is the ESI-LAG member below.
${jHostMax >= 2 ? `set interfaces interface-range SERVER-ACCESS member-range ${leafHostPort(dev, 1)} to ${leafHostPort(dev, jHostMax - 1)}
set interfaces interface-range SERVER-ACCESS description "SERVER-ACCESS (tenant VLAN 10)"
${segs.length > 1 ? `set interfaces interface-range SERVER-ACCESS native-vlan-id ${segs[0].vlan}
` : ''}set interfaces interface-range SERVER-ACCESS unit 0 family ethernet-switching interface-mode ${segs.length > 1 ? 'trunk' : 'access'}
${segs.map(g => `set interfaces interface-range SERVER-ACCESS unit 0 family ethernet-switching vlan members V${g.vlan}`).join('\n')}` : '# No single-homed server ports on this leaf'}
#
# ── ESI-LAG: DUAL-HOMED SERVERS (J3-3) ──────────────────────────────────────
# Junos EVPN multihomes a server with an ESI-LAG, NOT a peer-link — that is
# why this leaf has no MLAG. Both members of the pair (with ${esiPeer}) must
# advertise the SAME ESI and the SAME LACP system-id, or the server sees two
# independent links instead of one bundle and half its traffic is dropped.
set interfaces ${leafHostPort(dev, jHostMax)} ether-options 802.3ad ae0
set interfaces ae0 description "ESI-LAG to dual-homed server (pair ${esiPair})"
set interfaces ae0 esi 00:00:00:00:00:00:00:00:${String(esiPair).padStart(2, '0')}:01
set interfaces ae0 esi all-active
set interfaces ae0 aggregated-ether-options lacp active
set interfaces ae0 aggregated-ether-options lacp system-id 00:00:5e:00:53:${String(esiPair).padStart(2, '0')}
set interfaces ae0 unit 0 family ethernet-switching interface-mode trunk
${segs.length > 1 ? `set interfaces ae0 native-vlan-id ${segs[0].vlan}
` : ''}${segs.map(g => `set interfaces ae0 unit 0 family ethernet-switching vlan members V${g.vlan}`).join('\n')}
set chassis aggregated-devices ethernet device-count 8
${segs.map(g => `set interfaces irb unit ${g.vlan} family inet mtu 9000
set interfaces irb unit ${g.vlan} family inet address ${g.ownIp}/24 virtual-gateway-address ${g.gw}`).join('\n')}
set routing-instances TENANT-A instance-type vrf
${segs.map(g => `set routing-instances TENANT-A interface irb.${g.vlan}`).join('\n')}
set routing-instances TENANT-A route-distinguisher ${lo0ip}:50000
set routing-instances TENANT-A vrf-target target:65000:50000
set routing-instances TENANT-A protocols evpn ip-prefix-routes advertise direct-nexthop
set routing-instances TENANT-A protocols evpn ip-prefix-routes encapsulation vxlan
set routing-instances TENANT-A protocols evpn ip-prefix-routes vni 50000
set switch-options vxlan-routing overlay-ecmp
${fwHandoffBlock}
#
# ── FIB ECMP (Junos needs an explicit forwarding-table policy — multipath
# alone installs multiple RIB routes but programs ONE next-hop; Z1/J3-6) ─────
set policy-options policy-statement LOAD-BALANCE then load-balance per-packet
set routing-options forwarding-table export LOAD-BALANCE
set protocols evpn encapsulation vxlan
set protocols evpn extended-vni-list all
${segs.map(g => `set protocols evpn vni-options vni ${g.l2vni} vrf-target target:${isMultisite ? DCI_RT_ASN : 65000}:${g.l2vni}`).join('\n')}
set protocols evpn default-gateway no-gateway-community
set switch-options vtep-source-interface lo0.0
set switch-options route-distinguisher ${lo0ip}:1
set switch-options vrf-target target:65000:1
!
# ── POLICY ───────────────────────────────────────────────────────────────────
set policy-options policy-statement LOOPBACKS-TO-ISIS term 1 from interface lo0.0
set policy-options policy-statement LOOPBACKS-TO-ISIS term 1 then accept
set policy-options policy-statement LOOPBACKS-TO-BGP  term 1 from interface lo0.0
set policy-options policy-statement LOOPBACKS-TO-BGP  term 1 then accept
!
${dciBlock}${v6Block}${roceBlock}`.replace(/^!$/gm, '#')
}

// ── Cisco Firewall (Zone-Based / FTD intent) ──────────────────────────────────

/** Firepower/FTD hardware — policy is FMC/FDM-managed, never flat CLI (X6). */
export function isFtdModel(model: string): boolean {
  return /\b(ftd|firepower|fpr)[-\s]?\d*/i.test(model || '')
}

// Cisco Secure Firewall (FTD): the ONLY CLI a real FTD box accepts is the
// initial bootstrap (mgmt network + manager registration). Everything else —
// zones, access control, NAT, platform settings — lives in FMC. Emitting
// IOS-XE ZBF for this hardware was the audit's "wrong OS" finding; instead we
// emit the genuine bootstrap plus a declarative FMC policy manifest the
// operator implements (or imports) in FMC.
function ciscoFtdFirewallConfig(dev: BOMDevice, _idx: number, useCase: UseCase | '' = '', allDevices: BOMDevice[] = []): string {
  // Y7: the manifest was byte-identical across every design. Derive the real
  // INSIDE side from the fabric this FW is actually cabled to — DC/GPU fabrics
  // hand off to the BORDER LEAVES (Z3 — a spine has no tenant VRF to route
  // into), campus to the distribution pair (VLAN 10 data + the mgmt VLAN).
  const isFabric = FABRIC_HANDOFF_USE_CASES.has(useCase)
  // AN10: the switch SVI owns .1 of each /29, the HA pair's active address .2
  // and its standby address .3 — read from the peers' plans.
  const handoffs = firewallHandoffs(dev, allDevices, useCase)
  const e = firewallEdge(dev, allDevices)
  const where = clusterOf(dev, allDevices)
  const ha = where && where.cluster.members.length === 2 ? where : undefined
  const handoffLines = handoffs.length
    ? handoffs.map((h, pi) => `!   Ethernet1/${2 + pi}  zone=INSIDE  ip=${h.fwIp}/${FW_HANDOFF_PREFIX}${ha ? `  standby=${h.fwStandbyIp}` : ''}  ← ${h.peer.hostname} (${e.layer === 'perimeter' ? 'internal firewall' : 'fabric handoff'}, VLAN ${h.vlan})`).join('\n')
    : `!   Ethernet1/2  zone=INSIDE   ip=<CHANGE-ME-inside-ip>/<CHANGE-ME-inside-prefix>  desc=TRUSTED-LAN`
  const insideNets = isFabric
    ? '10.10.0.0/16 (tenant subnets), 10.255.0.0/16 (fabric loopbacks)'
    : firewallInsideNets(useCase, allDevices).map(n => `${n.cidr} (${n.label})`).join(', ')
  const dmzPort = 2 + Math.max(handoffs.length, 1)
  const failPort = dmzPort + 1
  const sb = (ip?: string) => ha && ip ? `  standby=${ip}` : ''
  const outsideLine = e.outside
    ? `!   Ethernet1/1  zone=OUTSIDE  ip=${e.outside.ip}/${e.outside.prefix}${sb(e.outside.standby)}  desc=TO-PERIMETER-FIREWALL`
    : `!   Ethernet1/1  zone=OUTSIDE  ip=<CHANGE-ME-outside-ip>/<CHANGE-ME-outside-prefix>  desc=UNTRUSTED-INTERNET`
  const dmzLine = !e.hasDmz ? '' : e.dmz
    ? `!   Ethernet1/${dmzPort}  zone=DMZ      ip=${e.dmz.ip}/${e.dmz.prefix}${sb(e.dmz.standby)}  desc=PUBLIC-SERVERS\n`
    : `!   Ethernet1/${dmzPort}  zone=DMZ      ip=<CHANGE-ME-dmz-ip>/<CHANGE-ME-dmz-prefix>          desc=PUBLIC-SERVERS\n`
  const hasLb = allDevices.some(d => d.subLayer === 'load-balancer')
  const acp = e.hasDmz
    ? `!   10  allow  INSIDE  -> OUTSIDE  apps: HTTP,HTTPS,DNS,NTP,SSH   inspect: IPS+file policy
!   20  allow  INSIDE  -> DMZ      ports: tcp/443,tcp/22           inspect: IPS
!   30  allow  OUTSIDE -> DMZ      ports: tcp/443,${hasLb ? `tcp/80  dest: ${LB_ADDR.vip} (load balancer VIP)` : 'tcp/25,udp/53'}    inspect: IPS+file policy${hasLb ? `
!   35  allow  DMZ     -> INSIDE   source: ${PERIMETER_VLANS.dmz.subnet}  ports: tcp/443 (load balancer to servers)  inspect: IPS` : ''}`
    : `!   10  allow  INSIDE  -> OUTSIDE  apps: HTTP,HTTPS,DNS,NTP,SSH   inspect: IPS
!   20  allow  OUTSIDE -> INSIDE   source: ${PERIMETER_VLANS.dmz.subnet}  ports: tcp/443 (DMZ to servers)  inspect: IPS`
  const nat = e.nat
    ? `!   auto  dynamic  source INSIDE-NETS -> interface Ethernet1/1 (PAT)
!   static        ${hasLb ? LB_ADDR.vip : '<CHANGE-ME-dmz-server-ip>'} <-> <CHANGE-ME-public-ip> (tcp/443)`
    : '!   none: the perimeter firewall translates, so this layer sees real addresses'
  const haLines = ha ? `!
! [High Availability]  (FMC > Devices > Add High Availability — AN10)
!   pair: ${ha.cluster.members[0].hostname} (primary) / ${ha.cluster.members[1].hostname} (secondary) — this unit is ${ha.member === 0 ? 'PRIMARY' : 'SECONDARY'}
!   failover link: Ethernet1/${failPort}  name=FAILOVER  ip=${fwHaLinkIp(ha.cluster.index, 0, 0)}/30  standby=${fwHaLinkIp(ha.cluster.index, 0, 1)}
!   stateful link: same as the failover link (one dedicated data port per unit)
!   monitored interfaces: every INSIDE interface, with the standby address above
!   both units: same model, same FTD version, registered to the same FMC` : `!
! [High Availability]  standalone — no HA peer in the design`
  const routingLines = handoffs.length
    ? handoffs.flatMap(h => firewallInsideNets(useCase, allDevices, h.peer).map(n =>
        `!   ${n.cidr} via ${h.peerIp} (${h.peer.hostname}) — ${n.label}, ECMP across the switches that carry it`)).join('\n')
    : '!   <CHANGE-ME-inside-net> via <CHANGE-ME-inside-gateway>'

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : ${e.layer === 'internal' ? 'Internal Firewall' : 'Internet Perimeter Firewall'} (NGFW)
! OS     : Cisco Secure Firewall Threat Defense (FTD) — FMC-managed
! Model  : ${dev.model}
! NOTE   : FTD security policy is NOT CLI-configurable. Section 1 is the
!          real FTD CLI bootstrap; section 2 is the FMC policy manifest
!          to implement in Firepower Management Center.
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

! ── 1. FTD CLI BOOTSTRAP (console / SSH to the FTD box) ──────────────────────
! Management1/1 carries this address (out-of-band network)
configure network hostname ${dev.hostname}
configure network ipv4 manual <CHANGE-ME-mgmt-ip> <CHANGE-ME-mgmt-mask> <CHANGE-ME-oob-gateway>
configure network dns servers <CHANGE-ME-dns-ip>
configure network dns searchdomains <CHANGE-ME-domain.example.com>
configure ssh-access-list <CHANGE-ME-mgmt-subnet>
configure ntp servers <CHANGE-ME-ntp-primary> <CHANGE-ME-ntp-secondary>
configure manager add <CHANGE-ME-fmc-ip> <CHANGE-ME-registration-key>
!
! ── 2. FMC POLICY MANIFEST (implement in Firepower Management Center) ────────
!
! [Interfaces]  (FMC > Devices > Interface)
${outsideLine}
${handoffLines}
${dmzLine}${haLines}
!
! [Routing]     (FMC > Devices > Routing)
!   static 0.0.0.0/0 via ${e.gateway ?? '<CHANGE-ME-upstream-gateway>'} (interface Ethernet1/1)
${routingLines}
!
! [Access Control Policy: ACP-${dev.hostname}]  default action: BLOCK ALL
${acp}
!   40  deny   any     -> any      log at end of ACP (implicit)
!
! [Object: INSIDE-NETS]  ${insideNets}
!
! [NAT Policy]  (FMC > Devices > NAT)
${nat}
!
! [Platform Settings: PS-${dev.hostname}]
!   ntp server <CHANGE-ME-ntp-primary> prefer
!   ntp server <CHANGE-ME-ntp-secondary>
!   syslog: logging host <CHANGE-ME-syslog-ip> (level informational, mgmt intf)
!   ssh access: <CHANGE-ME-mgmt-subnet> on management interface only
!   banner: authorized access only
!
! [Health / Telemetry]
!   SNMPv3 user netmon auth sha <CHANGE-ME-snmp-auth-pass> priv <CHANGE-ME-snmp-priv-pass>
!   health policy: default + interface status + CPU/memory thresholds
`
}

function ciscoFirewallConfig(dev: BOMDevice, _idx: number): string {
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : Internet Perimeter Firewall (Zone-Based)
! OS     : Cisco IOS-XE (Zone-Based Firewall)
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

${mgmtBlock(dev.hostname, 'Loopback0')}
!
! Management and router-id source (AM3): every mgmt service sources from here.
interface Loopback0
 description ROUTER-ID / MGMT-SOURCE
 ip address <CHANGE-ME-loopback-ip> 255.255.255.255
!
! ── SECURITY ZONES ───────────────────────────────────────────────────────────
zone security OUTSIDE
  description UNTRUSTED-INTERNET
zone security DMZ
  description SEMI-TRUSTED-SERVERS
zone security INSIDE
  description TRUSTED-CORP-NETWORK
zone security MGMT
  description MANAGEMENT-PLANE
!
! ── CLASS MAPS (traffic classification) ──────────────────────────────────────
ip access-list extended ACL-INSIDE-TO-OUTSIDE
  permit ip 10.0.0.0 0.255.255.255 any
  permit ip 172.16.0.0 0.15.255.255 any
  permit ip 192.168.0.0 0.0.255.255 any
!
ip access-list extended ACL-INSIDE-TO-DMZ
  permit tcp 10.0.0.0 0.255.255.255 10.100.0.0 0.0.255.255 eq 443
  permit tcp 10.0.0.0 0.255.255.255 10.100.0.0 0.0.255.255 eq 80
!
ip access-list extended ACL-OUTSIDE-TO-DMZ
  permit tcp any 10.100.0.10 0.0.0.255 eq 443
  permit tcp any 10.100.0.10 0.0.0.255 eq 80
!
class-map type inspect match-all CM-INSIDE-TO-OUTSIDE
  match access-group name ACL-INSIDE-TO-OUTSIDE
class-map type inspect match-all CM-INSIDE-TO-DMZ
  match access-group name ACL-INSIDE-TO-DMZ
class-map type inspect match-all CM-OUTSIDE-TO-DMZ
  match access-group name ACL-OUTSIDE-TO-DMZ
!
! ── POLICY MAPS (stateful inspection per zone-pair) ──────────────────────────
policy-map type inspect PM-INSIDE-TO-OUTSIDE
  class type inspect CM-INSIDE-TO-OUTSIDE
    inspect
  class class-default
    drop log
!
policy-map type inspect PM-INSIDE-TO-DMZ
  class type inspect CM-INSIDE-TO-DMZ
    inspect
  class class-default
    drop log
!
policy-map type inspect PM-OUTSIDE-TO-DMZ
  class type inspect CM-OUTSIDE-TO-DMZ
    inspect
  class class-default
    drop log
!
! ── ZONE-PAIRS (bidirectional — explicit deny is default) ────────────────────
zone-pair security ZP-INSIDE-TO-OUTSIDE source INSIDE destination OUTSIDE
  service-policy type inspect PM-INSIDE-TO-OUTSIDE
!
zone-pair security ZP-INSIDE-TO-DMZ source INSIDE destination DMZ
  service-policy type inspect PM-INSIDE-TO-DMZ
!
zone-pair security ZP-OUTSIDE-TO-DMZ source OUTSIDE destination DMZ
  service-policy type inspect PM-OUTSIDE-TO-DMZ
!
! ── INTERFACES ───────────────────────────────────────────────────────────────
interface GigabitEthernet0/0/0
  description OUTSIDE-INTERNET
  zone-member security OUTSIDE
  ip address <CHANGE-ME-outside-ip> <CHANGE-ME-outside-mask>
  ip nat outside
  no ip proxy-arp
  no shutdown
!
interface GigabitEthernet0/0/1
  description INSIDE-CORE-SWITCH
  zone-member security INSIDE
  ip address <CHANGE-ME-inside-ip> <CHANGE-ME-inside-mask>
  ip nat inside
  no shutdown
!
interface GigabitEthernet0/0/2
  description DMZ-SERVERS
  zone-member security DMZ
  ip address <CHANGE-ME-dmz-ip> <CHANGE-ME-dmz-mask>
  no shutdown
!
! ── NAT (outside → inside PAT for INSIDE zone) ───────────────────────────────
ip nat pool INSIDE-NAT <CHANGE-ME-nat-pool-start> <CHANGE-ME-nat-pool-end> netmask 255.255.255.0
ip nat inside source route-map RM-NAT pool INSIDE-NAT overload
!
route-map RM-NAT permit 10
  match ip address ACL-INSIDE-TO-OUTSIDE
!
! ── ROUTING ───────────────────────────────────────────────────────────────────
ip route 0.0.0.0 0.0.0.0 <CHANGE-ME-default-gateway>
!
! ── IPS (if inline IDS/IPS sensor enabled) ───────────────────────────────────
! ip ips signature-category
!   category all
!     retired true
!   category ios_ips basic
!     retired false
! interface GigabitEthernet0/0/0
!   ip ips OUTSIDE-IPS in
!
! ── VRF SEGMENTATION (for multi-tenant or PCI isolation) ────────────────────
! vrf definition PCI-ZONE
!   rd 1:1
!   address-family ipv4
!     route-target export 1:1
!     route-target import 1:1
!
! ── OBJECT TRACKING (HA failover) ────────────────────────────────────────────
track 1 ip sla 1 reachability
ip sla 1
  icmp-echo <CHANGE-ME-default-gateway> source-interface GigabitEthernet0/0/0
  frequency 5
ip sla schedule 1 life forever start-time now
`
}

// ── Palo Alto PAN-OS ──────────────────────────────────────────────────────────

/**
 * PAN-OS active/passive HA (AN10). The data-plane interfaces above are
 * IDENTICAL on both units — HA config sync makes them so — and the active unit
 * owns them. HA1 (control) and HA2 (state sync) use the dedicated HA ports on
 * the PA-5200/PA-3200 (HA1-A / HA1-B / HSCI, per Palo Alto's "HA Ports on Palo
 * Alto Networks Firewalls"); on a model without them the ports are placeholders.
 * The lower device-priority wins the election, so the first BOM unit is active.
 */
function paloAltoHaBlock(dev: BOMDevice, allDevices: BOMDevice[], insideIfs: string[]): string {
  const where = clusterOf(dev, allDevices)
  if (!where || where.cluster.members.length < 2) return '# ── HA: standalone firewall (no HA peer in the design) ──────────────────────\n'
  const c = where.cluster.index, me = where.member, peer = 1 - me
  const dedicated = /PA-?(5[2-4]\d\d|3[24]\d\d)/i.test(dev.model)
  const ha1 = dedicated ? 'ha1-a' : '<CHANGE-ME-ha1-port>'
  const ha2 = dedicated ? 'hsci' : '<CHANGE-ME-ha2-port>'
  return `# ── HA (active/passive, AN10) — peer: ${where.cluster.members[peer].hostname} ─────────────
set deviceconfig high-availability enabled yes
set deviceconfig high-availability group group-id ${c + 1} peer-ip ${fwHaLinkIp(c, 0, peer)}
set deviceconfig high-availability group group-id ${c + 1} mode active-passive passive-link-state auto
set deviceconfig high-availability group group-id ${c + 1} election-option device-priority ${me === 0 ? 100 : 110}
set deviceconfig high-availability group group-id ${c + 1} election-option preemptive no
set deviceconfig high-availability group group-id ${c + 1} state-synchronization enabled yes
set deviceconfig high-availability group group-id ${c + 1} monitoring link-monitoring enabled yes
set deviceconfig high-availability group group-id ${c + 1} monitoring link-monitoring link-group INSIDE enabled yes interface [ ${insideIfs.join(' ')} ] failure-condition all
set deviceconfig high-availability interface ha1 port ${ha1}
set deviceconfig high-availability interface ha1 ip-address ${fwHaLinkIp(c, 0, me)} netmask 255.255.255.252
${dedicated ? `set deviceconfig high-availability interface ha1-backup port ha1-b
` : ''}set deviceconfig high-availability interface ha2 port ${ha2}
set deviceconfig high-availability interface ha2 ip-address ${fwHaLinkIp(c, 1, me)} netmask 255.255.255.252
`
}

function paloAltoFirewallConfig(dev: BOMDevice, _idx: number, useCase: UseCase | '' = '', allDevices: BOMDevice[] = []): string {
  // AN8: the inside was one placeholder interface, so every handoff /31 the
  // fabric configured pointed at an address nothing held. One routed inside
  // interface per handoff now, from the peers' own plans; DMZ moves after them.
  const handoffs = firewallHandoffs(dev, allDevices, useCase)
  const insideIfs = handoffs.length ? handoffs.map((_, i) => `ethernet1/${2 + i}`) : ['ethernet1/2']
  const dmzIf = `ethernet1/${2 + insideIfs.length}`
  const e = firewallEdge(dev, allDevices)
  const hasLb = allDevices.some(d => d.subLayer === 'load-balancer')
  const insideBlock = handoffs.length
    ? handoffs.map((h, i) => `set network interface ethernet ${insideIfs[i]} layer3 ipv4 addr primary ip-address ${h.fwIp}/${FW_HANDOFF_PREFIX}
set network interface ethernet ${insideIfs[i]} comment "INSIDE: ${h.peer.hostname}"`).join('\n!\n')
    : `set network interface ethernet ethernet1/2 layer3 ipv4 addr primary ip-address <CHANGE-ME-inside-ip>/<CHANGE-ME-prefix>
set network interface ethernet ethernet1/2 comment "INSIDE-CORP"`
  const insideRoutes = handoffs.flatMap((h, i) => firewallInsideNets(useCase, allDevices, h.peer).map((n, ni) =>
    `set network virtual-router default routing-table ip static-route INSIDE-${ni + 1}-${i + 1} destination ${n.cidr}
set network virtual-router default routing-table ip static-route INSIDE-${ni + 1}-${i + 1} nexthop ip-address ${h.peerIp}`)).join('\n')
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : ${e.layer === 'internal' ? 'Internal Firewall' : 'Internet Perimeter Firewall'}
# OS     : Palo Alto PAN-OS
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# Syntax : PAN-OS set commands (CLI)
# ═══════════════════════════════════════════════════════════════

# ── DEVICE SETTINGS ──────────────────────────────────────────────────────────
set deviceconfig system hostname ${dev.hostname}
set deviceconfig system type static
set deviceconfig system ip-address <CHANGE-ME-mgmt-ip> netmask <CHANGE-ME-mgmt-mask> default-gateway <CHANGE-ME-oob-gateway>
set deviceconfig system domain <CHANGE-ME-domain.example.com>
set deviceconfig system dns-setting servers primary <CHANGE-ME-dns-ip>
set deviceconfig system login-banner "Authorized access only. All activity monitored."
!
# ── ADMIN + AAA ──────────────────────────────────────────────────────────────
set mgt-config users admin phash <CHANGE-ME-admin-phash>
set mgt-config users admin permissions role-based superuser yes
!
set server-profile tacacs TACACS-PROFILE server TACACS-PRIMARY server-address <CHANGE-ME-tacacs-primary-ip>
set server-profile tacacs TACACS-PROFILE server TACACS-PRIMARY secret <CHANGE-ME-tacacs-key>
set server-profile tacacs TACACS-PROFILE server TACACS-SECONDARY server-address <CHANGE-ME-tacacs-secondary-ip>
set server-profile tacacs TACACS-PROFILE server TACACS-SECONDARY secret <CHANGE-ME-tacacs-key>
set server-profile tacacs TACACS-PROFILE use-radius-for-users no
!
set authentication-profile TACACS-AUTH method tacacs server-profile TACACS-PROFILE
set authentication-profile TACACS-AUTH allow-list all
set authentication-sequence TACACS-THEN-LOCAL authentication-profiles [ TACACS-AUTH ]
set deviceconfig system authentication-profile TACACS-THEN-LOCAL
!
# Management services: SSH/HTTPS only — Telnet and cleartext HTTP off.
set deviceconfig system service disable-telnet yes
set deviceconfig system service disable-http yes
set deviceconfig system service disable-ssh no
set deviceconfig system service disable-https no
!
# ── SNMP / SYSLOG / NTP ───────────────────────────────────────────────────────
set deviceconfig system ntp-servers primary-ntp-server ntp-server-address <CHANGE-ME-ntp-primary>
set deviceconfig system ntp-servers secondary-ntp-server ntp-server-address <CHANGE-ME-ntp-secondary>
!
set server-profile syslog SYSLOG-PROFILE servers SYSLOG1 server <CHANGE-ME-syslog-ip>
set server-profile syslog SYSLOG-PROFILE servers SYSLOG1 transport UDP
set server-profile syslog SYSLOG-PROFILE servers SYSLOG1 port 514
set server-profile syslog SYSLOG-PROFILE servers SYSLOG1 facility LOG_USER
!
set server-profile snmp SNMP-PROFILE version v3 users NETDESIGN-USER authpwd <CHANGE-ME-snmp-auth-pass>
set server-profile snmp SNMP-PROFILE version v3 users NETDESIGN-USER privpwd <CHANGE-ME-snmp-priv-pass>
!
# ── INTERFACES ───────────────────────────────────────────────────────────────
set network interface ethernet ethernet1/1 layer3 ipv4 addr primary ip-address ${e.outside ? `${e.outside.ip}/${e.outside.prefix}` : '<CHANGE-ME-outside-ip>/<CHANGE-ME-prefix>'}
set network interface ethernet ethernet1/1 comment "${e.outside ? 'OUTSIDE: perimeter firewall' : 'OUTSIDE-INTERNET'}"
!
${insideBlock}
!
${e.hasDmz ? `set network interface ethernet ${dmzIf} layer3 ipv4 addr primary ip-address ${e.dmz ? `${e.dmz.ip}/${e.dmz.prefix}` : '<CHANGE-ME-dmz-ip>/<CHANGE-ME-prefix>'}
set network interface ethernet ${dmzIf} comment "DMZ-SERVERS"
!
` : ''}# An interface outside every virtual router forwards nothing.
set network virtual-router default interface [ ethernet1/1 ${insideIfs.join(' ')}${e.hasDmz ? ` ${dmzIf}` : ''} ]
!
# ── ZONES ─────────────────────────────────────────────────────────────────────
set zone OUTSIDE network layer3 ethernet1/1
set zone OUTSIDE enable-user-identification no
set zone INSIDE  network layer3 [ ${insideIfs.join(' ')} ]
set zone INSIDE  enable-user-identification yes
${e.hasDmz ? `set zone DMZ     network layer3 ${dmzIf}
set zone DMZ     enable-user-identification no
!` : '!'}
# ── SECURITY POLICY ───────────────────────────────────────────────────────────
# Rule 1: Allow INSIDE → OUTSIDE with Threat Prevention + URL filtering
set rulebase security rules INSIDE-TO-OUTSIDE from INSIDE
set rulebase security rules INSIDE-TO-OUTSIDE to OUTSIDE
set rulebase security rules INSIDE-TO-OUTSIDE source any
set rulebase security rules INSIDE-TO-OUTSIDE destination any
set rulebase security rules INSIDE-TO-OUTSIDE application any
set rulebase security rules INSIDE-TO-OUTSIDE service application-default
set rulebase security rules INSIDE-TO-OUTSIDE action allow
set rulebase security rules INSIDE-TO-OUTSIDE profile-setting profiles virus default
set rulebase security rules INSIDE-TO-OUTSIDE profile-setting profiles spyware default
set rulebase security rules INSIDE-TO-OUTSIDE profile-setting profiles vulnerability default
set rulebase security rules INSIDE-TO-OUTSIDE profile-setting profiles url-filtering default
set rulebase security rules INSIDE-TO-OUTSIDE profile-setting profiles file-blocking basic-file-blocking
set rulebase security rules INSIDE-TO-OUTSIDE log-end yes
!
${e.hasDmz ? `# Rule 2: Allow OUTSIDE → DMZ (HTTPS/HTTP only)
set rulebase security rules OUTSIDE-TO-DMZ from OUTSIDE
set rulebase security rules OUTSIDE-TO-DMZ to DMZ
set rulebase security rules OUTSIDE-TO-DMZ source any
set rulebase security rules OUTSIDE-TO-DMZ destination <CHANGE-ME-public-ip>
set rulebase security rules OUTSIDE-TO-DMZ application [ ssl web-browsing ]
set rulebase security rules OUTSIDE-TO-DMZ service application-default
set rulebase security rules OUTSIDE-TO-DMZ action allow
set rulebase security rules OUTSIDE-TO-DMZ profile-setting profiles vulnerability default
set rulebase security rules OUTSIDE-TO-DMZ log-end yes
!
` : ''}${hasLb ? `# ${e.hasDmz ? 'Rule 2b: DMZ → INSIDE' : 'Rule 2: OUTSIDE → INSIDE'}, load balancers to the servers only
set rulebase security rules DMZ-TO-SERVERS from ${e.hasDmz ? 'DMZ' : 'OUTSIDE'}
set rulebase security rules DMZ-TO-SERVERS to INSIDE
set rulebase security rules DMZ-TO-SERVERS source ${PERIMETER_VLANS.dmz.subnet}
set rulebase security rules DMZ-TO-SERVERS destination any
set rulebase security rules DMZ-TO-SERVERS application ssl
set rulebase security rules DMZ-TO-SERVERS service application-default
set rulebase security rules DMZ-TO-SERVERS action allow
set rulebase security rules DMZ-TO-SERVERS profile-setting profiles vulnerability default
set rulebase security rules DMZ-TO-SERVERS log-end yes
!
` : ''}# Rule 3: Implicit deny all — logged
set rulebase security rules DENY-ALL from any
set rulebase security rules DENY-ALL to any
set rulebase security rules DENY-ALL source any
set rulebase security rules DENY-ALL destination any
set rulebase security rules DENY-ALL application any
set rulebase security rules DENY-ALL service any
set rulebase security rules DENY-ALL action deny
set rulebase security rules DENY-ALL log-end yes
!
# ── NAT ───────────────────────────────────────────────────────────────────────
${e.nat ? `set rulebase nat rules INSIDE-PAT from INSIDE
set rulebase nat rules INSIDE-PAT to OUTSIDE
set rulebase nat rules INSIDE-PAT source any
set rulebase nat rules INSIDE-PAT destination any
set rulebase nat rules INSIDE-PAT service any
set rulebase nat rules INSIDE-PAT source-translation dynamic-ip-and-port interface-address interface ethernet1/1
set rulebase nat rules PUBLISH-WEB from OUTSIDE
set rulebase nat rules PUBLISH-WEB to OUTSIDE
set rulebase nat rules PUBLISH-WEB source any
set rulebase nat rules PUBLISH-WEB destination <CHANGE-ME-public-ip>
set rulebase nat rules PUBLISH-WEB service any
set rulebase nat rules PUBLISH-WEB destination-translation translated-address ${hasLb ? LB_ADDR.vip : '<CHANGE-ME-dmz-server-ip>'}` : '# None: the perimeter firewall translates, so this layer sees real addresses.'}
!
# ── THREAT PREVENTION ─────────────────────────────────────────────────────────
set profiles virus default action reset-both alert wildfire-action reset-both
set profiles spyware default action reset-both botnet-domains dns-security-policy sinkhole
set profiles vulnerability default action reset-both threat-exception any
!
# ── WILDFIRE ─────────────────────────────────────────────────────────────────
set deviceconfig setting wildfire file-size-limit pe 16
set deviceconfig setting wildfire file-size-limit elf 16
!
# ── ROUTING ───────────────────────────────────────────────────────────────────
set network virtual-router default routing-table ip static-route DEFAULT-ROUTE destination 0.0.0.0/0
set network virtual-router default routing-table ip static-route DEFAULT-ROUTE nexthop ip-address ${e.gateway ?? '<CHANGE-ME-default-gateway>'}${insideRoutes ? `
# Return routes to the inside networks, one per handoff (ECMP).
${insideRoutes}${handoffs.length > 1 ? `
set network virtual-router default ecmp enable yes` : ''}` : ''}
!
${paloAltoHaBlock(dev, allDevices, insideIfs)}`
}

// ── Cisco IOS-XE WAN Edge ─────────────────────────────────────────────────────

function iosxeWanConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  const lo0 = wanLoopbackIp(dev, allDevices, idx)
  const site = siteLan(dev, allDevices)
  const dci = isDciRouter(dev, allDevices)
  const prefix = site ? `${site.lan.net} mask 255.255.255.0` : '<CHANGE-ME-advertised-prefix>'
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : WAN Edge Router
! OS     : Cisco IOS-XE
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

${mgmtBlock(dev.hostname, 'Loopback0')}
!
! Management and router-id source (AM3): every mgmt service sources from here.
interface Loopback0
 description ROUTER-ID / MGMT-SOURCE
 ip address ${lo0} 255.255.255.255
 ip ospf 1 area 0
!
! ── UNDERLAY: OSPF only (no IS-IS on WAN edge) ──────────────────────────────
router ospf 1
  router-id ${lo0}
  passive-interface default
  no passive-interface GigabitEthernet0/0/0
${dci ? '' : '  no passive-interface GigabitEthernet0/0/1\n'}  area 0 authentication message-digest
  log-adjacency-changes detail
!
interface GigabitEthernet0/0/0
  description WAN-UPLINK-TO-PROVIDER
  ip address <CHANGE-ME-wan-ip> <CHANGE-ME-wan-mask>
  ip ospf 1 area 0
  ip ospf message-digest-key 1 md5 <CHANGE-ME-ospf-auth-key>
  no ip ospf passive-interface
  no shutdown
!
${dci ? '' : `interface GigabitEthernet0/0/1
${site ? `  description SITE-LAN to ${site.sw.hostname}
  ip address ${site.lan.ip} 255.255.255.0
  standby version 2
  standby 10 ip ${site.lan.vip}
  standby 10 priority ${site.member === 0 ? 110 : 100}
  standby 10 preempt
  standby 10 authentication md5 key-string <CHANGE-ME-hsrp-key>` : `  description LAN-DOWNLINK-TO-CORE
  ip address <CHANGE-ME-lan-ip> <CHANGE-ME-lan-mask>`}
  ip ospf 1 area 0
  no shutdown
!
`}! ── BGP (eBGP to SP, iBGP to DC if multisite) ────────────────────────────────
router bgp ${dci ? 65200 : '<CHANGE-ME-local-asn>'}
  bgp router-id ${lo0}
  bgp log-neighbor-changes
  !
  neighbor <CHANGE-ME-sp-peer-ip> remote-as <CHANGE-ME-sp-asn>
  neighbor <CHANGE-ME-sp-peer-ip> description ISP-eBGP-PEER
  neighbor <CHANGE-ME-sp-peer-ip> password 7 <CHANGE-ME-bgp-password>
  neighbor <CHANGE-ME-sp-peer-ip> send-community
  !
  address-family ipv4
    neighbor <CHANGE-ME-sp-peer-ip> activate
    neighbor <CHANGE-ME-sp-peer-ip> prefix-list PL-OUT out
    neighbor <CHANGE-ME-sp-peer-ip> prefix-list PL-IN  in
${dci ? '' : `    network ${prefix}
`}!
${dci ? '' : `ip prefix-list PL-OUT seq 10 permit ${site ? `${site.lan.net}/24` : '<CHANGE-ME-advertised-prefix>'}
`}ip prefix-list PL-IN  seq 5  permit 0.0.0.0/0
ip prefix-list PL-IN  seq 99 deny   0.0.0.0/0 le 32
!
! ── IPSec / DMVPN (if SD-WAN overlay required) ───────────────────────────────
! crypto isakmp policy 10
!   encr aes 256
!   authentication pre-share
!   group 14
!   lifetime 28800
! crypto isakmp key <CHANGE-ME-psk> address 0.0.0.0
!
! ── QoS (WAN egress shaping) ─────────────────────────────────────────────────
class-map match-any CM-VOICE
  match dscp ef
class-map match-any CM-CRITICAL
  match dscp af31 af32
class-map match-any CM-BULK
  match dscp af11 af12
!
policy-map PM-WAN-SHAPING
  class CM-VOICE
    priority percent 15
  class CM-CRITICAL
    bandwidth percent 30
    random-detect dscp-based
  class CM-BULK
    bandwidth percent 10
    random-detect dscp-based
  class class-default
    fair-queue
    random-detect
!
interface GigabitEthernet0/0/0
  service-policy output PM-WAN-SHAPING
`
}

// ── Cisco IOS-XR SP/WAN PE Router (G-A9) ───────────────────────────────────────
// IOS-XR is Cisco's carrier-class OS for ASR 9000 / NCS / CRS platforms used as
// PE/P routers in SP/WAN cores. Emits true IOS-XR hierarchical syntax (NOT
// IOS-XE): GigabitEthernet0/0/0/0 interface naming, explicit `!` separators,
// `commit`-style config groups, `route-policy` instead of route-map.
//
// Underlay: a SINGLE IGP — IS-IS with Segment Routing (SR-MPLS). IS-IS+SR is
// the canonical SP-core choice (prefix-SID on Loopback0, TI-LFA fast-reroute);
// OSPF is intentionally NOT emitted so the single-underlay rule (CLAUDE.md §6
// rule 4) holds. The BGP overlay carries L3VPN (VPNv4) for customer VRFs, with
// a route-reflector client design toward the SP core.
function iosxrPeConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  const tierIdx   = roleIndex(dev, allDevices, idx)
  const loopback0 = wanLoopbackIp(dev, allDevices, idx)
  const isisNet   = `49.0001.0102.5510.${String(tierIdx + 1).padStart(4, '0')}.00`
  const prefixSid = 16000 + tierIdx + 1          // global SR label block index
  const localAsn  = 65000

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : SP/WAN PE Router (Provider Edge — L3VPN + SR-MPLS)
! OS     : Cisco IOS-XR
! Model  : ${dev.model}
! Vendor : ${dev.vendor}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! Underlay: IS-IS + Segment Routing (SR-MPLS). No OSPF (single IGP).
! ═══════════════════════════════════════════════════════════════

hostname ${dev.hostname}
!
! ── MANAGEMENT / AAA (single block — no duplication) ─────────────────────────
domain name <CHANGE-ME-domain.example.com>
domain name-server <CHANGE-ME-dns-ip>
!
banner motd ^
*******************************************************************************
*  ${dev.hostname} — Authorized access only. All activity is monitored.     *
*  Disconnect immediately if not an authorized user.                          *
*******************************************************************************
^
!
username admin
 group root-lr
 group cisco-support
 secret 10 <CHANGE-ME-admin-password>
!
aaa authentication login default group tacacs+ local
aaa authorization exec default group tacacs+ local
aaa accounting exec default start-stop group tacacs+
!
tacacs-server host <CHANGE-ME-tacacs-primary-ip> port 49
 key 7 <CHANGE-ME-tacacs-key>
!
tacacs-server host <CHANGE-ME-tacacs-secondary-ip> port 49
 key 7 <CHANGE-ME-tacacs-key>
!
tacacs source-interface MgmtEth0/RP0/CPU0/0
!
snmp-server user netmon NETDESIGN-RO v3 auth sha <CHANGE-ME-snmp-auth-pass> priv aes 128 <CHANGE-ME-snmp-priv-pass>
snmp-server group NETDESIGN-RO v3 priv read NETDESIGN-VIEW
snmp-server view NETDESIGN-VIEW 1.3.6.1 included
snmp-server host <CHANGE-ME-nms-ip> traps version 3 priv netmon
!
ntp
 server <CHANGE-ME-ntp-primary> prefer
 server <CHANGE-ME-ntp-secondary>
 source MgmtEth0/RP0/CPU0/0
!
logging <CHANGE-ME-syslog-ip> vrf default severity info
logging source-interface MgmtEth0/RP0/CPU0/0
!
ssh server v2
ssh server vrf default
!
line default
 transport input ssh
 exec-timeout 10 0
!
! ── OUT-OF-BAND MANAGEMENT ───────────────────────────────────────────────────
interface MgmtEth0/RP0/CPU0/0
 description OOB-MANAGEMENT
 ipv4 address <CHANGE-ME-mgmt-ip> 255.255.255.0
!
router static
 address-family ipv4 unicast
  0.0.0.0/0 <CHANGE-ME-oob-gateway>
 !
!
! ── LOOPBACK0 — ROUTER-ID / SR PREFIX-SID SOURCE ─────────────────────────────
interface Loopback0
 description ROUTER-ID / BGP / IS-IS / SR-PREFIX-SID
 ipv4 address ${loopback0} 255.255.255.255
!
! ── CORE-FACING INTERFACE (P2P to SP core) ───────────────────────────────────
interface GigabitEthernet0/0/0/0
 description CORE-UPLINK (IS-IS SR-MPLS underlay)
 cdp
 mtu 9216
 ipv4 address <CHANGE-ME-core-p2p-ip> 255.255.255.254
!
! ── CUSTOMER-FACING INTERFACE (PE-CE, in customer VRF) ───────────────────────
interface GigabitEthernet0/0/0/1
 description PE-CE-LINK :: VRF CUST-A
 vrf CUST-A
 ipv4 address <CHANGE-ME-pe-ce-ip> 255.255.255.252
!
! ── SEGMENT ROUTING (SR-MPLS global block) ───────────────────────────────────
segment-routing
 global-block 16000 23999
!
mpls oam
!
! ── UNDERLAY: IS-IS + Segment Routing (single IGP — no OSPF) ─────────────────
! Prefix-SID ${prefixSid} is advertised on Loopback0; TI-LFA gives sub-50ms
! fast-reroute. metric-style wide is mandatory for SR-MPLS.
router isis CORE
 is-type level-2-only
 net ${isisNet}
 nsr
 log adjacency changes
 address-family ipv4 unicast
  metric-style wide
  segment-routing mpls
  maximum-paths 32
 !
 interface Loopback0
  passive
  address-family ipv4 unicast
   prefix-sid index ${idx + 1}
  !
 !
 interface GigabitEthernet0/0/0/0
  point-to-point
  address-family ipv4 unicast
   metric 10
   fast-reroute per-prefix
   fast-reroute per-prefix ti-lfa
  !
 !
!
! ── L3VPN — customer VRF (replicate per tenant) ──────────────────────────────
vrf CUST-A
 address-family ipv4 unicast
  import route-target
   ${localAsn}:100
  !
  export route-target
   ${localAsn}:100
  !
 !
!
route-policy PASS-ALL
  pass
end-policy
!
route-policy CUST-A-IN
  set local-preference 200
  pass
end-policy
!
! ── BGP — VPNv4 overlay for L3VPN + PE-CE per VRF ────────────────────────────
router bgp ${localAsn}
 bgp router-id ${loopback0}
 nsr
 bgp graceful-restart
 address-family vpnv4 unicast
 !
 ! iBGP toward SP route-reflectors (VPNv4 carries all L3VPN routes)
 neighbor-group RR-CLIENTS
  remote-as ${localAsn}
  update-source Loopback0
  address-family vpnv4 unicast
   route-policy PASS-ALL in
   route-policy PASS-ALL out
   soft-reconfiguration inbound always
  !
 !
 neighbor <CHANGE-ME-rr1-loopback0>
  use neighbor-group RR-CLIENTS
  description SP-ROUTE-REFLECTOR-1
 !
 neighbor <CHANGE-ME-rr2-loopback0>
  use neighbor-group RR-CLIENTS
  description SP-ROUTE-REFLECTOR-2
 !
 ! PE-CE eBGP inside the customer VRF
 vrf CUST-A
  rd ${localAsn}:100
  address-family ipv4 unicast
   redistribute connected
  !
  neighbor <CHANGE-ME-ce-peer-ip>
   remote-as <CHANGE-ME-customer-asn>
   description CE-ROUTER :: CUST-A
   address-family ipv4 unicast
    route-policy CUST-A-IN in
    route-policy PASS-ALL out
    as-override
   !
  !
 !
!
! ── QoS — SP core egress (per-class queuing) ─────────────────────────────────
class-map match-any CM-EF
 match dscp ef
 end-class-map
!
class-map match-any CM-AF4
 match dscp af41 af42 af43
 end-class-map
!
policy-map PM-CORE-EGRESS
 class CM-EF
  priority level 1
  police rate percent 15
  !
 !
 class CM-AF4
  bandwidth percent 30
  random-detect dscp af41 1000 packets 8000 packets
 !
 class class-default
  bandwidth percent 40
  random-detect default
 !
 end-policy-map
!
! Apply egress shaping to the core uplink:
! interface GigabitEthernet0/0/0/0
!  service-policy output PM-CORE-EGRESS
!
! ── STREAMING TELEMETRY (gNMI / MDT to collector) ────────────────────────────
telemetry model-driven
 destination-group DG1
  address-family ipv4 <CHANGE-ME-telemetry-collector-ip> port 57400
   encoding self-describing-gpb
   protocol grpc no-tls
  !
 !
 sensor-group SG1
  sensor-path Cisco-IOS-XR-infra-statsd-oper:infra-statistics/interfaces/interface/latest/generic-counters
  sensor-path Cisco-IOS-XR-ip-rib-ipv4-oper:rib/vrfs/vrf/afs/af/safs/saf/ip-rib-route-table-names/ip-rib-route-table-name/protocol/bgp
 !
 subscription SUB1
  sensor-group-id SG1 sample-interval 30000
  destination-id DG1
 !
!
commit
`
}

// ── Cisco IOS-XE Campus Distribution / Access ──────────────────────────────────
// STP priority hierarchy: distribution-primary=4096 (root), distribution-
// secondary=8192 (secondary root), access=32768 (never root) — access ports
// get PortFast + BPDU Guard. Distribution pair runs HSRPv2 for the SVI default
// gateways (active/standby). IGMP snooping (+ querier on distribution) is added
// when voice/video app types are present.
/** Port-channel number of a controller bundle, clear of the peer-link numbers. */
const WLC_PO = 98

function iosxeCampusConfig(dev: BOMDevice, idx: number, appTypes: AppType[], allDevices: BOMDevice[] = []): string {
  idx = roleIndex(dev, allDevices, idx)
  const isDist = dev.subLayer === 'distribution'
  // Both tiers address the mgmt SVI out of ONE /24, and both were indexed
  // from 0 within their own tier — so C-DIST-A01 and C-ACC-A01 were both
  // given 10.255.99.1. Two devices fighting for one management address, in
  // every campus design. Access starts after the distribution block (AF3).
  const { mgmt } = campusBlockOf(dev, allDevices)
  const mgmtIp = campusMgmtIp(dev, allDevices, idx)
  const [upPeer1, upPeer2] = campusUplinkPeers(dev, allDevices)
  const { pairId, isPrimary, peerHostname } = haPairInfo(dev, idx, allDevices)
  const hasVoice = appTypes.includes('voice')
  const hasVideo = appTypes.includes('video')
  const needsIgmp = hasVoice || hasVideo
  const aps = accessApPorts(dev, allDevices)
  const hasAp = campusAps(allDevices).length > 0
  // The controllers sit on the first distribution pair, with the client VLANs.
  const wlc = campusWlcs(allDevices).length > 0 && campusBlockOf(dev, allDevices).id === 1 ? wlcLinks(allDevices).find(l => l.dist.id === dev.id) : undefined
  const trunkVlans = ['10', ...(hasVoice ? ['20'] : []), ...(hasAp ? ['30'] : []), '99'].join(',')

  const vlanBlock = `vlan 10
  name DATA
${hasVoice ? `vlan 20
  name VOICE
` : ''}${hasAp ? `vlan ${WLAN_VLANS.ap.id}
  name ${WLAN_VLANS.ap.name}
` : ''}${wlc ? [WLAN_VLANS.corp, WLAN_VLANS.guest, WLAN_VLANS.wlc].map(v => `vlan ${v.id}
  name ${v.name}
`).join('') : ''}vlan 99
  name MGMT-NATIVE`

  if (isDist) {
    const stpPriority = isPrimary ? 4096 : 8192
    const hsrpPriority = isPrimary ? 110 : 90
    // Deterministic router-id loopback (campus dist range 10.255.3.x) — V-12
    // flagged OSPF routers with no loopback interface.
    const lo0ip = roleIp('10.255.3.1', RoleSlot.CampusLoopback, idx)
    // Z4 — platform-correct port allocation. A C9500-48Y4C is 48x25G in
    // chassis + a 4x100G uplink block: the peer-link and the core uplink
    // belong on the 100G ports, the access downlinks and the firewall
    // handoff on the 25G ports. Previously every one of these commands named
    // TenGigabitEthernet, a port type the chassis does not have.
    const upCount = dev.uplinks || 4
    const [peerLinkIf1, peerLinkIf2] = peerLinkPorts(dev)
    const coreUplinkIf = uplinkIf(dev, Math.min(3, upCount))
    // Firewall handoff eats the TOP of the host block (same discipline as the
    // border leaf, Z3), so it can never collide with the access downlinks.
    const fwLinks = fwHandoffPlan(dev, allDevices, 'distribution')
    const downlinkMax = campusDownlinkMax(dev, allDevices)
    const fwSegs = fwHandoffSegments(fwLinks)
    const fwHandoffBlock = fwLinks.length ? `
! ── FIREWALL HANDOFF (AN10) ──────────────────────────────────────────────────
! The firewall pair is one active/passive HA cluster whose inside address
! floats between the units, so both units sit in one transit VLAN here and
! this switch routes for it on an SVI. Z3: the segment is in OSPF and the
! default toward the firewall is originated from here.
${fwSegs.map(g => `vlan ${g.vlan}
 name FW-TRANSIT-${g.cluster + 1}`).join('\n')}
!
${fwLinks.map(x => `interface ${x.name}
  description FW-HANDOFF: ${x.fw.hostname}
  switchport mode access
  switchport access vlan ${x.vlan}
  spanning-tree portfast
  no shutdown`).join('\n!\n')}
!
${fwSegs.map(g => `interface Vlan${g.vlan}
  description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
  ip address ${g.ip} ${FW_HANDOFF_MASK}
  ip ospf 1 area 0
  no shutdown`).join('\n!\n')}
!
${fwSegs.map(g => `ip route 0.0.0.0 0.0.0.0 ${g.fwIp}`).join('\n')}
!
router ospf 1
${fwSegs.map(g => `  network ${g.net} ${FW_HANDOFF_WILDCARD} area 0`).join('\n')}
  default-information originate
!` : ''
    // AQ14: with a core in the design both uplinks are addressed /31s; without
    // one the port stays reserved for whatever this pair will uplink to.
    const coreLinks = campusCoreLinks(dev, allDevices)
    const coreUplinkBlock = coreLinks.length ? coreLinks.map((l, i) => `interface ${l.name}
  description UPLINK-TO-CORE-${i + 1}: ${l.peer.hostname} ${l.peerName}
  no switchport
  ip address ${l.localIp} 255.255.255.254
  ip ospf message-digest-key 1 md5 <CHANGE-ME-ospf-md5-key>
  ip ospf network point-to-point
  no shutdown`).join('\n!\n') : `interface ${coreUplinkIf}
  description UPLINK-TO-CORE
  no switchport
  ip address <CHANGE-ME-core-uplink-ip> <CHANGE-ME-core-uplink-mask>
  ip ospf message-digest-key 1 md5 <CHANGE-ME-ospf-md5-key>
  ip ospf network point-to-point
  no shutdown`
    const trackBlock = coreLinks.length > 1
      ? `! HSRP gives up the gateway only when BOTH core uplinks are down.
${coreLinks.map((l, i) => `track ${11 + i} interface ${l.name} line-protocol`).join('\n')}
track 1 list boolean or
${coreLinks.map((_, i) => `  object ${11 + i}`).join('\n')}`
      : `track 1 interface ${coreUplinkIf} line-protocol`
    const igmpBlock = needsIgmp ? `
! ── IGMP SNOOPING / QUERIER (voice/video app types present) ──────────────────
ip igmp snooping
ip igmp snooping querier
ip igmp snooping vlan 10 querier address <CHANGE-ME-igmp-querier-ip>
!` : ''
    const voiceSvi = hasVoice ? `!
interface Vlan20
  description VOICE-GATEWAY
  ip address <CHANGE-ME-vlan20-ip> <CHANGE-ME-vlan20-mask>
  ip helper-address <CHANGE-ME-dhcp-server-ip>
  no ip redirects
  standby version 2
  standby 20 ip <CHANGE-ME-vlan20-vip>
  standby 20 priority ${hsrpPriority}
  standby 20 preempt delay minimum 60
  standby 20 track 1 decrement 20
` : ''

    // AQ15: gateways for the AP VLAN and, on the controllers' pair, the WLANs.
    const wlSvi = (v: { id: number; name: string }, ip: string, mask: string, vip: string, extra = '') => `!
interface Vlan${v.id}
  description ${v.name}
  ip address ${ip} ${mask}
${extra}  no ip redirects
  standby version 2
  standby ${v.id} ip ${vip}
  standby ${v.id} priority ${hsrpPriority}
  standby ${v.id} preempt delay minimum 60
  standby ${v.id} track 1 decrement 20
`
    const helper = '  ip helper-address <CHANGE-ME-dhcp-server-ip>\n'
    const site = (v: { id: number; name: string }, extra = '') => wlSvi(v, `<CHANGE-ME-vlan${v.id}-ip>`, `<CHANGE-ME-vlan${v.id}-mask>`, `<CHANGE-ME-vlan${v.id}-vip>`, helper + extra)
    const wirelessSvis = `${hasAp ? `${site(WLAN_VLANS.ap)}! The AP scope must return option 43 (f104.<WLC address in hex>) so an access
! point can find its controller at ${WLAN_VLANS.wlc.ip}.
` : ''}${wlc ? `!
ip access-list extended GUEST-IN
  permit udp any any eq bootps
  permit udp any host <CHANGE-ME-dns-ip> eq domain
  deny   ip any 10.0.0.0 0.255.255.255
  deny   ip any 172.16.0.0 0.15.255.255
  deny   ip any 192.168.0.0 0.0.255.255
  permit ip any any
${site(WLAN_VLANS.corp)}${site(WLAN_VLANS.guest, '  ip access-group GUEST-IN in\n')}${wlSvi(WLAN_VLANS.wlc, ipAdd(WLAN_VLANS.wlc.net, idx + 1), '255.255.255.0', WLAN_VLANS.wlc.vip)}` : ''}`
    const wlcBlock = wlc ? `
! ── WIRELESS CONTROLLER ${wlc.wlc.hostname} (LACP, AQ15) ─────────────────────
interface Port-channel${WLC_PO}
  description WLC: ${wlc.wlc.hostname}
  switchport mode trunk
  switchport trunk native vlan 99
  switchport trunk allowed vlan ${WLAN_VLANS.corp.id},${WLAN_VLANS.guest.id},${WLAN_VLANS.wlc.id}
  spanning-tree portfast trunk
!
${wlc.pairs.map(x => `interface ${x.distIf}
  description WLC: ${wlc.wlc.hostname} ${x.wlcIf}
  switchport mode trunk
  switchport trunk native vlan 99
  switchport trunk allowed vlan ${WLAN_VLANS.corp.id},${WLAN_VLANS.guest.id},${WLAN_VLANS.wlc.id}
  channel-group ${WLC_PO} mode active
  no shutdown`).join('\n!\n')}
!` : ''
    const extraNets = [...(hasVoice ? [20] : []), ...(hasAp ? [WLAN_VLANS.ap.id] : []), ...(wlc ? [WLAN_VLANS.corp.id, WLAN_VLANS.guest.id] : [])]

    return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : Campus Distribution (HA pair with ${peerHostname})
! OS     : Cisco IOS-XE
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

${mgmtBlock(dev.hostname, 'Vlan99')}
!
! ── VLANs ─────────────────────────────────────────────────────────────────────
${vlanBlock}
!
ip routing
!
! ── SPANNING TREE — distribution is root / secondary-root for HA pair with ${peerHostname} ──
spanning-tree mode rapid-pvst
spanning-tree extend system-id
spanning-tree vlan 1-4094 priority ${stpPriority}
!
! ── SVIs + HSRPv2 (active/standby pair with ${peerHostname}) ─────────────────
interface Vlan10
  description DATA-GATEWAY
  ip address <CHANGE-ME-vlan10-ip> <CHANGE-ME-vlan10-mask>
  ip helper-address <CHANGE-ME-dhcp-server-ip>
  no ip redirects
  standby version 2
  standby 10 ip <CHANGE-ME-vlan10-vip>
  standby 10 priority ${hsrpPriority}
  standby 10 preempt delay minimum 60
  standby 10 authentication md5 key-string <CHANGE-ME-hsrp-key>
  standby 10 track 1 decrement 20
${voiceSvi}${wirelessSvis}!
! ── MGMT SVI (Vlan99 — the mgmt plane sources from this; C-1) ────────────────
! Z4/C-7: the .254 the access switches point at was owned by NOBODY, so the
! whole campus mgmt plane (and therefore RADIUS) was unreachable and every
! 802.1X port failed closed. HSRP on Vlan99 now actually owns that address.
interface Vlan99
  description MGMT
  ip address ${mgmtIp} 255.255.255.0
  standby version 2
  standby 99 ip ${mgmt.vip}
  standby 99 priority ${hsrpPriority}
  standby 99 preempt delay minimum 60
!
${trackBlock}
!
! ── LOOPBACK (router-id) ─────────────────────────────────────────────────────
interface Loopback0
  description ROUTER-ID
  ip address ${lo0ip} 255.255.255.255
!
! ── UPLINK TO CORE (routed, OSPF w/ md5 — C-5) ───────────────────────────────
${coreUplinkBlock}
!
! ── UNDERLAY: OSPF only (no IS-IS on campus) ─────────────────────────────────
router ospf 1
  router-id ${lo0ip}
  passive-interface default
${(coreLinks.length ? coreLinks.map(l => l.name) : [coreUplinkIf]).map(n => `  no passive-interface ${n}`).join('\n')}
  network ${lo0ip} 0.0.0.0 area 0
${coreLinks.length ? coreLinks.map(l => `  network ${l.net} 0.0.0.1 area 0`).join('\n') : '  network <CHANGE-ME-core-uplink-ip> <CHANGE-ME-wildcard> area 0'}
  network <CHANGE-ME-vlan10-ip> <CHANGE-ME-wildcard> area 0${extraNets.map(v => `
  network <CHANGE-ME-vlan${v}-ip> <CHANGE-ME-wildcard> area 0`).join('')}${wlc ? `
  network ${WLAN_VLANS.wlc.net} 0.0.0.255 area 0` : ''}
  ! Z4/C-7: the mgmt subnet was in NO network statement, so nothing outside
  ! the local VLAN could reach it — RADIUS, TACACS, syslog and NTP all dead.
  network ${mgmt.net} 0.0.0.255 area 0
  area 0 authentication message-digest
!
! ── DOWNLINK TRUNKS to access switches (C-2) ─────────────────────────────────
interface range ${hostIf(dev, 1)}-${downlinkMax}
  description DOWNLINK-TO-ACCESS
  switchport mode trunk
  switchport trunk native vlan 99
  switchport trunk allowed vlan ${trunkVlans}
  no shutdown
!${fwHandoffBlock}${wlcBlock}
! ── PEER LINK to ${peerHostname} (L2 trunk for SVI / HSRP heartbeat) ─────────
interface Port-channel${pairId}
  description PEER-LINK to ${peerHostname}
  switchport mode trunk
  switchport trunk native vlan 99
  switchport trunk allowed vlan ${trunkVlans}${wlc ? `,${WLAN_VLANS.corp.id},${WLAN_VLANS.guest.id},${WLAN_VLANS.wlc.id}` : ''}
!
interface ${peerLinkIf1}
  description PEER-LINK member 1 to ${peerHostname}
  switchport mode trunk
  channel-group ${pairId} mode active
!
interface ${peerLinkIf2}
  description PEER-LINK member 2 to ${peerHostname}
  switchport mode trunk
  channel-group ${pairId} mode active
!
${igmpBlock}
`
  }

  // ── Access switch ──────────────────────────────────────────────────────────
  // Z4 — a C9200-48P's uplinks are the C9200-NM-4X module (TenGigabitEthernet
  // 1/1/1-4), NOT front-panel copper: all 48 in-chassis ports stay access.
  const accessPorts = dev.uplinkStart ? accessUserMax(dev, allDevices) : Math.max(1, dev.ports - 2)
  const [accessUplink1, accessUplink2] = campusAccessUplinks(dev)
  const igmpBlock = needsIgmp ? `
! ── IGMP SNOOPING (voice/video app types present) ────────────────────────────
ip igmp snooping
ip igmp snooping vlan 10
${hasVoice ? 'ip igmp snooping vlan 20\n' : ''}!
` : ''

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : Campus Access (HA-uplink pair with ${peerHostname})
! OS     : Cisco IOS-XE
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

${mgmtBlock(dev.hostname, 'Vlan99')}
!
! ── VLANs ─────────────────────────────────────────────────────────────────────
${vlanBlock}
!
! ── SPANNING TREE — access is never root ──────────────────────────────────────
spanning-tree mode rapid-pvst
spanning-tree extend system-id
spanning-tree vlan 1-4094 priority 32768
spanning-tree portfast bpduguard default
!
! ── MGMT SVI (Vlan99 — the mgmt plane sources from this; C-1) ────────────────
interface Vlan99
  description MGMT
  ip address ${mgmtIp} 255.255.255.0
!
ip default-gateway ${mgmt.vip}
!
! ── DHCP SNOOPING / PORT SECURITY ─────────────────────────────────────────────
ip dhcp snooping
ip dhcp snooping vlan 10${hasVoice ? ',20' : ''}${hasAp ? ',30' : ''}
no ip dhcp snooping information option
!
! ── 802.1X / NAC (C-6) ────────────────────────────────────────────────────────
aaa authentication dot1x default group radius
aaa authorization network default group radius
radius server NAC-1
  address ipv4 <CHANGE-ME-radius-ip> auth-port 1812 acct-port 1813
  key <CHANGE-ME-radius-key>
dot1x system-auth-control
!
! ── ACCESS PORTS (edge — PortFast + BPDU Guard + 802.1X w/ MAB fallback) ──────
interface range ${hostIf(dev, 1)}-${accessPorts}
  switchport mode access
  switchport access vlan 10
${hasVoice ? '  switchport voice vlan 20\n' : ''}  switchport port-security
  switchport port-security maximum 2
  switchport port-security violation restrict
  authentication host-mode multi-auth
  authentication port-control auto
  dot1x pae authenticator
  mab
  ! Z4/C-7: without a critical-auth fallback a RADIUS outage locks every port.
  authentication event server dead action authorize vlan 10
  authentication event server alive action reinitialize
  spanning-tree portfast
  spanning-tree bpduguard enable
  ip dhcp snooping limit rate 15
  storm-control broadcast level 1.00
  no shutdown
!
${aps.length ? `! ── ACCESS POINTS (AP VLAN, MAB: add the AP MAC addresses to the RADIUS server) ───
${aps.map(x => `interface ${x.name}
  description AP: ${x.ap.hostname}
  switchport mode access
  switchport access vlan ${WLAN_VLANS.ap.id}
  authentication port-control auto
  mab
  authentication event server dead action authorize vlan ${WLAN_VLANS.ap.id}
  authentication event server alive action reinitialize
  power inline auto
  spanning-tree portfast
  spanning-tree bpduguard enable
  no shutdown`).join('\n!\n')}
!
` : ''}${igmpBlock}! ── UPLINKS to distribution (SPLIT trunks — one per dist member; the dist
! pair are standalone chassis, so a cross-chassis LACP MEC would suspend a
! member (C-3). STP blocks one path; HSRP + RPVST handle failover.) ──────────
interface ${accessUplink1}
  description UPLINK-1 to ${upPeer1}
  switchport mode trunk
  switchport trunk native vlan 99
  switchport trunk allowed vlan ${trunkVlans}
  ip dhcp snooping trust
  no shutdown
!
interface ${accessUplink2}
  description UPLINK-2 to ${upPeer2 ?? upPeer1}
  switchport mode trunk
  switchport trunk native vlan 99
  switchport trunk allowed vlan ${trunkVlans}
  ip dhcp snooping trust
  no shutdown
`
}

// ── Fortinet FortiOS ─────────────────────────────────────────────────────────

/**
 * FortiGate FGCP active/passive HA (AN10), per Fortinet's \`config system ha\`
 * reference: same group-id / group-name / mode / password and heartbeat
 * interfaces on every member, session pickup for stateful failover, and the
 * higher priority (with override disabled) preferred as primary. FGCP syncs
 * the data-plane configuration, so both units carry identical interfaces.
 */
function fortiGateHaBlock(dev: BOMDevice, allDevices: BOMDevice[], insidePorts: string[]): string {
  const where = clusterOf(dev, allDevices)
  if (!where || where.cluster.members.length < 2) return ''
  const c = where.cluster.index
  return `
# ── HA (FGCP active/passive, AN10) — peer: ${where.cluster.members[1 - where.member].hostname} ────────
config system ha
    set group-id ${c + 1}
    set group-name "FW-CLUSTER-${c + 1}"
    set mode a-p
    set password <CHANGE-ME-ha-password>
    set hbdev "ha1" 50 "ha2" 50
    set session-pickup enable
    set override disable
    set priority ${where.member === 0 ? 200 : 100}
    set monitor ${['port1', ...insidePorts].map(p => `"${p}"`).join(' ')}
    # FGCP synchronises interface config; the per-unit "mgmt" address is
    # kept local by reserving it as the HA management interface.
    set ha-mgmt-status enable
    set ha-direct enable
    config ha-mgmt-interfaces
        edit 1
            set interface "mgmt"
            set gateway <CHANGE-ME-oob-gateway>
        next
    end
end
`
}

function fortinetFirewallConfig(dev: BOMDevice, _idx: number, useCase: UseCase | '' = '', allDevices: BOMDevice[] = []): string {
  // AN8: one routed inside port per handoff (from the peers' own plans), all
  // in an INSIDE zone so the policies name the zone, not a single port.
  const handoffs = firewallHandoffs(dev, allDevices, useCase)
  const insidePorts = handoffs.length ? handoffs.map((_, i) => `port${2 + i}`) : ['port2']
  const e = firewallEdge(dev, allDevices)
  const dmzPort = `port${2 + insidePorts.length}`
  const hasLb = allDevices.some(d => d.subLayer === 'load-balancer')
  const wlanBlock = e.layer === 'perimeter' ? '' : fortiWirelessBlock(allDevices)
  const insideIfBlock = handoffs.length
    ? handoffs.map((h, i) => `    edit "${insidePorts[i]}"
        set mode static
        set ip ${h.fwIp}/${FW_HANDOFF_PREFIX}
        set allowaccess ping${wlanBlock ? ' fabric' : ''}
        set type physical
        set role lan
        set description "INSIDE: ${h.peer.hostname}"
    next`).join('\n')
    : `    edit "port2"
        set mode static
        set ip <CHANGE-ME-inside-ip>/30
        set allowaccess ping
        set type physical
        set role lan
    next`
  const insideRoutes = handoffs.flatMap((h, i) => firewallInsideNets(useCase, allDevices, h.peer).map((n, ni) => `    edit ${10 + ni * 100 + i}
        set dst ${n.net} ${n.mask}
        set gateway ${h.peerIp}
        set device "${insidePorts[i]}"
    next`)).join('\n')
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : ${e.layer === 'internal' ? 'Internal firewall' : 'Internet perimeter firewall'} (FortiGate NGFW)
# Model  : ${dev.model}
# OS     : Fortinet FortiOS 7.x
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

config system global
    set hostname "${dev.hostname}"
    set timezone 00
    set admintimeout 10
    set admin-ssh-v1 disable
    set admin-telnet disable
    set strong-crypto enable
    set password-policy-status enable
    set password-policy-min-length 12
    set password-policy-must-contain upper-case-letter lower-case-letter number non-alphanumeric
end
${fortiGateHaBlock(dev, allDevices, insidePorts)}
config system admin
    edit "admin"
        set password <CHANGE-ME-admin-password>
        set trusthost1 <CHANGE-ME-mgmt-subnet>/24
        set accprofile "super_admin"
    next
end

config user tacacs+
    edit "TACACS-PRIMARY"
        set server "<CHANGE-ME-tacacs-primary-ip>"
        set key <CHANGE-ME-tacacs-key>
        set authen-type auto
    next
end

config user group
    edit "TACACS-ADMINS"
        set member "TACACS-PRIMARY"
    next
end

config system admin
    edit "tacacs-admins"
        set remote-auth enable
        set wildcard enable
        set remote-group "TACACS-ADMINS"
        set accprofile "super_admin"
    next
end

config system interface
    edit "mgmt"
        set mode static
        set ip <CHANGE-ME-mgmt-ip>/24
        set allowaccess ping https ssh
        set type physical
        set role lan
    next
    edit "port1"
        set mode static
        set ip ${e.outside ? `${e.outside.ip}/${e.outside.prefix}` : '<CHANGE-ME-outside-ip>/<CHANGE-ME-outside-prefix>'}
        set allowaccess ping
        set type physical
        set role wan
    next
${insideIfBlock}${e.dmz ? `
    edit "${dmzPort}"
        set mode static
        set ip ${e.dmz.ip}/${e.dmz.prefix}
        set allowaccess ping
        set type physical
        set role dmz
        set description "DMZ"
    next` : ''}
end

config system zone
    edit "INSIDE"
        set interface ${insidePorts.map(x => `"${x}"`).join(' ')}
    next
end

config router static
    edit 1
        set gateway ${e.gateway ?? '<CHANGE-ME-default-gw>'}
        set device "port1"
    next${insideRoutes ? `\n${insideRoutes}` : ''}
end

config system dns
    set primary <CHANGE-ME-dns-ip>
    set secondary 8.8.4.4
end

config log syslogd setting
    set status enable
    set server "<CHANGE-ME-syslog-ip>"
    set facility local7
    set format default
end

config system ntp
    set ntpsync enable
    set type custom
    config ntpserver
        edit 1
            set server "<CHANGE-ME-ntp-primary>"
        next
        edit 2
            set server "<CHANGE-ME-ntp-secondary>"
        next
    end
end

config system snmp sysinfo
    set status enable
    set description "${dev.hostname} — NetDesign AI managed"
    set contact-info "<CHANGE-ME-noc-email>"
    set location "<CHANGE-ME-site-location>"
end

config system snmp user
    edit "netmon"
        set status enable
        set queries enable
        set query-port 161
        set notify-hosts <CHANGE-ME-nms-ip>
        set security-level auth-priv
        set auth-proto sha256
        set auth-pwd <CHANGE-ME-snmp-auth-pass>
        set priv-proto aes256
        set priv-pwd <CHANGE-ME-snmp-priv-pass>
    next
end
${wlanBlock}
${hasLb ? `config firewall address
    edit "DMZ-NET"
        set subnet 10.96.10.0 255.255.255.0
    next
end
` : ''}${e.dmz ? `config firewall vip
    edit "PUBLISH-WEB"
        set extip <CHANGE-ME-public-ip>
        set mappedip "${hasLb ? LB_ADDR.vip : '<CHANGE-ME-dmz-server-ip>'}"
        set extintf "port1"
    next
end
` : ''}# ── Firewall Policies ────────────────────────────────────────────────────────
config firewall policy
${e.dmz ? `    edit 10
        set name "Publish-Web"
        set srcintf "port1"
        set dstintf "${dmzPort}"
        set srcaddr "all"
        set dstaddr "PUBLISH-WEB"
        set action accept
        set schedule "always"
        set service "HTTP" "HTTPS"
        set logtraffic all
        set utm-status enable
        set ips-sensor "default"
        set ssl-ssh-profile "certificate-inspection"
    next
` : ''}${hasLb ? `    edit 11
        set name "DMZ-to-Servers"
        set srcintf "${e.hasDmz ? dmzPort : 'port1'}"
        set dstintf "INSIDE"
        set srcaddr "DMZ-NET"
        set dstaddr "all"
        set action accept
        set schedule "always"
        set service "HTTPS"
        set logtraffic all
        set utm-status enable
        set ips-sensor "default"
        set ssl-ssh-profile "certificate-inspection"
    next
` : ''}    edit 1
        set name "Allow-Outbound"
        set srcintf "INSIDE"
        set dstintf "port1"
        set srcaddr "all"
        set dstaddr "all"
        set action accept
        set schedule "always"
        set service "ALL"${e.nat ? '\n        set nat enable' : ''}
        set logtraffic all
        set utm-status enable
        set av-profile "default"
        set ips-sensor "default"
        set ssl-ssh-profile "certificate-inspection"
    next
    edit 2
        set name "Deny-Inbound"
        set srcintf "port1"
        set dstintf "INSIDE"
        set srcaddr "all"
        set dstaddr "all"
        set action deny
        set schedule "always"
        set service "ALL"
        set logtraffic all
    next${wlanBlock ? `
    edit 3
        set name "WLAN-Corp"
        set srcintf "${WLAN_VLANS.corp.name}"
        set dstintf "INSIDE" "port1"
        set srcaddr "all"
        set dstaddr "all"
        set action accept
        set schedule "always"
        set service "ALL"
        set logtraffic all
    next
    edit 4
        set name "WLAN-Guest-Internet-Only"
        set srcintf "${WLAN_VLANS.guest.name}"
        set dstintf "port1"
        set srcaddr "all"
        set dstaddr "all"
        set action accept
        set schedule "always"
        set service "ALL"
        set logtraffic all
    next` : ''}
end

# ── IPS / Application Control ────────────────────────────────────────────────
config ips sensor
    edit "default"
        set comment "Default IPS sensor — high security"
        config entries
            edit 1
                set rule all
                set action block
                set severity high critical
            next
        end
    next
end
`
}

// ── Catalyst 9800 wireless controller (AQ15) ─────────────────────────────────

function c9800Config(dev: BOMDevice, allDevices: BOMDevice[]): string {
  const wlcs = campusWlcs(allDevices)
  const m = Math.max(0, wlcs.findIndex(d => d.id === dev.id))
  const ha = wlcs.length > 1
  const link = wlcLinks(allDevices).find(l => l.wlc.id === dev.id)
  const { corp, guest, wlc } = WLAN_VLANS
  const members = link?.pairs.map(x => x.wlcIf) ?? [hostIf(dev, 0), hostIf(dev, 1)]
  // An SSO pair is one logical controller: the standby takes its whole
  // configuration from the active, so both artifacts carry the same name.
  const name = wlcs[0]?.hostname ?? dev.hostname
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}${ha ? ` (chassis ${m + 1} of the HA SSO pair ${wlcs.map(w => w.hostname).join(' / ')})` : ''}
! Role   : Wireless LAN Controller
! OS     : Cisco IOS-XE (Catalyst 9800, 17.15 or later for Wi-Fi 7 APs)
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════
${ha ? `!
! Exec commands, once per chassis before the configuration below:
!   chassis 1 renumber ${m + 1}
!   chassis ${m + 1} priority ${m === 0 ? 2 : 1}
! Cable RP to RP between the two controllers.
` : ''}
${mgmtBlock(name, `Vlan${wlc.id}`)}
!
vlan ${corp.id}
  name ${corp.name}
vlan ${guest.id}
  name ${guest.name}
vlan ${wlc.id}
  name ${wlc.name}
!
interface Port-channel1
  description UPLINK to ${link?.dist.hostname ?? 'distribution'}
  switchport mode trunk
  switchport trunk native vlan 99
  switchport trunk allowed vlan ${corp.id},${guest.id},${wlc.id}
!
${members.map((x, i) => `interface ${x}
  description UPLINK to ${link ? `${link.dist.hostname} ${link.pairs[i].distIf}` : 'distribution'}
  switchport mode trunk
  switchport trunk native vlan 99
  switchport trunk allowed vlan ${corp.id},${guest.id},${wlc.id}
  channel-group 1 mode active
  no shutdown`).join('\n!\n')}
!
interface Vlan${wlc.id}
  description ${wlc.name}
  ip address ${wlc.ip} 255.255.255.0
  no shutdown
!
ip route 0.0.0.0 0.0.0.0 ${wlc.vip}
!
wireless management interface Vlan${wlc.id}
wireless country <CHANGE-ME-country-code>
!${ha ? `
! ── HA SSO over the redundancy port, with RMI gateway checks ─────────────────
redundancy
  mode sso
redun-management interface Vlan${wlc.id} chassis 1 address ${wlc.rmi[0]} chassis 2 address ${wlc.rmi[1]}
management gateway-failover enable
!` : ''}
! ── RADIUS for WPA3-Enterprise ───────────────────────────────────────────────
radius server NAC-1
  address ipv4 <CHANGE-ME-radius-ip> auth-port 1812 acct-port 1813
  key <CHANGE-ME-radius-key>
!
aaa group server radius WLAN-RADIUS
  server name NAC-1
!
aaa authentication dot1x WLAN-DOT1X group WLAN-RADIUS
aaa accounting identity WLAN-ACCT start-stop group WLAN-RADIUS
!
! ── WLANs: WPA3-Enterprise for staff, Enhanced Open (OWE) for guests ─────────
wlan CORP 1 <CHANGE-ME-corp-ssid>
  no security wpa wpa2
  no security wpa akm dot1x
  security wpa wpa3
  security wpa akm dot1x-sha256
  security pmf mandatory
  security dot1x authentication-list WLAN-DOT1X
  no shutdown
!
wlan GUEST 2 <CHANGE-ME-guest-ssid>
  no security wpa wpa2
  no security wpa akm dot1x
  security wpa wpa3
  security wpa akm owe
  security pmf mandatory
  peer-blocking drop
  no shutdown
!
wireless profile policy CORP-POLICY
  aaa-override
  accounting-list WLAN-ACCT
  vlan ${corp.name}
  no shutdown
!
wireless profile policy GUEST-POLICY
  vlan ${guest.name}
  no shutdown
!
ap profile CAMPUS-AP
  mgmtuser username admin password 0 <CHANGE-ME-ap-password> secret 0 <CHANGE-ME-ap-secret>
!
wireless tag policy CAMPUS-WLANS
  wlan CORP policy CORP-POLICY
  wlan GUEST policy GUEST-POLICY
!
wireless tag site CAMPUS-SITE
  ap-profile CAMPUS-AP
!
! Every AP that joins gets the campus tags (${campusAps(allDevices).length} in this design).
ap filter name CAMPUS
  ap name-regex .*
  tag policy CAMPUS-WLANS
  tag site CAMPUS-SITE
ap filter priority 10 filter-name CAMPUS
!
`
}

/** FortiGate as the campus wireless controller (tunnel-mode SSIDs). */
function fortiWirelessBlock(allDevices: BOMDevice[]): string {
  const ap = campusAps(allDevices)[0]
  if (ap?.vendor !== 'Fortinet') return ''
  const platform = (/(\d{3}[A-Z])/.exec(ap.model) ?? [])[1] ?? '<CHANGE-ME-ap-platform>'
  const { corp, guest } = WLAN_VLANS
  return `
# ── WIRELESS CONTROLLER (AQ15) — ${campusAps(allDevices).length} FortiAPs, tunnel-mode SSIDs ────────
# APs find this FortiGate through DHCP option 138 (its inside address).
config wireless-controller setting
    set country <CHANGE-ME-country-code>
end
config user radius
    edit "NAC-1"
        set server "<CHANGE-ME-radius-ip>"
        set secret <CHANGE-ME-radius-key>
    next
end
config wireless-controller vap
    edit "${corp.name}"
        set ssid "<CHANGE-ME-corp-ssid>"
        set security wpa3-only-enterprise
        set pmf enable
        set auth radius
        set radius-server "NAC-1"
    next
    edit "${guest.name}"
        set ssid "<CHANGE-ME-guest-ssid>"
        set security owe
        set pmf enable
        set intra-vap-privacy enable
    next
end
config system interface
    edit "${corp.name}"
        set ip <CHANGE-ME-wlan-corp-gw> <CHANGE-ME-wlan-corp-mask>
        set allowaccess ping
    next
    edit "${guest.name}"
        set ip <CHANGE-ME-wlan-guest-gw> <CHANGE-ME-wlan-guest-mask>
        set allowaccess ping
    next
end
config system dhcp server
    edit 40
        set interface "${corp.name}"
        set default-gateway <CHANGE-ME-wlan-corp-gw>
        set netmask <CHANGE-ME-wlan-corp-mask>
        set dns-service default
        config ip-range
            edit 1
                set start-ip <CHANGE-ME-wlan-corp-dhcp-start>
                set end-ip <CHANGE-ME-wlan-corp-dhcp-end>
            next
        end
    next
    edit 50
        set interface "${guest.name}"
        set default-gateway <CHANGE-ME-wlan-guest-gw>
        set netmask <CHANGE-ME-wlan-guest-mask>
        set dns-service default
        config ip-range
            edit 1
                set start-ip <CHANGE-ME-wlan-guest-dhcp-start>
                set end-ip <CHANGE-ME-wlan-guest-dhcp-end>
            next
        end
    next
end
config wireless-controller wtp-profile
    edit "CAMPUS-AP"
        config platform
            set type ${platform}
        end
        config radio-1
            set vap-all tunnel
        end
        config radio-2
            set vap-all tunnel
        end
        config radio-3
            set vap-all tunnel
        end
    next
end
`
}

// ── Campus core (AQ14) — IOS-XE, EOS, AOS-CX, EXOS ───────────────────────────
// Juniper and FortiSwitch cores are a branch of their campus generators, which
// carry the management plane inline.

interface CoreCtx {
  idx: number; lo: string; links: CampusCoreLink[]
  icl?: { peer: BOMDevice; localIp: string; peerIp: string }
  iclPorts: string[]; segs: FwHandoffSegment[]; fwLinks: FwHandoffLink[]
}

function coreCtx(dev: BOMDevice, idx: number, allDevices: BOMDevice[]): CoreCtx {
  idx = roleIndex(dev, allDevices, idx)
  const fwLinks = fwHandoffPlan(dev, allDevices, 'core')
  return {
    idx, lo: campusCoreLoopback(idx), links: campusCoreLinks(dev, allDevices),
    icl: coreInterconnect(dev, allDevices), iclPorts: peerLinkPorts(dev), segs: fwHandoffSegments(fwLinks), fwLinks,
  }
}

function coreBanner(dev: BOMDevice, os: string, peer?: BOMDevice, c = '!'): string {
  return `${c} ═══════════════════════════════════════════════════════════════
${c} Device : ${dev.hostname}
${c} Role   : Campus Core${peer ? ` (routed pair with ${peer.hostname})` : ''}
${c} OS     : ${os}
${c} Model  : ${dev.model}
${c} Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
${c} ═══════════════════════════════════════════════════════════════`
}

function campusCoreConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[]): string {
  const c = coreCtx(dev, idx, allDevices)
  switch (dev.vendor) {
    case 'Arista': return aristaCoreConfig(dev, c)
    case 'HPE Aruba': return arubaCoreConfig(dev, c)
    case 'Extreme Networks': return extremeCoreConfig(dev, c)
    default: return iosxeCoreConfig(dev, c)
  }
}

function iosxeCoreConfig(dev: BOMDevice, { lo, links, icl, iclPorts, segs, fwLinks }: CoreCtx): string {
  return `${coreBanner(dev, 'Cisco IOS-XE', icl?.peer)}

${mgmtBlock(dev.hostname, 'Loopback0')}
!
interface Loopback0
  description ROUTER-ID / MGMT-SOURCE
  ip address ${lo} 255.255.255.255
!
! ── DISTRIBUTION LINKS (routed /31, OSPF point-to-point) ─────────────────────
${links.map(l => `interface ${l.name}
  description TO-DISTRIBUTION: ${l.peer.hostname} ${l.peerName}
  no switchport
  ip address ${l.localIp} 255.255.255.254
  ip ospf message-digest-key 1 md5 <CHANGE-ME-ospf-md5-key>
  ip ospf network point-to-point
  no shutdown`).join('\n!\n')}
!${icl ? `
! ── CORE INTERCONNECT to ${icl.peer.hostname} ────────────────────────────────
vlan ${CORE_ICL.vlan}
  name ${CORE_ICL.name}
!
interface Port-channel1
  description CORE-INTERCONNECT to ${icl.peer.hostname}
  switchport mode trunk
  switchport trunk allowed vlan ${CORE_ICL.vlan}
!
${iclPorts.map(p => `interface ${p}
  description CORE-INTERCONNECT member to ${icl.peer.hostname}
  switchport mode trunk
  switchport trunk allowed vlan ${CORE_ICL.vlan}
  channel-group 1 mode active
  no shutdown`).join('\n!\n')}
!
interface Vlan${CORE_ICL.vlan}
  description ${CORE_ICL.name}
  ip address ${icl.localIp} 255.255.255.254
  ip ospf message-digest-key 1 md5 <CHANGE-ME-ospf-md5-key>
  ip ospf network point-to-point
  no shutdown
!` : ''}${segs.map(g => `
! ── FIREWALL HANDOFF: one transit VLAN per HA cluster, both units in it ──────
vlan ${g.vlan}
  name FW-TRANSIT-${g.cluster + 1}
!
interface Vlan${g.vlan}
  description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
  ip address ${g.ip} ${FW_HANDOFF_MASK}
  no shutdown
!
ip route 0.0.0.0 0.0.0.0 ${g.fwIp}
!`).join('')}${fwLinks.map(x => `
interface ${x.name}
  description FW-HANDOFF: ${x.fw.hostname}
  switchport mode access
  switchport access vlan ${x.vlan}
  spanning-tree portfast
  no shutdown
!`).join('')}
ip routing
!
spanning-tree mode rapid-pvst
!
router ospf 1
  router-id ${lo}
  passive-interface default
${links.map(l => `  no passive-interface ${l.name}`).join('\n')}${icl ? `
  no passive-interface Vlan${CORE_ICL.vlan}` : ''}
  network ${lo} 0.0.0.0 area 0
${links.map(l => `  network ${l.net} 0.0.0.1 area 0`).join('\n')}${icl ? `
  network ${CORE_ICL.net} 0.0.0.1 area 0` : ''}${segs.map(g => `
  network ${g.net} ${FW_HANDOFF_WILDCARD} area 0`).join('')}
  area 0 authentication message-digest${segs.length ? `
  default-information originate` : ''}
!
`
}

function aristaCoreConfig(dev: BOMDevice, { lo, links, icl, iclPorts, segs, fwLinks }: CoreCtx): string {
  const p2p = `   ip ospf network point-to-point
   ip ospf authentication message-digest
   ip ospf message-digest-key 1 md5 <CHANGE-ME-ospf-md5-key>`
  return `${coreBanner(dev, 'Arista EOS', icl?.peer)}

hostname ${dev.hostname}
!
${eosMgmtBlock()}
!
ip routing
!
spanning-tree mode rapid-pvst
!
interface Loopback0
   description ROUTER-ID
   ip address ${lo}/32
!
! ── DISTRIBUTION LINKS (routed /31, OSPF point-to-point) ─────────────────────
${links.map(l => `interface ${l.name}
   description TO-DISTRIBUTION: ${l.peer.hostname} ${l.peerName}
   no switchport
   ip address ${l.localIp}/31
${p2p}
!`).join('\n')}${icl ? `
! ── CORE INTERCONNECT to ${icl.peer.hostname} ────────────────────────────────
vlan ${CORE_ICL.vlan}
   name ${CORE_ICL.name}
!
interface Port-Channel1
   description CORE-INTERCONNECT to ${icl.peer.hostname}
   switchport mode trunk
   switchport trunk allowed vlan ${CORE_ICL.vlan}
!
${iclPorts.map(p => `interface ${p}
   description CORE-INTERCONNECT member to ${icl.peer.hostname}
   channel-group 1 mode active
!`).join('\n')}
interface Vlan${CORE_ICL.vlan}
   description ${CORE_ICL.name}
   ip address ${icl.localIp}/31
${p2p}
!` : ''}${segs.map(g => `
! ── FIREWALL HANDOFF: one transit VLAN per HA cluster, both units in it ──────
vlan ${g.vlan}
   name FW-TRANSIT-${g.cluster + 1}
interface Vlan${g.vlan}
   description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
   ip address ${g.ip}/${FW_HANDOFF_PREFIX}
!
ip route 0.0.0.0/0 ${g.fwIp}
!`).join('')}${fwLinks.map(x => `
interface ${x.name}
   description FW-HANDOFF: ${x.fw.hostname}
   switchport mode access
   switchport access vlan ${x.vlan}
   spanning-tree portfast
!`).join('')}
router ospf 1
   router-id ${lo}
   network ${lo}/32 area 0.0.0.0
${links.map(l => `   network ${l.net}/31 area 0.0.0.0`).join('\n')}${icl ? `
   network ${CORE_ICL.net}/31 area 0.0.0.0` : ''}${segs.map(g => `
   passive-interface Vlan${g.vlan}
   network ${g.net}/${FW_HANDOFF_PREFIX} area 0.0.0.0`).join('')}
   max-lsa 12000${segs.length ? `
   default-information originate` : ''}
!
lldp run
`
}

/** AOS-CX OSPF settings of a routed point-to-point campus link. */
const ARUBA_P2P_OSPF = `    ip ospf 1 area 0.0.0.0
    ip ospf network point-to-point
    ip ospf authentication message-digest
    ip ospf message-digest-key 1 md5 plaintext <CHANGE-ME-ospf-md5-key>`

function arubaCoreConfig(dev: BOMDevice, { lo, links, icl, iclPorts, segs, fwLinks }: CoreCtx): string {
  return `${coreBanner(dev, 'ArubaOS-CX 10.x', icl?.peer)}

${arubaMgmtBlock(dev.hostname)}
spanning-tree
!
router ospf 1
    router-id ${lo}
    area 0.0.0.0${segs.length ? `
    default-information originate` : ''}
!
interface loopback 0
    ip address ${lo}/32
    ip ospf 1 area 0.0.0.0
!
! ── DISTRIBUTION LINKS (routed /31, OSPF point-to-point) ─────────────────────
${links.map(l => `interface ${l.name}
    no shutdown
    description TO-DISTRIBUTION: ${l.peer.hostname} ${l.peerName}
    routing
    ip address ${l.localIp}/31
${ARUBA_P2P_OSPF}
!`).join('\n')}${icl ? `
! ── CORE INTERCONNECT to ${icl.peer.hostname} ────────────────────────────────
vlan ${CORE_ICL.vlan}
    name ${CORE_ICL.name}
interface lag 1
    no shutdown
    description CORE-INTERCONNECT to ${icl.peer.hostname}
    no routing
    vlan trunk native 1
    vlan trunk allowed ${CORE_ICL.vlan}
    lacp mode active
${iclPorts.map(p => `interface ${p}
    no shutdown
    description CORE-INTERCONNECT member to ${icl.peer.hostname}
    lag 1`).join('\n')}
interface vlan ${CORE_ICL.vlan}
    description ${CORE_ICL.name}
    ip address ${icl.localIp}/31
${ARUBA_P2P_OSPF}
!` : ''}${segs.map(g => `
! ── FIREWALL HANDOFF: one transit VLAN per HA cluster, both units in it ──────
vlan ${g.vlan}
    name FW-TRANSIT-${g.cluster + 1}
interface vlan ${g.vlan}
    description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
    ip address ${g.ip}/${FW_HANDOFF_PREFIX}
    ip ospf 1 area 0.0.0.0
    ip ospf passive
!
ip route 0.0.0.0/0 ${g.fwIp}
!`).join('')}${fwLinks.map(x => `
interface ${x.name}
    no shutdown
    description FW-HANDOFF: ${x.fw.hostname}
    no routing
    vlan access ${x.vlan}
!`).join('')}
`
}

/** EXOS: one untagged VLAN per routed link. */
function exosP2p(vlan: string, port: string, ip: string, desc: string): string {
  return `create vlan ${vlan}
configure vlan Default delete ports ${port}
configure vlan ${vlan} add ports ${port} untagged
configure vlan ${vlan} ipaddress ${ip} 255.255.255.254
enable ipforwarding vlan ${vlan}
configure ports ${port} description-string "${desc}"`
}
function exosP2pOspf(vlan: string): string {
  return `configure ospf add vlan ${vlan} area 0.0.0.0 link-type point-to-point
configure ospf vlan ${vlan} authentication md5 1 <CHANGE-ME-ospf-md5-key>`
}

function extremeCoreConfig(dev: BOMDevice, { lo, links, icl, iclPorts, segs, fwLinks }: CoreCtx): string {
  return `${coreBanner(dev, 'Extreme Switch Engine (EXOS) 32.x', icl?.peer, '#')}

${exosMgmtBlock(dev)}
# ── Loopback (router-id) ─────────────────────────────────────────────────────
create vlan Loopback0
enable loopback-mode vlan Loopback0
configure vlan Loopback0 ipaddress ${lo} 255.255.255.255
#
# ── Distribution links (routed /31, OSPF point-to-point) ─────────────────────
${links.map((l, i) => exosP2p(`TO-DIST-${i + 1}`, l.name, l.localIp, `TO-DISTRIBUTION: ${l.peer.hostname}`)).join('\n')}
${icl ? `#
# ── Core interconnect to ${icl.peer.hostname} (LACP) ─────────────────────────
enable sharing ${iclPorts[0]} grouping ${iclPorts.join('-')} algorithm address-based L3 lacp
create vlan ${CORE_ICL.name} tag ${CORE_ICL.vlan}
configure vlan ${CORE_ICL.name} add ports ${iclPorts[0]} tagged
configure vlan ${CORE_ICL.name} ipaddress ${icl.localIp} 255.255.255.254
enable ipforwarding vlan ${CORE_ICL.name}
` : ''}${segs.length ? `#
# ── Firewall handoff: one transit VLAN per HA cluster, both units in it ──────
${segs.map(g => `create vlan FW-TRANSIT-${g.cluster + 1} tag ${g.vlan}
configure vlan Default delete ports ${g.ports.join(',')}
configure vlan FW-TRANSIT-${g.cluster + 1} add ports ${g.ports.join(',')} untagged
configure vlan FW-TRANSIT-${g.cluster + 1} ipaddress ${g.ip} ${FW_HANDOFF_MASK}
enable ipforwarding vlan FW-TRANSIT-${g.cluster + 1}
configure iproute add default ${g.fwIp}`).join('\n')}
${fwLinks.map(x => `configure ports ${x.name} description-string "FW-HANDOFF: ${x.fw.hostname}"`).join('\n')}
` : ''}#
# ── OSPF ─────────────────────────────────────────────────────────────────────
configure ospf routerid ${lo}
configure ospf add vlan Loopback0 area 0.0.0.0 passive
${links.map((_, i) => exosP2pOspf(`TO-DIST-${i + 1}`)).join('\n')}${icl ? `
${exosP2pOspf(CORE_ICL.name)}` : ''}${segs.map(g => `
configure ospf add vlan FW-TRANSIT-${g.cluster + 1} area 0.0.0.0 passive`).join('')}${segs.length ? `
enable ospf export static cost 10 type ase-type-2` : ''}
enable ospf
`
}

// ── Fortinet FortiSwitch Campus (distribution / access) ──────────────────────

function fortinetCampusConfig(dev: BOMDevice, idx: number, appTypes: AppType[] = [], allDevices: BOMDevice[] = []): string {
  const mgmtIp = campusMgmtIp(dev, allDevices, idx)
  idx = roleIndex(dev, allDevices, idx)
  const { data, voice } = CAMPUS_VLANS
  const { mgmt } = campusBlockOf(dev, allDevices)
  const isDist = dev.subLayer === 'distribution'
  const isCore = dev.subLayer === 'core'
  const role = isCore ? 'Campus Core (FortiSwitch)' : isDist ? 'Campus Distribution (FortiSwitch)' : 'Campus Access (FortiSwitch)'
  const hasVoice = appTypes.includes('voice')
  // AN7: SVIs used to be 10.<10+idx>.x — every switch in its own /16, so the
  // two distribution switches shared no subnet and VRRP could never form, and
  // access switches pointed their default at an address nothing owned.
  const vrrpPrio = haPairInfo(dev, idx, allDevices).isPrimary ? 200 : 100
  const hasAp = campusAps(allDevices).length > 0
  const allowed = [data.id, ...(hasVoice ? [voice.id] : []), ...(hasAp ? [WLAN_VLANS.ap.id] : []), mgmt.id].join(',')
  const relay = `
        set dhcp-relay-service enable
        set dhcp-relay-ip "<CHANGE-ME-dhcp-server-ip>"`
  // First uplink port — FortiSwitch uplinks follow the access ports (a
  // T1024E is 24 + 4: its first uplink is port25, not the port49 hardcoded
  // before).
  const upPort = `port${(dev.ports || 48) + 1}`
  // AN8: firewall handoff (Cisco parity). FortiSwitch routes on SVIs, so each
  // handoff is a dedicated transit VLAN carried untagged on its port.
  const fwLinks = isCore ? fwHandoffPlan(dev, allDevices, 'core') : isDist ? fwHandoffPlan(dev, allDevices, 'distribution') : []
  // AQ14: FortiSwitch routes on SVIs, so each core↔distribution /31 is a VLAN
  // of its own, untagged on that link's port.
  const coreLinks = isCore || isDist ? campusCoreLinks(dev, allDevices) : []
  const icl = isCore ? coreInterconnect(dev, allDevices) : undefined
  // AN12: the OSPF router-id was set but no interface carried it, so the
  // router-id was unreachable and the switch had no stable address for
  // management services or troubleshooting. It now lives on a real loopback.
  const lo0ip = isCore ? campusCoreLoopback(idx) : roleIp('10.255.3.1', RoleSlot.CampusLoopback, idx)
  const p2p = [
    ...coreLinks.map((l, i) => ({ svi: `p2p${i + 1}`, vlan: l.vlan, ip: l.localIp, net: l.net, port: l.name, desc: `${isCore ? 'TO-DISTRIBUTION' : `UPLINK-TO-CORE-${i + 1}`}: ${l.peer.hostname}` })),
    ...(icl ? [{ svi: 'core-icl', vlan: CORE_ICL.vlan, ip: icl.localIp, net: CORE_ICL.net, port: 'core-icl', desc: `${CORE_ICL.name} to ${icl.peer.hostname}` }] : []),
  ]
  const p2pBlock = p2p.length ? `# ── ${isCore ? 'DISTRIBUTION LINKS + CORE INTERCONNECT' : 'UPLINKS TO CORE'} (routed /31s, AQ14) ──────────
${icl ? `config switch trunk
    edit "core-icl"
        set mode lacp-active
        set members ${peerLinkPorts(dev).map(x => `"${x}"`).join(' ')}
    next
end
` : ''}config switch vlan${p2p.map(x => `
    edit ${x.vlan}
        set description "${x.desc}"
    next`).join('')}
end
config system interface${p2p.map(x => `
    edit "${x.svi}"
        set vdom "root"
        set ip ${x.ip} 255.255.255.254
        set allowaccess ping
        set vlanid ${x.vlan}
        set interface "internal"
    next`).join('')}
end
config switch interface${p2p.map(x => `
    edit "${x.port}"
        set description "${x.desc}"
        set native-vlan ${x.vlan}
        set stp-state disabled
    next`).join('')}
end
` : ''
  const ospfIfs = (p2p.length ? p2p.map(x => ({ name: x.svi, intf: x.svi, auth: true })) : [{ name: 'core-uplink', intf: upPort, auth: false }])
    .map(x => `
        edit "${x.name}"
            set interface "${x.intf}"
            set network-type point-to-point
            set dead-interval 12
            set hello-interval 3
            set bfd enable${x.auth ? `
            set authentication md5
            config md5-keys
                edit 1
                    set key-string <CHANGE-ME-ospf-md5-key>
                next
            end` : ''}
        next`).join('')

  // VLAN database — Data + Mgmt always; Voice when the voice app type is set.
  const vlanDb = isCore ? '# Services VLANs only — no user VLAN reaches the core.' : `config switch vlan
    edit ${data.id}
        set description "${data.name}"
    next${hasVoice ? `
    edit ${voice.id}
        set description "${voice.name}"
    next` : ''}${hasAp ? `
    edit ${WLAN_VLANS.ap.id}
        set description "${WLAN_VLANS.ap.name}"
    next` : ''}
    edit ${mgmt.id}
        set description "${mgmt.name}"
    next
end`

  // Distribution gets L3 SVIs with VRRP first-hop redundancy + OSPF uplinks;
  // access is pure L2 with FortiLink trunk uplinks to the distribution pair.
  const distSvis = `    edit "vlan${data.id}"
        set vdom "root"
        set ip <CHANGE-ME-vlan${data.id}-ip> <CHANGE-ME-vlan${data.id}-mask>
        set allowaccess ping
        set vlanid ${data.id}${relay}
        set interface "internal"
        config vrrp
            edit ${data.id}
                set vrip <CHANGE-ME-vlan${data.id}-vip>
                set priority ${vrrpPrio}
                set adv-interval 1
                set preempt enable
            next
        end
    next${hasVoice ? `
    edit "vlan${voice.id}"
        set vdom "root"
        set ip <CHANGE-ME-vlan${voice.id}-ip> <CHANGE-ME-vlan${voice.id}-mask>
        set allowaccess ping
        set vlanid ${voice.id}${relay}
        set interface "internal"
        config vrrp
            edit ${voice.id}
                set vrip <CHANGE-ME-vlan${voice.id}-vip>
                set priority ${vrrpPrio}
                set preempt enable
            next
        end
    next` : ''}${hasAp ? `
    edit "vlan${WLAN_VLANS.ap.id}"
        set vdom "root"
        set ip <CHANGE-ME-vlan${WLAN_VLANS.ap.id}-ip> <CHANGE-ME-vlan${WLAN_VLANS.ap.id}-mask>
        set allowaccess ping
        set vlanid ${WLAN_VLANS.ap.id}${relay}
        set interface "internal"
        config vrrp
            edit ${WLAN_VLANS.ap.id}
                set vrip <CHANGE-ME-vlan${WLAN_VLANS.ap.id}-vip>
                set priority ${vrrpPrio}
                set preempt enable
            next
        end
    next` : ''}
    edit "vlan${mgmt.id}"
        set vdom "root"
        set ip ${mgmtIp} 255.255.255.0
        set allowaccess ping https ssh
        set vlanid ${mgmt.id}
        set interface "internal"
        config vrrp
            edit ${mgmt.id}
                set vrip ${mgmt.vip}
                set priority ${vrrpPrio}
                set preempt enable
            next
        end
    next
`
  const l3Block = isDist || isCore
    ? `${p2pBlock}# ── L3 SVIs + VRRP (first-hop redundancy) ───────────────────────────────────
config system interface
    edit "loopback0"
        set vdom "root"
        set type loopback
        set ip ${lo0ip} 255.255.255.255
        set allowaccess ping
    next
${isCore ? '' : distSvis}end

# ── OSPF underlay to campus core ────────────────────────────────────────────
config router ospf
    set router-id ${lo0ip}
    config area
        edit 0.0.0.0
        next
    end
    config ospf-interface${ospfIfs}
    end
    config network${isCore ? '' : `
        edit 1
            set prefix ${mgmt.net} 255.255.255.0
        next`}${p2p.map((x, i) => `
        edit ${20 + i}
            set prefix ${x.net} 255.255.255.254
        next`).join('')}
        edit 9
            set prefix ${lo0ip} 255.255.255.255
        next${isCore ? '' : `
        edit 2
            set prefix <CHANGE-ME-vlan${data.id}-network> <CHANGE-ME-vlan${data.id}-mask>
        next${[...(hasVoice ? [voice.id] : []), ...(hasAp ? [WLAN_VLANS.ap.id] : [])].map(v => `
        edit ${100 + v}
            set prefix <CHANGE-ME-vlan${v}-network> <CHANGE-ME-vlan${v}-mask>
        next`).join('')}`}${fwHandoffSegments(fwLinks).map((g, gi) => `
        edit ${3 + gi}
            set prefix ${g.net} ${FW_HANDOFF_MASK}
        next`).join('')}
    end${fwLinks.length ? `
    config redistribute "static"
        set status enable
    end
    set default-information-originate enable` : ''}
end${fwLinks.length ? `

# ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster — both units in
#    it, the switch routes on an SVI; the firewall holds the floating .2) ────
config switch vlan${fwHandoffSegments(fwLinks).map(g => `
    edit ${g.vlan}
        set description "FW-TRANSIT-${g.cluster + 1}"
    next`).join('')}
end
config system interface${fwHandoffSegments(fwLinks).map(g => `
    edit "fwh${g.cluster + 1}"
        set vdom "root"
        set ip ${g.ip} ${FW_HANDOFF_MASK}
        set allowaccess ping
        set vlanid ${g.vlan}
        set interface "internal"
    next`).join('')}
end
config switch interface${fwLinks.map(x => `
    edit "${x.name}"
        set native-vlan ${x.vlan}
        set description "FW-HANDOFF: ${x.fw.hostname}"
        set stp-state disabled
    next`).join('')}
end
config router static${fwHandoffSegments(fwLinks).map(g => `
    edit ${10 + g.cluster}
        set gateway ${g.fwIp}
        set device "fwh${g.cluster + 1}"
    next`).join('')}
end` : ''}`
    : `# ── Access layer — L2 only, default GW via distribution VRRP VIP ─────────────
config system interface
    edit "vlan${mgmt.id}"
        set vdom "root"
        set ip ${mgmtIp} 255.255.255.0
        set allowaccess ping https ssh
        set vlanid ${mgmt.id}
        set interface "internal"
    next
end

config router static
    edit 1
        set gateway ${mgmt.vip}
        set device "vlan${mgmt.id}"
    next
end`

  // Access edge ports: PoE + port-security; voice VLAN tagging when enabled.
  const edgePorts = isCore ? '# Core ports are configured above: no access or trunk edge.' : isDist
    ? `# ── Downlink trunks to access switches (FortiLink) ──────────────────────────
# AP3: every access-facing port; FortiSwitchOS has no interface range, so
# each is listed (only port1 was configured before).
config switch interface${Array.from({ length: campusDownlinkMax(dev, allDevices) }, (_, i) => `
    edit "${campusDownlinkPort(dev, i + 1)}"
        set native-vlan ${mgmt.id}
        set allowed-vlans ${allowed}
        set stp-state enabled
        set edge-port disabled
    next`).join('')}
end`
    : `# ── Access edge ports — 802.1X + PoE+ + port-security ────────────────────────
config switch interface${Array.from({ length: accessUserMax(dev, allDevices) }, (_, i) => `
    edit "port${i + 1}"
        set native-vlan ${data.id}${hasVoice ? `
        set voice-vlan ${voice.id}` : ''}
        set stp-state enabled
        set edge-port enabled
        set stp-bpdu-guard enabled
        set poe-status enable
        set poe-max-power 30000
        set security-mode 802.1X
    next`).join('')}${accessApPorts(dev, allDevices).map(x => `
    edit "${x.name}"
        set description "AP: ${x.ap.hostname}"
        set native-vlan ${WLAN_VLANS.ap.id}
        set stp-state enabled
        set edge-port enabled
        set stp-bpdu-guard enabled
        set poe-status enable
        set security-mode mac-based
    next`).join('')}
end

# ── Uplink trunks to distribution — split, one to each member (AP3) ─────────
config switch interface${campusAccessUplinks(dev).map((u, i) => `
    edit "${u}"
        set description "UPLINK-${i + 1} to ${campusUplinkPeers(dev, allDevices)[i] ?? 'distribution'}"
        set native-vlan ${mgmt.id}
        set allowed-vlans ${allowed}
        set stp-state enabled
        set edge-port disabled
    next`).join('')}
end`

  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : ${role}
# Model  : ${dev.model}
# OS     : Fortinet FortiSwitchOS 7.x (FortiLink-managed)
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

config system global
    set hostname "${dev.hostname}"
    set timezone 00
    set admin-ssh-v1 disable
    set admin-telnet disable
    set strong-crypto enable
    set admintimeout 10
end

config system admin
    edit "admin"
        set password <CHANGE-ME-admin-password>
        set accprofile "super_admin"
    next
end

config user tacacs+
    edit "TACACS-PRIMARY"
        set server "<CHANGE-ME-tacacs-primary-ip>"
        set key <CHANGE-ME-tacacs-key>
        set authen-type auto
    next
end

config user group
    edit "TACACS-ADMINS"
        set member "TACACS-PRIMARY"
    next
end

config system admin
    edit "tacacs-admins"
        set remote-auth enable
        set wildcard enable
        set remote-group "TACACS-ADMINS"
        set accprofile "super_admin"
    next
end

# ── Management ──────────────────────────────────────────────────────────────
config system dns
    set primary <CHANGE-ME-dns-ip>
end

config log syslogd setting
    set status enable
    set server "<CHANGE-ME-syslog-ip>"
    set facility local7
end

config system ntp
    set ntpsync enable
    set type custom
    config ntpserver
        edit 1
            set server "<CHANGE-ME-ntp-primary>"
        next
    end
end

config system snmp sysinfo
    set status enable
    set contact-info "<CHANGE-ME-noc-email>"
    set location "<CHANGE-ME-site-location>"
end

config system snmp user
    edit "netmon"
        set status enable
        set queries enable
        set security-level auth-priv
        set auth-proto sha256
        set auth-pwd <CHANGE-ME-snmp-auth-pass>
        set priv-proto aes256
        set priv-pwd <CHANGE-ME-snmp-priv-pass>
    next
end

# ── VLAN database ───────────────────────────────────────────────────────────
${vlanDb}

# ── Spanning Tree (MSTP) ────────────────────────────────────────────────────
config switch stp settings
    set status enable
    set revision 1
    set forward-time 15
    set max-age 20
end
config switch stp instance
    edit "0"
        set priority ${isDist ? '4096' : '32768'}
    next
end

${l3Block}

${edgePorts}

# ── Storm control + LLDP ────────────────────────────────────────────────────
config switch storm-control
    set rate 500
    set broadcast enable
    set unknown-unicast enable
    set unknown-multicast enable
end

config switch lldp settings
    set status enable
    set management-interface internal
end
`
}

// ── Dell EMC OS10 ────────────────────────────────────────────────────────────

function dellOs10SwitchConfig(dev: BOMDevice, idx: number, isGpu = false, allDevices: BOMDevice[] = [], appTypes: AppType[] = [], useCase: UseCase | '' = ''): string {
  idx = roleIndex(dev, allDevices, idx)
  const segs = overlaySegments(appTypes)
  const t = TENANT_OVERLAY
  const dci = useCase === 'multisite'
  // With storage selected the server ports carry the storage VLANs tagged.
  const hostVlans = segs.length > 1 ? `  switchport mode trunk
  switchport access vlan ${segs[0].vlan}
  switchport trunk allowed vlan ${segs.slice(1).map(g => g.vlan).join(',')}` : '  switchport access vlan 10'
  const isSpine = dev.subLayer === 'spine'
  // Z8 — real identity + real peers, the treatment X1/X3/X4 gave the other
  // vendors. Dell shipped `router bgp <CHANGE-ME-asn>` on BOTH roles (so even
  // if an operator filled them in, identical ASNs make eBGP impossible) and
  // `neighbor <CHANGE-ME-spine1-ip>` placeholders, so the fabric was dead.
  const asn = isSpine ? 65000 : 65000 + Math.floor(idx / 2) + 1
  const lo0ip = isSpine
    ? roleIp('10.255.1.1', RoleSlot.SpineLoopback, idx)
    : roleIp('10.255.2.1', RoleSlot.LeafLoopback, idx)
  const dellLinks = closFabricLinks(isSpine ? 'spine' : 'leaf', dev, allDevices)
  const dellFabricIfaces = dellLinks.map(l => `interface ${fabricPort(dev, isSpine ? 'spine' : 'leaf', l.ifIndex).name}
  description ${isSpine ? 'DOWNLINK' : 'UPLINK'}: ${l.peerHostname}
  no switchport
  mtu 9216
  ip address ${l.localIp}
  no shutdown
!`).join('\n')
  const dellLeafPeers = allDevices
    .filter(d => d.subLayer === 'leaf')
    .map((_d, i) => `  neighbor ${roleIp('10.255.2.1', RoleSlot.LeafLoopback, i)}
    remote-as ${65000 + Math.floor(i / 2) + 1}
    ebgp-multihop 2
    update-source loopback 0
    advertisement-interval 0
    timers 3 9
    bfd
    send-community extended
    no shutdown
    address-family l2vpn evpn
      activate
      route-map NH-UNCHANGED out
  !`).join('\n')
  const dellLinkedSpines = new Set(dellLinks.map(l => l.peerHostname))
  const dellSpinePeers = allDevices
    .filter(d => d.subLayer === 'spine')
    .map((d, i) => ({ d, i }))
    .filter(x => dellLinkedSpines.size === 0 || dellLinkedSpines.has(x.d.hostname))
    .map(x => `  neighbor ${roleIp('10.255.1.1', RoleSlot.SpineLoopback, x.i)}
    remote-as 65000
    ebgp-multihop 2
    update-source loopback 0
    advertisement-interval 0
    timers 3 9
    bfd
    send-community extended
    no shutdown
    address-family l2vpn evpn
      activate
  !`).join('\n')
  // AM6 — the UNDERLAY. The comment below always said "eBGP over the /31s",
  // but only the loopback-to-loopback overlay sessions were emitted: with no
  // IGP and no session on the /31s nothing ever advertised a loopback, so the
  // overlay sessions had no route to their peer and no Dell fabric session
  // could come up. One IPv4 session per fabric link, to the far end of its /31.
  const dellUnderlayPeers = dellLinks.map(l => `  neighbor ${l.peerIp}
    description UNDERLAY: ${l.peerHostname}
    remote-as ${isSpine ? 65000 + Math.floor(l.peerIdx / 2) + 1 : 65000}
    advertisement-interval 0
    timers 3 9
    bfd
    no shutdown
    address-family ipv4 unicast
      activate
  !`).join('\n')
  const dellHostMax = isSpine ? 0 : leafHostPortMax(dev, allDevices)
  // AP5: a leaf pair is a VLT domain. OS10 multihomes servers with VLT, not
  // EVPN ESI, and per Dell's VXLAN/BGP EVPN guide both VLT peers must source
  // VXLAN from the SAME loopback address, with an iBGP session between them
  // on a dedicated L3 VLAN. Before AP5 a Dell pair shared an ASN and nothing
  // else, so a dual-homed server had no multihoming at all.
  const vlt = isSpine ? null : leafPairPlan(dev, idx, allDevices)
  const [vltIf1, vltIf2] = isSpine ? ['', ''] : peerLinkPorts(dev)
  const dellLagMember = dellHostMax >= 2 ? `ethernet1/1/${dellHostMax}` : ''
  const dellAccessMax = dellLagMember ? dellHostMax - 1 : dellHostMax
  const dellFwLinks = isSpine ? [] : fwHandoffPlan(dev, allDevices, 'border-leaf')
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : ${isSpine ? 'Spine' : 'Leaf / ToR'}
! Model  : ${dev.model}
! OS     : Dell EMC OS10 (Enterprise SONiC compatible)
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

hostname ${dev.hostname}
!
ip name-server <CHANGE-ME-dns-ip>
!
username admin password <CHANGE-ME-admin-password> role sysadmin
tacacs-server host <CHANGE-ME-tacacs-primary-ip> key <CHANGE-ME-tacacs-key> vrf management
aaa authentication login default group tacacs+ local
aaa authentication login console local
!
interface mgmt 1/1/1
  no shutdown
  ip address <CHANGE-ME-mgmt-ip>/24
!
management route 0.0.0.0/0 <CHANGE-ME-mgmt-gw>
!
! ── Loopback (router-id / BGP / VTEP source) ─────────────────────────────────
interface loopback 0
  no shutdown
  ip address ${lo0ip}/32
!${vlt ? `
! VTEP source shared by both VLT peers (AP5).
interface loopback 1
  description VTEP-ANYCAST (VLT pair ${vlt.pairId})
  no shutdown
  ip address ${vlt.vtepVip}/32
!` : ''}
! ── NTP ─────────────────────────────────────────────────────────────────────
ntp server <CHANGE-ME-ntp-primary>
ntp server <CHANGE-ME-ntp-secondary>
!
! ── SNMP v3 ─────────────────────────────────────────────────────────────────
snmp-server group NETDESIGN-RO v3 priv read NETDESIGN-VIEW
snmp-server user netmon NETDESIGN-RO v3 auth sha <CHANGE-ME-snmp-auth-pass> priv aes-256 <CHANGE-ME-snmp-priv-pass>
snmp-server host <CHANGE-ME-nms-ip> traps version 3 priv netmon
!
! ── Syslog ──────────────────────────────────────────────────────────────────
logging server <CHANGE-ME-syslog-ip>
!
${sshHardeningBlock('dellos10')}
! ── LLDP ────────────────────────────────────────────────────────────────────
lldp enable
!
! ── FABRIC LINKS (topology-driven from BOM port-math, Z8) ───────────────────
${dellFabricIfaces || '! No fabric peers in this design'}
! ── UNDERLAY: eBGP over the /31s, overlay eBGP over loopback 0 ───────────────
! ── BGP (eBGP spine-leaf) ───────────────────────────────────────────────────
router bgp ${asn}
  router-id ${lo0ip}
  bestpath as-path multipath-relax
  !
  address-family ipv4 unicast
    maximum-paths 64
    network ${lo0ip}/32${vlt ? `
    network ${vlt.vtepVip}/32` : ''}
  !
  address-family l2vpn evpn${isSpine ? '' : `
    advertise-all-vni`}
  !
  ! ── Underlay: one IPv4 session per fabric /31 (carries the loopbacks) ────
${dellUnderlayPeers || '  ! No fabric links in this design'}
${isSpine
  ? `  ! ── Spine: one eBGP session per leaf, derived from the BOM ──────────────
${dellLeafPeers || '  ! No leaves in fabric'}`
  : `  ! ── Leaf: one eBGP session per LINKED spine ─────────────────────────────
${dellSpinePeers || '  ! No spines in fabric'}
  ! ── iBGP to the VLT peer (AP5): a member that loses every uplink still
  !    reaches the fabric through its peer instead of black-holing ─────────
  neighbor ${vlt!.peerIp}
    description VLT-PEER ${vlt!.peerHostname}
    remote-as ${asn}
    no shutdown
    address-family ipv4 unicast
      activate
      next-hop-self
  !`}
!
${isSpine ? `! The spine is NOT a VTEP — it must re-advertise EVPN routes with the
! originating leaf's next-hop, or the overlay black-holes at the spine. OS10
! already does this: per Dell's VXLAN/BGP EVPN guide it never overrides the
! next-hop of EVPN routes, even toward eBGP peers (AM8). This permit-all map
! changes nothing; it is kept as an explicit hook for outbound EVPN policy.
! No sender-side-loop-detection change is needed: that applies only when
! all leaves share one AS, and here each VLT pair has its own.
route-map NH-UNCHANGED permit 10
!` : ''}
${isSpine ? '' : `! ── VXLAN (leaf only — the spine is not a VTEP) ────────────────────────────
! AM3: this used to be \`interface virtual-network 1 / vxlan-vni 10001\` on BOTH
! roles. \`interface virtual-network\` is the IRB interface; the VNI belongs
! under \`virtual-network N\`, and without an \`nve\` source no tunnel is built.
nve
  source-interface loopback 1
!
${segs.map(g => `virtual-network ${g.vlan}
  vxlan-vni ${g.l2vni}
!
interface vlan${g.vlan}
  description ${g.name}
  virtual-network ${g.vlan}
  no shutdown
!`).join('\n')}
!
! ── TENANT VRF + ANYCAST GATEWAY (symmetric IRB: one L3VNI per VRF) ─────────
ip vrf ${t.vrf}
!
ip virtual-router mac-address 00:01:01:01:01:01
!
${segs.map(g => `interface virtual-network ${g.vlan}
  description ${g.name} ANYCAST-GW
  ip vrf forwarding ${t.vrf}
  ip address ${g.ownIp}/24
  ip virtual-router address ${g.gw}
  no shutdown
!`).join('\n')}
! AN5: explicit route-targets. Auto-EVI derives them from the local AS, and
! each leaf pair has its own AS, so leaves in different pairs never imported
! each other's routes. The router MAC is shared by the VLT pair, which also
! shares one VTEP address.
evpn
  router-mac ${vlt!.lacpMac.replace(/^02:00:00:00/, '02:00:00:02')}
${segs.map(g => `  evi ${g.l2vni}
    vni ${g.l2vni}
    rd auto
    route-target ${g.rt} both${dci ? `
    route-target ${DCI_RT_ASN}:${g.l2vni} both` : ''}`).join('\n')}
  vrf ${t.vrf}
    vni ${t.l3vni}
    rd auto
    route-target ${t.rtL3} both${dci ? `
    route-target ${DCI_RT_ASN}:${t.l3vni} both` : ''}
    advertise ipv4 connected${dellFwLinks.length ? `
    advertise ipv4 static` : ''}
!
`}${vlt ? `! ── VLT DOMAIN (AP5 — HA pair with ${vlt.peerHostname}) ──────────────────────
vlt-domain ${vlt.pairId}
  backup destination <CHANGE-ME-${vlt.peerHostname.toLowerCase()}-mgmt-ip> vrf management
  discovery-interface ${vltIf1}-${vltIf2.replace(/^ethernet/, '')}
  peer-routing
  primary-priority ${vlt.isPrimary ? 4096 : 8192}
  vlt-mac ${vlt.lacpMac}
!
! iBGP peering VLAN across the VLTi (the VLTi carries every VLAN).
interface vlan3999
  description VLT-PEER-L3 to ${vlt.peerHostname}
  mtu 9216
  ip address ${vlt.localIp}/31
  no shutdown
!
` : ''}${dellHostMax > 0 ? `! ── SERVER / HOST PORTS (the VNI had no member ports before Z8) ──────────────
${dellAccessMax > 0 ? `interface range ethernet 1/1/1-1/1/${dellAccessMax}
${hostVlans}
  mtu 9216
  no shutdown
!` : ''}${dellLagMember ? `
! Dual-homed server: one port-channel spanning both VLT peers (AP5).
interface port-channel 1
  description DUAL-HOMED SERVER (VLT pair ${vlt!.pairId})
${hostVlans}
  mtu 9216
  vlt-port-channel 1
  no shutdown
!
interface ${dellLagMember}
  channel-group 1 mode active
  no shutdown
!` : ''}` : ''}${dellFwLinks.length ? `
! ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster; the inside
!    address floats between the units, so the leaf routes on a VLAN SVI) ────
${fwHandoffSegments(dellFwLinks).map(g => `interface vlan${g.vlan}
  description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
  ip vrf forwarding TENANT-A
  ip address ${g.ip}/${FW_HANDOFF_PREFIX}
  no shutdown
!`).join('\n')}
${dellFwLinks.map(x => `interface ${x.name}
  description FW-HANDOFF: ${x.fw.hostname}
  switchport mode access
  switchport access vlan ${x.vlan}
  spanning-tree port type edge
  no shutdown
!`).join('\n')}
${fwHandoffSegments(dellFwLinks).map(g => `ip route vrf TENANT-A 0.0.0.0/0 ${g.fwIp}`).join('\n')}
!` : ''}
${isGpu ? `! ── RoCEv2 / DCB / ECN — Full Lossless Fabric (OS10) ───────────────────────
!   Priority 3 → RoCEv2/RDMA (lossless, PFC no-drop)
!   (NVMe/RoCE storage shares it; CS6 carries CNP and routing, never paused)
!   Everything else    → Lossy (ECN-marked, WRED)
!
! DSCP → Traffic Class mapping
qos-map dscp-tc RDMA-DSCP-MAP
  dscp 26    traffic-class 3    ! AF31     → TC3 (RoCEv2 lossless)
  dscp 18    traffic-class 5    ! AF21     → TC5 (iSCSI, NVMe/TCP)
  dscp 46 48 traffic-class 6    ! EF / CS6 → TC6 (latency-sensitive, CNP)
  dscp 0     traffic-class 0    ! BE        → TC0 (Lossy)
!
! ETS (Enhanced Transmission Selection) — bandwidth carving per TC
qos-map tc-bandwidth-map RDMA-ETS
  traffic-class 3 bandwidth-percent 40   ! RDMA guaranteed 40%
  traffic-class 5 bandwidth-percent 10   ! TCP storage guaranteed 10%
  traffic-class 6 bandwidth-percent 10   ! Low-latency guaranteed 10%
  traffic-class 0 bandwidth-percent 40   ! Lossy best-effort 40%
!
! DCB map binding DSCP + ETS + PFC
dcb-map RDMA-LOSSLESS
  dscp-tc-map RDMA-DSCP-MAP
  tc-bandwidth-map RDMA-ETS
  priority-flow-control mode on
    priority 3 no-drop
!
! ECN thresholds. TC3 is the one DCQCN needs: RoCE rate-limits on ECN marks
! from its OWN lossless class. This profile used to mark only the lossy
! queues (TC0, TC6), so RoCE's only brake was PFC pauses (AM7). The OS10
! syntax of this block is unverified against hardware — check before deploy.
qos-map wred-profile LOSSY-ECN
  traffic-class 3 green  min-threshold 20 max-threshold 60 drop-probability 10
  traffic-class 0 green  min-threshold 40 max-threshold 80 drop-probability 100
  traffic-class 0 yellow min-threshold 35 max-threshold 70 drop-probability 100
  traffic-class 6 green  min-threshold 50 max-threshold 90 drop-probability 100
!
! Apply DCB map + DSCP trust + ECN to all fabric ports
interface range ethernet 1/1/1-1/1/${qosPortMax(dev, allDevices)}
  trust dscp
  dcb-map RDMA-LOSSLESS
  pfc-watchdog on
  ecn
!
! Buffer management — dynamic threshold with lossless headroom
buffer dynamic-threshold
  pause-threshold 122880
  resume-threshold 81920
!` : ''}
`
}

// ── HPE Aruba CX ─────────────────────────────────────────────────────────────

/**
 * ArubaOS-CX management plane, shared by every Aruba role (AM5). The old
 * generator pinned TACACS to `vrf mgmt` but left SNMP, syslog and NTP in the
 * default VRF — which has no route to the OOB network — and toggled the mgmt
 * interface with `shutdown` followed by an invalid `no interface mgmt shutdown`.
 */
export function arubaMgmtBlock(hostname: string): string {
  return `hostname ${hostname}
!
user admin group administrators password ciphertext <CHANGE-ME-admin-password>
!
interface mgmt
    no shutdown
    ip static <CHANGE-ME-mgmt-ip>/24
    default-gateway <CHANGE-ME-mgmt-gw>
!
ip dns server-address <CHANGE-ME-dns-ip> vrf mgmt
!
ntp server <CHANGE-ME-ntp-primary> iburst
ntp server <CHANGE-ME-ntp-secondary> iburst
ntp vrf mgmt
ntp enable
!
lldp enable
!
! ── SSH / AAA (every service in vrf mgmt) ─────────────────────────────────────
ssh server vrf mgmt
tacacs-server host <CHANGE-ME-tacacs-primary-ip> key plaintext <CHANGE-ME-tacacs-key> vrf mgmt
aaa group server tacacs TACACS-GRP
    server <CHANGE-ME-tacacs-primary-ip> vrf mgmt
aaa authentication login default group TACACS-GRP local
!
snmp-server vrf mgmt
snmp-server group NETDESIGN-RO v3 priv
snmp-server user netmon NETDESIGN-RO v3 auth sha <CHANGE-ME-snmp-auth-pass> priv aes <CHANGE-ME-snmp-priv-pass>
!
logging <CHANGE-ME-syslog-ip> vrf mgmt severity informational
!`
}

/**
 * ArubaOS-CX spine / leaf (AM5). The Aruba DC fabric was still in the state
 * Z8 fixed for Nokia, Dell and Extreme: `router bgp <CHANGE-ME-asn>` and one
 * `<CHANGE-ME-loopback-ip>` on every device (so eBGP could not form even once
 * filled in), a single placeholder peer, no fabric links, no BFD and no jumbo
 * MTU. Worse, the leaves did not exist as leaves: the BOM placed the CX 6400
 * in its catalogue role, `distribution`, so every leaf-keyed feature (fabric
 * links, VTEP, border-leaf handoff) skipped them. This is the standard
 * treatment the other fabric vendors get — including the AM6 underlay.
 */
/**
 * AOS-CX lossless RoCEv2 (AQ8), from HPE's AOS-CX QoS guides for the CX
 * 832x/9300/10000: a lossless pool must own the priority before PFC can be
 * enabled on a port, and ECN is a threshold profile.
 */
function arubaRoceBlock(dev: BOMDevice, storage: boolean, allDevices: BOMDevice[]): string {
  return `! ── QoS — RoCEv2 lossless fabric (PFC + ECN/DCQCN) ─────────────────────────
!   DSCP 26 (RoCEv2 data) → local priority 3 → no-drop, ECN-marked
!   DSCP 48 (CNP, routing) stays in local priority 6
${storage ? `!   DSCP 18 (iSCSI, NVMe/TCP) → local priority 4, ECN-marked, no PFC.
!   Storage hosts must mark it (AF21).
` : ''}qos trust dscp
qos dscp-map 26 local-priority 3
${storage ? `qos dscp-map ${FABRIC_QOS.storageTcpDscp} local-priority 4
` : ''}!
! Headroom depends on port speed and cable length — size it per platform.
qos pool 1 lossless size 50 percent headroom 5000 kbytes priorities 3
!
qos threshold-profile ROCE-ECN
    queue 3 action ecn all min-threshold 3072 kbytes max-threshold 4096 kbytes
${storage ? `    queue 4 action ecn all min-threshold 3072 kbytes max-threshold 4096 kbytes
` : ''}!
apply qos threshold-profile ROCE-ECN
!
interface 1/1/1-1/1/${qosPortMax(dev, allDevices)}
    flow-control priority 3
!
`
}

function arubaFabricConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = [], needsRoce = false, appTypes: AppType[] = [], useCase: UseCase | '' = ''): string {
  idx = roleIndex(dev, allDevices, idx)
  const storage = appTypes.includes('storage')
  const segs = overlaySegments(appTypes)
  const t = TENANT_OVERLAY
  const dci = useCase === 'multisite'
  const hostVlans = segs.length > 1 ? `    vlan trunk native ${segs[0].vlan}
    vlan trunk allowed ${segs.map(g => g.vlan).join(',')}` : '    vlan access 10'
  const isSpine = dev.subLayer === 'spine'
  // One ASN per leaf, not per pair: the pair multihomes with an EVPN Ethernet
  // segment, so each member must accept the other's type-1/type-4 routes, and
  // eBGP loop prevention drops a route carrying the receiver's own ASN.
  const asn = isSpine ? 65000 : evpnMhLeafAsn(idx)
  const lo0 = isSpine
    ? roleIp('10.255.1.1', RoleSlot.SpineLoopback, idx)
    : roleIp('10.255.2.1', RoleSlot.LeafLoopback, idx)
  const links = closFabricLinks(isSpine ? 'spine' : 'leaf', dev, allDevices)
  const fabricIfaces = links.map(l => `interface ${fabricPort(dev, isSpine ? 'spine' : 'leaf', l.ifIndex).name}
    no shutdown
    description ${isSpine ? 'DOWNLINK' : 'UPLINK'}: ${l.peerHostname}
    routing
    mtu 9198
    ip mtu 9198
    ip address ${l.localIp}
!`).join('\n')

  // Underlay: one IPv4 session per fabric /31 (AM6). Overlay: EVPN between
  // loopbacks — every leaf on a spine, every LINKED spine on a leaf (Z1/M-1).
  const underlay = links.map(l => {
    const ras = isSpine ? evpnMhLeafAsn(l.peerIdx) : 65000
    return `    neighbor ${l.peerIp} remote-as ${ras}
    neighbor ${l.peerIp} description UNDERLAY: ${l.peerHostname}
    neighbor ${l.peerIp} fall-over bfd`
  })
  const linkedSpines = new Set(links.map(l => l.peerHostname))
  const overlayPeers = isSpine
    ? allDevices.filter(d => d.subLayer === 'leaf').map((d, i) => ({ ip: roleIp('10.255.2.1', RoleSlot.LeafLoopback, i), ras: evpnMhLeafAsn(i), name: d.hostname }))
    : allDevices.filter(d => d.subLayer === 'spine').map((d, i) => ({ d, i }))
      .filter(x => linkedSpines.size === 0 || linkedSpines.has(x.d.hostname))
      .map(x => ({ ip: roleIp('10.255.1.1', RoleSlot.SpineLoopback, x.i), ras: 65000, name: x.d.hostname }))
  const overlay = overlayPeers.map(p => `    neighbor ${p.ip} remote-as ${p.ras}
    neighbor ${p.ip} description OVERLAY: ${p.name}
    neighbor ${p.ip} update-source loopback 0
    neighbor ${p.ip} ebgp-multihop 2
    neighbor ${p.ip} fall-over bfd`)
  const ipv4Activate = links.map(l => `        neighbor ${l.peerIp} activate`).join('\n')
  const evpnActivate = overlayPeers.map(p => `        neighbor ${p.ip} activate
        neighbor ${p.ip} send-community extended${isSpine ? `
        neighbor ${p.ip} next-hop-unchanged` : ''}`).join('\n')

  const hostMax = isSpine ? 0 : leafHostPortMax(dev, allDevices)
  // AP5: AOS-CX multihomes a server with an EVPN Ethernet segment on a LAG
  // (no ISL / peer-link). Both pair members advertise the SAME ESI.
  const esiPlan = isSpine ? null : leafPairPlan(dev, idx, allDevices)
  const esiMember = hostMax >= 2 ? hostMax : 0
  const accessMax = esiMember ? hostMax - 1 : hostMax
  const fwLinks = isSpine ? [] : fwHandoffPlan(dev, allDevices, 'border-leaf')

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : ${isSpine ? 'DC Spine' : 'DC Leaf (VTEP)'}
! Model  : ${dev.model}
! OS     : ArubaOS-CX 10.x
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

${arubaMgmtBlock(dev.hostname)}
bfd
!
interface loopback 0
    ip address ${lo0}/32
!
${needsRoce ? arubaRoceBlock(dev, storage, allDevices) : ''}! ── FABRIC LINKS (topology-driven from BOM port-math) ───────────────────────
${fabricIfaces || '! No fabric peers in this design'}
${isSpine ? '' : `! ── TENANT / VXLAN (leaf only — the spine is not a VTEP) ────────────────────
${segs.map(g => `vlan ${g.vlan}
    name ${g.name}`).join('\n')}
!
! ── TENANT VRF + ANYCAST GATEWAY (symmetric IRB: one L3VNI per VRF) ─────────
vrf ${t.vrf}
    rd ${lo0}:${t.l3vni}
    route-target export ${t.rtL3} evpn
    route-target import ${t.rtL3} evpn${dci ? `
    route-target export ${DCI_RT_ASN}:${t.l3vni} evpn
    route-target import ${DCI_RT_ASN}:${t.l3vni} evpn` : ''}
!
! Router MAC for symmetric IRB: HPE requires a unique one on every VTEP.
virtual-mac 02:00:00:03:${((idx + 1) >> 8 & 0xff).toString(16).padStart(2, '0')}:${((idx + 1) & 0xff).toString(16).padStart(2, '0')}
!
${segs.map(g => `interface vlan ${g.vlan}
    description ${g.name} ANYCAST-GW
    vrf attach ${t.vrf}
    ip mtu 9198
    ip address ${g.ownIp}/24
    active-gateway ip mac 12:00:00:00:01:00
    active-gateway ip ${g.gw}
!`).join('\n')}
interface vxlan 1
    source ip ${lo0}
    no shutdown
${segs.map(g => `    vni ${g.l2vni}
        vlan ${g.vlan}`).join('\n')}
    vni ${t.l3vni}
        routing
        vrf ${t.vrf}
!
evpn
${segs.map(g => `    vlan ${g.vlan}
        rd auto
        route-target export ${g.rt}
        route-target import ${g.rt}${dci ? `
        route-target export ${DCI_RT_ASN}:${g.l2vni}
        route-target import ${DCI_RT_ASN}:${g.l2vni}` : ''}
        redistribute host-route`).join('\n')}
!
${accessMax > 0 ? `interface 1/1/1-1/1/${accessMax}
    no shutdown
    description SERVER-ACCESS
    no routing
${hostVlans}
    mtu 9198
    spanning-tree bpdu-guard
    spanning-tree port-type admin-edge
!` : ''}${esiMember ? `
! Dual-homed server: an EVPN Ethernet segment on a LAG (AP5). The ESI is the
! same on both members of the pair (${dev.hostname} / ${esiPlan!.peerHostname});
! the server must also see one LACP partner, so confirm the LAG's LACP
! system ID is aligned on both members for this AOS-CX release.
interface lag 1
    no shutdown
    description DUAL-HOMED SERVER (ES pair ${esiPlan!.pairId})
    no routing
${hostVlans}
    lacp mode active
    evpn-ethernet-segment esi type-0 ${esiPlan!.esi}
!
interface 1/1/${esiMember}
    no shutdown
    description SERVER-ACCESS (ESI-LAG member)
    lag 1
!` : ''}${fwLinks.length ? `
! ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster; the inside
!    address floats between the units, so the leaf routes on a VLAN SVI) ────
${fwHandoffSegments(fwLinks).map(g => `vlan ${g.vlan}
    name FW-TRANSIT-${g.cluster + 1}
interface vlan ${g.vlan}
    description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
    vrf attach TENANT-A
    ip address ${g.ip}/${FW_HANDOFF_PREFIX}
!`).join('\n')}
${fwLinks.map(x => `interface ${x.name}
    no shutdown
    description FW-HANDOFF: ${x.fw.hostname}
    no routing
    vlan access ${x.vlan}
!`).join('\n')}
${fwHandoffSegments(fwLinks).map(g => `ip route 0.0.0.0/0 ${g.fwIp} vrf TENANT-A`).join('\n')}
!` : ''}
`}! ── BGP: eBGP underlay on the /31s, eBGP EVPN overlay between loopbacks ────
router bgp ${asn}
    bgp router-id ${lo0}
    bgp bestpath as-path multipath-relax
    maximum-paths 64
${[...underlay, ...overlay].join('\n') || '    ! No fabric peers in this design'}
    address-family ipv4 unicast
${ipv4Activate || '        ! No underlay peers'}
        network ${lo0}/32
    exit-address-family
    address-family l2vpn evpn
${evpnActivate || '        ! No overlay peers'}
    exit-address-family${isSpine ? '' : `
    vrf ${t.vrf}
        address-family ipv4 unicast
            redistribute connected${fwLinks.length ? `
            redistribute static
            network 0.0.0.0/0` : ''}
        exit-address-family`}
!
`
}

/**
 * ArubaOS-CX campus distribution / access (AM5). Distribution used to share
 * the fabric's BGP/EVPN placeholder block — a campus distribution pair runs an
 * IGP and a first-hop gateway, not a VXLAN overlay — and access switches had
 * no uplinks at all, so their VLANs reached nothing.
 */
function arubaCampusConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = [], appTypes: AppType[] = []): string {
  const mgmtIp = campusMgmtIp(dev, allDevices, idx)
  idx = roleIndex(dev, allDevices, idx)
  const { data, voice } = CAMPUS_VLANS
  const { mgmt } = campusBlockOf(dev, allDevices)
  const hasVoice = appTypes.includes('voice')
  const hasAp = campusAps(allDevices).length > 0
  const aps = accessApPorts(dev, allDevices)
  const allowed = [data.id, ...(hasVoice ? [voice.id] : []), ...(hasAp ? [WLAN_VLANS.ap.id] : []), mgmt.id].join(',')
  const isDist = dev.subLayer === 'distribution'
  const { isPrimary, peerHostname } = haPairInfo(dev, idx, allDevices)
  const lo0 = roleIp('10.255.3.1', RoleSlot.CampusLoopback, idx)
  // AN7: was 10 MANAGEMENT / 20 DATA / 30 VOICE — VLAN 10 meant management
  // here and user data on every other vendor.
  const vlans = `vlan ${data.id}
    name ${data.name}
${hasVoice ? `vlan ${voice.id}
    name ${voice.name}
` : ''}${hasAp ? `vlan ${WLAN_VLANS.ap.id}
    name ${WLAN_VLANS.ap.name}
` : ''}vlan ${mgmt.id}
    name ${mgmt.name}
!`
  if (isDist) {
    const prio = isPrimary ? 110 : 100
    // AN8: firewall handoff on the top of the host block (Cisco parity).
    const fwLinks = fwHandoffPlan(dev, allDevices, 'distribution')
    const downMax = Math.max(1, (dev.ports || 48) - Math.max(4, fwLinks.length))
    // AN7: data/voice used to be 10.10.<vlan>.x — the fabric TENANT block in
    // ADDRESS_PLAN. Site user subnets are the customer's to assign.
    const svi = (v: number, ip: string, vip: string) => `interface vlan ${v}
    ip address ${ip}
${v === mgmt.id ? '' : '    ip helper-address <CHANGE-ME-dhcp-server-ip>\n'}    ip ospf 1 area 0.0.0.0
    ip ospf passive
    vrrp ${v} address-family ipv4
        address ${vip} primary
        priority ${prio}
        no shutdown
!`
    return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : Campus Distribution (VRRP pair with ${peerHostname})
! Model  : ${dev.model}
! OS     : ArubaOS-CX 10.x
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

${arubaMgmtBlock(dev.hostname)}
${vlans}
spanning-tree
spanning-tree priority ${isPrimary ? 0 : 1}
!
interface loopback 0
    ip address ${lo0}/32
    ip ospf 1 area 0.0.0.0
!
router ospf 1
    router-id ${lo0}
    area 0.0.0.0${fwLinks.length ? `
    default-information originate` : ''}
!${fwHandoffSegments(fwLinks).map(g => `
! FIREWALL HANDOFF (AN10): one transit VLAN per HA cluster — both units in it.
vlan ${g.vlan}
    name FW-TRANSIT-${g.cluster + 1}
interface vlan ${g.vlan}
    description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
    ip address ${g.ip}/${FW_HANDOFF_PREFIX}
    ip ospf 1 area 0.0.0.0
!`).join('')}${fwLinks.map(x => `
interface ${x.name}
    no shutdown
    description FW-HANDOFF: ${x.fw.hostname}
    no routing
    vlan access ${x.vlan}
!`).join('')}${fwHandoffSegments(fwLinks).map(g => `
ip route 0.0.0.0/0 ${g.fwIp}`).join('')}${fwLinks.length ? '\n!' : ''}
${svi(data.id, `<CHANGE-ME-vlan${data.id}-ip>/<CHANGE-ME-vlan${data.id}-prefixlen>`, `<CHANGE-ME-vlan${data.id}-vip>`)}
${hasVoice ? `${svi(voice.id, `<CHANGE-ME-vlan${voice.id}-ip>/<CHANGE-ME-vlan${voice.id}-prefixlen>`, `<CHANGE-ME-vlan${voice.id}-vip>`)}
` : ''}${hasAp ? `${svi(WLAN_VLANS.ap.id, `<CHANGE-ME-vlan${WLAN_VLANS.ap.id}-ip>/<CHANGE-ME-vlan${WLAN_VLANS.ap.id}-prefixlen>`, `<CHANGE-ME-vlan${WLAN_VLANS.ap.id}-vip>`)}
` : ''}${svi(mgmt.id, `${mgmtIp}/24`, mgmt.vip)}
${campusCoreLinks(dev, allDevices).map((l, i) => `interface ${l.name}
    no shutdown
    description UPLINK-TO-CORE-${i + 1}: ${l.peer.hostname} ${l.peerName}
    routing
    ip address ${l.localIp}/31
${ARUBA_P2P_OSPF}
!
`).join('')}interface 1/1/1-1/1/${downMax}
    no shutdown
    description DOWNLINK-TO-ACCESS
    no routing
    vlan trunk native ${mgmt.id}
    vlan trunk allowed ${allowed}
!
`
  }
  const upStart = (dev.ports || 48) + 1
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : Campus Access
! Model  : ${dev.model}
! OS     : ArubaOS-CX 10.x
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

${arubaMgmtBlock(dev.hostname)}
${vlans}
spanning-tree
!
interface vlan ${mgmt.id}
    ip address ${mgmtIp}/24
!
ip route 0.0.0.0/0 ${mgmt.vip}
!
interface 1/1/1-1/1/${accessUserMax(dev, allDevices)}
    no shutdown
    no routing
    vlan access ${data.id}${hasVoice ? `
    voice-vlan ${voice.id}` : ''}
    spanning-tree bpdu-guard
    spanning-tree port-type admin-edge
!
${aps.map(x => `interface ${x.name}
    no shutdown
    description AP: ${x.ap.hostname}
    no routing
    vlan trunk native ${WLAN_VLANS.ap.id}
    vlan trunk allowed ${data.id},${WLAN_VLANS.ap.id}
    spanning-tree bpdu-guard
    spanning-tree port-type admin-edge
!
`).join('')}! Split uplinks, one to each distribution switch: the pair is not a VSX
! cluster, so a single LACP bundle across both would suspend a member (Y3).
interface 1/1/${upStart}
    no shutdown
    description UPLINK-1 to ${campusUplinkPeers(dev, allDevices)[0]}
    no routing
    vlan trunk native ${mgmt.id}
    vlan trunk allowed ${allowed}
!
interface 1/1/${upStart + 1}
    no shutdown
    description UPLINK-2 to ${campusUplinkPeers(dev, allDevices)[1] ?? 'distribution'}
    no routing
    vlan trunk native ${mgmt.id}
    vlan trunk allowed ${allowed}
!
`
}

// ── NVIDIA Cumulus Linux ──────────────────────────────────────────────────────

// Cumulus Linux 5.x speaks NVUE (`nv set`) — NCLU (`net add`) was removed in
// 5.x and /etc/network/interfaces range stanzas like `iface swp1-64` never
// parsed. Rewritten per the Y6 audit: real identity (auto ASN/loopback like
// every other vendor), per-port BGP-unnumbered neighbors derived from the BOM
// topology, `nv set qos roce` for a genuinely lossless GPU fabric (the old
// output had PFC/ECN only as comments — §6.5 violation), and no empty EVPN
// (a GPU fabric is standard pure eBGP L3; RFC 7938).
function nvidiaSpectrumConfig(dev: BOMDevice, idx: number, isGpu = false, allDevices: BOMDevice[] = [], useCase: UseCase | '' = '', appTypes: AppType[] = []): string {
  idx = roleIndex(dev, allDevices, idx)
  // AN11: a GPU back-end fabric is correctly pure eBGP L3 (Y6, RFC 7938), but a
  // DC or multisite fabric needs the tenant overlay every other vendor runs —
  // without it the design had no VLAN 10, no VNI 10010 and no gateway, while
  // the IPAM export declared all three.
  const evpnFabric = useCase === 'dc' || useCase === 'multisite'
  const isMultisite = useCase === 'multisite'
  const t = TENANT_OVERLAY
  const segs = overlaySegments(appTypes)
  // With storage selected the server ports carry the storage VLANs tagged.
  const hostVlans = (ifname: string) => segs.length > 1
    ? `nv set interface ${ifname} bridge domain br_default untagged ${t.vlan}
nv set interface ${ifname} bridge domain br_default vlan ${segs.map(g => g.vlan).join(',')}`
    : `nv set interface ${ifname} bridge domain br_default access ${t.vlan}`
  const isSpine = dev.subLayer === 'spine'
  // One ASN per leaf, not per pair: the pair shares no peer-link, so each member
  // learns the other's hosts and Ethernet-segment routes only through the
  // spines, and eBGP drops a route that carries the receiver's own ASN.
  const asn = isSpine ? 65000 : evpnMhLeafAsn(idx)
  const lo0ip = isSpine
    ? roleIp('10.255.1.1', RoleSlot.SpineLoopback, idx)
    : roleIp('10.255.2.1', RoleSlot.LeafLoopback, idx)
  const ports = dev.ports || 64
  const uplinks = Math.max(2, dev.uplinks || 2)

  // Fabric peer ports: leaf uplinks are the TOP `uplinks` swp ports; the
  // spine peers on one port per assigned leaf link (staggered round-robin
  // via the shared planner; falls back to the full port block standalone).
  let peerPorts: number[]
  if (isSpine) {
    const linkCount = closFabricLinks('spine', dev, allDevices).length || Math.min(ports, 32)
    peerPorts = Array.from({ length: Math.min(linkCount, ports) }, (_, i) => fabricPort(dev, 'spine', i).n)
  } else {
    peerPorts = Array.from({ length: uplinks }, (_, i) => fabricPort(dev, 'leaf', i).n)
  }
  // Z3b — border-leaf firewall handoff, in the VRF the servers are in: the
  // tenant VRF on an EVPN fabric, the default VRF on the pure-L3 GPU fabric.
  // It used to be the default VRF always, so on a DC design the tenant VRF
  // never saw the perimeter default.
  const nvFwVrf = evpnFabric ? t.vrf : 'default'
  const nvFwLinks = isSpine ? [] : fwHandoffPlan(dev, allDevices, 'border-leaf')
  // Host ports stop below the handoff ports so the two never collide — same
  // helper the other vendors use, so the two allocators can never drift.
  const nvHostMax = isSpine ? ports : leafHostPortMax(dev, allDevices)
  // AP5: on an EVPN fabric a leaf pair multihomes servers with EVPN-MH — a
  // bond whose Ethernet segment (MAC + local-id → type-3 ESI) is identical on
  // both members, plus uplink tracking. The pure-L3 GPU fabric routes to the
  // host and has no Ethernet segments.
  const nvEs = !isSpine && evpnFabric ? leafPairPlan(dev, idx, allDevices) : null
  const nvEsMember = nvEs && nvHostMax >= 2 ? nvHostMax : 0
  const nvAccessMax = nvEsMember ? nvHostMax - 1 : nvHostMax
  const nvEsMac = nvEs ? `44:38:39:ff:${(nvEs.pairId >> 8 & 0xff).toString(16).padStart(2, '0')}:${(nvEs.pairId & 0xff).toString(16).padStart(2, '0')}` : ''
  const nvFwBlock = nvFwLinks.length ? `#
# ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster; the inside
#    address floats between the units, so the leaf routes on a VLAN SVI) ────
${nvFwLinks.map(x => `nv set interface ${x.name} bridge domain br_default access ${x.vlan}
nv set interface ${x.name} description FW-HANDOFF: ${x.fw.hostname}`).join('\n')}
${fwHandoffSegments(nvFwLinks).map(g => `nv set bridge domain br_default vlan ${g.vlan}
${evpnFabric ? `nv set interface vlan${g.vlan} ip vrf ${t.vrf}
` : ''}nv set interface vlan${g.vlan} ip address ${g.ip}/${FW_HANDOFF_PREFIX}
nv set vrf ${nvFwVrf} router static 0.0.0.0/0 via ${g.fwIp}`).join('\n')}
nv set vrf ${nvFwVrf} router bgp address-family ipv4-unicast redistribute static enable on
#` : ''
  const neighborLines = peerPorts.map(p => `nv set vrf default router bgp neighbor swp${p} remote-as external
nv set vrf default router bgp neighbor swp${p} type unnumbered
nv set vrf default router bgp neighbor swp${p} timers keepalive 3
nv set vrf default router bgp neighbor swp${p} timers hold 9
nv set vrf default router bgp neighbor swp${p} bfd enable on${evpnFabric ? `
nv set vrf default router bgp neighbor swp${p} address-family l2vpn-evpn enable on` : ''}`).join('\n')
  // Explicit route-targets: FRR's auto RT is ASN:VNI and every leaf pair has its
  // own ASN (Z5), so auto RTs would mean no pair imports another's routes (AN5).
  const rtL2 = (g: OverlaySegment) => [g.rt, ...(isMultisite ? [`${DCI_RT_ASN}:${g.l2vni}`] : [])]
  const rtL3 = [t.rtL3, ...(isMultisite ? [`${DCI_RT_ASN}:${t.l3vni}`] : [])]
  const overlayBlock = !evpnFabric ? '' : isSpine ? `
# ── EVPN (AN11) — the spine is not a VTEP; it carries the l2vpn-evpn address
# family between leaves (enabled per fabric session above). FRR keeps the
# originating VTEP as the EVPN next-hop, so no next-hop policy is needed.
nv set evpn enable on
` : `
# ── VXLAN / EVPN TENANT OVERLAY (AN11 — the same TENANT_OVERLAY every vendor runs)
nv set evpn enable on
nv set nve vxlan enable on
nv set nve vxlan source address ${lo0ip}
${segs.map(g => `nv set bridge domain br_default vlan ${g.vlan} vni ${g.l2vni}
${rtL2(g).map(rt => `nv set evpn vni ${g.l2vni} route-target both ${rt}`).join('\n')}`).join('\n')}
nv set vrf ${t.vrf} evpn vni ${t.l3vni}
nv set vrf ${t.vrf} evpn enable on
${rtL3.map(rt => `nv set vrf ${t.vrf} router bgp route-import from-evpn route-target ${rt}
nv set vrf ${t.vrf} router bgp route-export to-evpn route-target ${rt}`).join('\n')}
nv set vrf ${t.vrf} router bgp address-family ipv4-unicast route-export to-evpn enable on
nv set vrf ${t.vrf} router bgp address-family ipv4-unicast redistribute connected enable on
# Anycast gateway — the same VRR address and MAC on every leaf.
${segs.map(g => `nv set interface vlan${g.vlan} ip vrf ${t.vrf}
nv set interface vlan${g.vlan} ip address ${g.ownIp}/24
nv set interface vlan${g.vlan} ip vrr address ${g.gw}/24
nv set interface vlan${g.vlan} ip vrr mac-address 00:00:5e:00:01:01
nv set interface vlan${g.vlan} ip vrr state up`).join('\n')}
`

  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : ${isSpine ? 'Spine' : 'Leaf / ToR'}
# Model  : ${dev.model}
# OS     : NVIDIA Cumulus Linux 5.x (NVUE)
# Apply  : source this file into the shell — it is a script of nv set lines,
#          NOT an nv config replace YAML snapshot — then apply:
#            bash <this-file> && nv config apply
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

# ── SYSTEM / MANAGEMENT (eth0 in the mgmt VRF) ───────────────────────────────
nv set system hostname ${dev.hostname}
nv set system aaa user admin password <CHANGE-ME-admin-password>
nv set system aaa user admin role system-admin
nv set system aaa tacacs server 1 host <CHANGE-ME-tacacs-primary-ip>
nv set system aaa tacacs server 1 secret <CHANGE-ME-tacacs-key>
nv set system aaa tacacs vrf mgmt
nv set system aaa tacacs enable on
nv set system aaa authentication-order 5 tacacs
nv set system aaa authentication-order 10 local
nv set interface eth0 ip vrf mgmt
# Z5b/N3-5: static OOB addressing, matching every other vendor. DHCP on the
# management port makes the device's address unpredictable, which breaks the
# NMS/syslog/ZTP-callback records the rest of the pipeline generates.
nv set interface eth0 ip address <CHANGE-ME-mgmt-ip>/24
nv set vrf mgmt router static 0.0.0.0/0 via <CHANGE-ME-oob-gateway>
nv set service ntp mgmt server <CHANGE-ME-ntp-primary> iburst on
nv set service ntp mgmt server <CHANGE-ME-ntp-secondary> iburst on
nv set service syslog mgmt server <CHANGE-ME-syslog-ip> port 514
nv set service snmp-server enable on
nv set service snmp-server username netmon auth-sha <CHANGE-ME-snmp-auth-pass> encrypt-aes <CHANGE-ME-snmp-priv-pass>

${sshHardeningBlock('nvue')}
# ── LOOPBACK / FABRIC PORTS (jumbo MTU for RoCE/VXLAN payloads) ──────────────
nv set interface lo ip address ${lo0ip}/32
nv set interface swp1-${ports} link mtu 9216
nv set interface swp1-${ports} link state up
${isSpine ? '' : evpnFabric ? `#
# ── SERVER PORTS — access ports in the tenant VLAN (AN11) ────────────────────
${nvAccessMax > 0 ? `${hostVlans(`swp1-${nvAccessMax}`)}\n` : ''}${nvEsMember ? `#
# ── EVPN MULTIHOMING (AP5): dual-homed server bond. The segment MAC and
#    local-id are the same on both members of the pair, so both advertise one
#    Ethernet segment (NVIDIA's reserved 44:38:39:ff:xx:xx range). ──────────
nv set evpn multihoming enable on
nv set interface bond1 bond member swp${nvEsMember}
nv set interface bond1 description DUAL-HOMED-SERVER-ES${nvEs!.pairId}
${hostVlans('bond1')}
nv set interface bond1 evpn multihoming segment local-id 1
nv set interface bond1 evpn multihoming segment mac-address ${nvEsMac}
${peerPorts.map(p => `nv set interface swp${p} evpn multihoming uplink on`).join('\n')}
` : ''}#` : `#
# ── GPU SERVER PORTS (Z1 — swp1-${nvHostMax} are cabled to compute nodes but had no
# L3 config at all: 512 GPUs had no network. Rail-optimized L3-to-the-host:
# each server port is a routed /31 in the default VRF, RoCE DSCP trust is
# inherited from the qos roce profile below.) ────────────────────────────────
nv set interface swp1-${nvHostMax} ip address <CHANGE-ME-host-p2p>/31
nv set vrf default router bgp address-family ipv4-unicast network <CHANGE-ME-host-subnet>
# (the host prefixes reach the fabric via the redistribute-connected above)
#`}${nvFwBlock}

# ── BGP eBGP spine-leaf, unnumbered (RFC 7938) ───────────────────────────────
nv set router bgp enable on
nv set router bgp autonomous-system ${asn}
nv set router bgp router-id ${lo0ip}
nv set vrf default router bgp address-family ipv4-unicast enable on
nv set vrf default router bgp address-family ipv4-unicast redistribute connected enable on
nv set vrf default router bgp address-family ipv4-unicast multipaths ebgp 64
nv set vrf default router bgp path-selection multipath aspath-ignore on
${neighborLines}
${overlayBlock}${isGpu ? `
# ── RoCEv2 LOSSLESS (Spectrum — programs PFC priority 3 no-drop, ECN/WRED
# on lossy queues, buffer carving and DSCP trust in one switchd profile;
# the §6.5 requirement. This was previously comments only — the fabric
# shipped LOSSY.) ────────────────────────────────────────────────────────────
nv set qos roce enable on
nv set qos roce mode lossless
#
# ── HOST-SIDE RoCE (N3-4) ────────────────────────────────────────────────────
# Lossless is a CONTRACT: the switch half above is inert unless every attached
# GPU server marks and honours the same priority. These are the matching
# ConnectX/BlueField settings, run once per RDMA NIC on each compute node —
# not switch config, but the design is not deployable without them.
#   mlnx_qos -i <nic> --trust dscp                 # trust DSCP, not 802.1p
#   mlnx_qos -i <nic> --pfc 0,0,0,1,0,0,0,0        # PFC on priority 3 only
#   cma_roce_tos -d <ib-dev> -t 106                # RoCE DSCP 26 (TC3)
#   echo 106 > /sys/class/infiniband/<ib-dev>/tc/1/traffic_class
#   sysctl -w net.ipv4.tcp_ecn=1                   # ECN participation
# Verify end to end: mlnx_qos -i <nic> on the host and
# nv show qos roce counters on this switch must agree on priority 3.
` : ''}
# ── APPLY ────────────────────────────────────────────────────────────────────
nv config apply
`
}

// ── Extreme Networks EXOS / Switch Engine ─────────────────────────────────────

/** EXOS management plane, shared by the fabric and campus generators (AN9). */
export function exosMgmtBlock(dev: BOMDevice): string {
  return `configure snmp sysName "${dev.hostname}"
configure snmp sysLocation "<CHANGE-ME-site-location>"
configure snmp sysContact "<CHANGE-ME-noc-email>"
#
# ── Management ────────────────────────────────────────────────────────────────
configure vlan Mgmt ipaddress <CHANGE-ME-mgmt-ip>/24
configure iproute add default <CHANGE-ME-mgmt-gw> vr VR-Mgmt
enable ssh2
disable telnet
#
# ── AAA ───────────────────────────────────────────────────────────────────────
create account admin admin encrypted "<CHANGE-ME-admin-password>"
configure radius mgmt-access primary server <CHANGE-ME-radius-ip> 1812 client-ip <CHANGE-ME-mgmt-ip> vr VR-Mgmt
configure radius mgmt-access primary shared-secret "<CHANGE-ME-radius-key>"
enable radius mgmt-access
#
# ── NTP / Syslog ──────────────────────────────────────────────────────────────
configure ntp server add <CHANGE-ME-ntp-primary> vr VR-Mgmt
configure ntp server add <CHANGE-ME-ntp-secondary> vr VR-Mgmt
enable ntp
configure syslog add <CHANGE-ME-syslog-ip>:514 vr VR-Mgmt local0
enable syslog
#
# ── SNMP v3 ───────────────────────────────────────────────────────────────────
configure snmpv3 add user netmon authentication sha <CHANGE-ME-snmp-auth-pass> privacy aes <CHANGE-ME-snmp-priv-pass>
configure snmpv3 add group NETDESIGN-RO user netmon sec-model usm
disable snmp access snmp-v1v2c
#
# ── LLDP ──────────────────────────────────────────────────────────────────────
enable lldp ports all
#`
}

function extremeExosConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = [], appTypes: AppType[] = [], useCase: UseCase | '' = ''): string {
  // AN9: a campus switch is not a fabric leaf. Distribution used to fall into
  // the leaf branch (eBGP, VXLAN, the SERVERS tenant VLAN) and never trunked
  // the Data/Voice VLANs its own access switches carried.
  if (dev.subLayer === 'distribution' || dev.subLayer === 'access') {
    return perBlockPlaceholders(extremeCampusConfig(dev, idx, allDevices, appTypes), dev, allDevices)
  }
  idx = roleIndex(dev, allDevices, idx)
  const segs = overlaySegments(appTypes)
  const isSpine = dev.subLayer === 'spine'
  // Z8 — real identity + real peers. EXOS shipped `configure bgp AS-number
  // <CHANGE-ME-asn>` on both roles and `<CHANGE-ME-leaf-range>` /
  // `<CHANGE-ME-spine1-ip>` peers, so the fabric never formed a session.
  const asn = isSpine ? 65000 : 65000 + Math.floor(idx / 2) + 1
  const lo0ip = isSpine
    ? roleIp('10.255.1.1', RoleSlot.SpineLoopback, idx)
    : roleIp('10.255.2.1', RoleSlot.LeafLoopback, idx)
  const exosLinks = closFabricLinks(isSpine ? 'spine' : 'leaf', dev, allDevices)
  const exosFabricIfaces = exosLinks.map(l => {
    const port = fabricPort(dev, isSpine ? 'spine' : 'leaf', l.ifIndex).n
    const vlanName = `P2P-${port}`
    return `create vlan ${vlanName}
configure vlan ${vlanName} add ports ${port} untagged
configure vlan ${vlanName} ipaddress ${l.localIp.replace('/31', ' 255.255.255.254')}
configure ports ${port} description-string "${isSpine ? 'DOWNLINK' : 'UPLINK'}: ${l.peerHostname}"
enable ipforwarding vlan ${vlanName}`
  }).join('\n')
  const exosLeafPeers = allDevices
    .filter(d => d.subLayer === 'leaf')
    .map((_d, i) => {
      const ip = roleIp('10.255.2.1', RoleSlot.LeafLoopback, i)
      return `create bgp neighbor ${ip} remote-AS-number ${65000 + Math.floor(i / 2) + 1} multi-hop
configure bgp neighbor ${ip} source-interface ipaddress ${lo0ip}
enable bgp neighbor ${ip} capability l2vpn-evpn
enable bgp neighbor ${ip} address-family l2vpn-evpn next-hop-unchanged`
    }).join('\n')
  const exosLinkedSpines = new Set(exosLinks.map(l => l.peerHostname))
  const exosSpinePeers = allDevices
    .filter(d => d.subLayer === 'spine')
    .map((d, i) => ({ d, i }))
    .filter(x => exosLinkedSpines.size === 0 || exosLinkedSpines.has(x.d.hostname))
    .map(x => {
      const ip = roleIp('10.255.1.1', RoleSlot.SpineLoopback, x.i)
      return `create bgp neighbor ${ip} remote-AS-number 65000 multi-hop
configure bgp neighbor ${ip} source-interface ipaddress ${lo0ip}
enable bgp neighbor ${ip} capability l2vpn-evpn`
    }).join('\n')
  const exosHostMax = isSpine ? 0 : leafHostPortMax(dev, allDevices)
  // AM8: per the ExtremeXOS command reference a neighbor is created with
  // `create bgp neighbor` (there is no `configure bgp add neighbor`), and BFD
  // protects only directly connected peers and must be set while the peer is
  // still disabled — so it is configured here, on the /31 peers, before the
  // `enable bgp neighbor all` below.
  const exosUnderlayPeers = exosLinks.map(l =>
    `create bgp neighbor ${l.peerIp} remote-AS-number ${isSpine ? 65000 + Math.floor(l.peerIdx / 2) + 1 : 65000}
configure bgp neighbor ${l.peerIp} bfd on`,
  ).join('\n')
  const exosFwLinks = isSpine ? [] : fwHandoffPlan(dev, allDevices, 'border-leaf')
  // AP5: a leaf pair is an MLAG pair. Extreme's EVPN designs multihome with
  // MLAG: both peers share ONE local-endpoint (LTEP) address and a common LACP
  // MAC, the ISC carries the tenant VLAN, and iBGP runs between the peers.
  const mlag = isSpine ? null : leafPairPlan(dev, idx, allDevices)
  const [isc1, isc2] = isSpine ? ['', ''] : peerLinkPorts(dev)
  const exosLagPort = exosHostMax >= 2 ? exosHostMax : 0
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : ${dev.subLayer}
# Model  : ${dev.model}
# OS     : Extreme Switch Engine (EXOS) 32.x
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

${exosMgmtBlock(dev)}
# ── Loopback (router-id / BGP source) ────────────────────────────────────────
create vlan Loopback0
enable loopback-mode vlan Loopback0
configure vlan Loopback0 ipaddress ${lo0ip} 255.255.255.255
#
# ── FABRIC LINKS (topology-driven from BOM port-math, Z8) ─────────────────────
${exosFabricIfaces || '# No fabric peers in this design'}
#
# ── BGP + EVPN / Fabric ───────────────────────────────────────────────────────
configure bgp AS-number ${asn}
configure bgp routerid ${lo0ip}
enable bgp
# Underlay (AM6): one IPv4 session per fabric /31 carries the loopbacks. It was
# missing — only loopback-to-loopback sessions existed, with no IGP and nothing
# advertising a loopback, so no EXOS fabric session could ever come up.
configure bgp add network ${lo0ip}/32${mlag ? `
configure bgp add network ${mlag.vtepVip}/32` : ''}
${exosUnderlayPeers || '# No fabric links in this design'}
${isSpine
  ? `# Spine: one eBGP session per leaf, derived from the BOM. next-hop-unchanged is
# mandatory — the spine is not a VTEP, so rewriting the EVPN next-hop to itself
# black-holes every overlay route. multi-hop: the sessions run loopback to
# loopback, which EXOS refuses for eBGP without it.
${exosLeafPeers || '# No leaves in fabric'}`
  : `# Leaf: one eBGP session per LINKED spine
${exosSpinePeers || '# No spines in fabric'}
# iBGP to the MLAG peer across the ISC (AP5): a member that loses every uplink
# still reaches the fabric through its peer.
create bgp neighbor ${mlag!.peerIp} remote-AS-number ${asn}
configure bgp neighbor ${mlag!.peerIp} address-family ipv4-unicast next-hop-self`}
configure bgp neighbor all timer keep-alive 3 hold-time 9
enable bgp neighbor all
#${exosFwLinks.length ? `
# ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster — both units'
#    ports in it, the leaf routes on its VLAN interface) ────────────────────
create vrf TENANT-A
${fwHandoffSegments(exosFwLinks).map(g => `create vlan FW-TRANSIT-${g.cluster + 1} tag ${g.vlan} vr TENANT-A
configure vlan FW-TRANSIT-${g.cluster + 1} add ports ${g.ports.join(',')} untagged
configure vlan FW-TRANSIT-${g.cluster + 1} ipaddress ${g.ip} ${FW_HANDOFF_MASK}
enable ipforwarding vlan FW-TRANSIT-${g.cluster + 1}
configure iproute add default ${g.fwIp} vr TENANT-A`).join('\n')}
${exosFwLinks.map(x => `configure ports ${x.name} description-string "FW-HANDOFF: ${x.fw.hostname}"`).join('\n')}
#` : ''}
# ── Jumbo MTU (VXLAN 50B overhead → underlay must be jumbo) ───────────────────
enable jumbo-frame ports all
configure jumbo-frame-size 9216
${isSpine ? `#
# The spine is not a VTEP (AM3: it used to create the VNI too).` : `#
# VXLAN / EVPN — the local endpoint is the tunnel source; without it (AM3)
# the leaf had a VNI and nowhere to originate a tunnel from.
# AP5: the MLAG pair presents ONE local endpoint — its shared LTEP address.
create vlan LTEP
enable loopback-mode vlan LTEP
configure vlan LTEP ipaddress ${mlag!.vtepVip} 255.255.255.255
enable ipforwarding vlan LTEP
configure virtual-network local-endpoint ipaddress ${mlag!.vtepVip} vr VR-Default
# AN6: the tenant VLAN and its server ports. This leaf used to attach a VLAN
# named Data that only access switches create, so the VNI had no member VLAN
# and no host could attach to it.
${segs.map(g => `create vlan ${g.name} tag ${g.vlan}`).join('\n')}
${exosHostMax > 0 ? segs.map((g, i) => `configure vlan ${g.name} add ports 1-${exosHostMax} ${i ? 'tagged' : 'untagged'}\n`).join('') : ''}# NOT generated: the tenant default gateway and the L3VNI. The EXOS commands for
# symmetric IRB could not be confirmed from Extreme's documentation, so servers
# reach hosts in their own segment only. Add a gateway from Extreme's EVPN guide
# for your release, or route between segments on the firewall.
#
# ── MLAG (AP5 — HA pair with ${mlag!.peerHostname}) ────────────────────────────
enable sharing ${isc1} grouping ${isc1}-${isc2} algorithm address-based L3 lacp
create vlan ISC tag 4094
configure vlan ISC add ports ${isc1} tagged
configure vlan ISC ipaddress ${mlag!.localIp} 255.255.255.254
enable ipforwarding vlan ISC
${segs.map(g => `configure vlan ${g.name} add ports ${isc1} tagged`).join('\n')}
create mlag peer "${mlag!.peerHostname}"
configure mlag peer "${mlag!.peerHostname}" ipaddress ${mlag!.peerIp} vr VR-Default
configure mlag peer "${mlag!.peerHostname}" lacp-mac ${mlag!.lacpMac}
${exosLagPort ? `# Dual-homed server: one LACP LAG spanning both MLAG peers.
enable sharing ${exosLagPort} grouping ${exosLagPort} lacp
enable mlag port ${exosLagPort} peer "${mlag!.peerHostname}" id 1
` : ''}#
${segs.map(g => `create virtual-network "VNI-${g.l2vni}" vxlan vni ${g.l2vni}
configure virtual-network "VNI-${g.l2vni}" add vlan ${g.name}`).join('\n')}
# EVPN instances with EXPLICIT route-targets (AM8). EXOS auto-derives RTs from
# the local AS (RFC 8365), and each leaf pair has its own AS, so auto RTs would
# differ per pair and no leaf would import another pair's routes (the AN5 defect).
${segs.map(g => `create bgp evpn instance EVI-${g.l2vni}
configure bgp evpn instance EVI-${g.l2vni} vxlan vni ${g.l2vni}
configure bgp evpn instance EVI-${g.l2vni} route-target both add ${g.rt}${useCase === 'multisite' ? `
configure bgp evpn instance EVI-${g.l2vni} route-target both add ${DCI_RT_ASN}:${g.l2vni}` : ''}`).join('\n')}`}
`
}

/**
 * EXOS campus distribution / access on the shared CAMPUS_VLANS plan (AN9).
 * EXOS numbers ports sequentially, so uplinks follow the host ports.
 */
function extremeCampusConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = [], appTypes: AppType[] = []): string {
  const mgmtIp = campusMgmtIp(dev, allDevices, idx)
  idx = roleIndex(dev, allDevices, idx)
  const isDist = dev.subLayer === 'distribution'
  const { isPrimary, peerHostname } = haPairInfo(dev, idx, allDevices)
  const { data, voice } = CAMPUS_VLANS
  const { mgmt } = campusBlockOf(dev, allDevices)
  const hasVoice = appTypes.includes('voice')
  const hasAp = campusAps(allDevices).length > 0
  const aps = accessApPorts(dev, allDevices)
  const apV = WLAN_VLANS.ap
  const ports = dev.ports || 48
  const upStart = ports + 1
  const header = `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : ${isDist ? `Campus Distribution (VRRP pair with ${peerHostname})` : 'Campus Access'}
# Model  : ${dev.model}
# OS     : Extreme Switch Engine (EXOS) 32.x
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

${exosMgmtBlock(dev)}`
  const vlans = `# ── VLANs (campus plan) ──────────────────────────────────────────────────────
create vlan ${data.name} tag ${data.id}
${hasVoice ? `create vlan ${voice.name} tag ${voice.id}
` : ''}${hasAp ? `create vlan ${apV.name} tag ${apV.id}
` : ''}create vlan ${mgmt.name} tag ${mgmt.id}`
  // Carry the plan on a trunk: data (+voice) tagged, management native.
  const trunk = (range: string) => `configure vlan ${data.name} add ports ${range} tagged
${hasVoice ? `configure vlan ${voice.name} add ports ${range} tagged
` : ''}${hasAp ? `configure vlan ${apV.name} add ports ${range} tagged
` : ''}configure vlan ${mgmt.name} add ports ${range} untagged`

  if (!isDist) {
    return `${header}
${vlans}
#
# ── Edge ports ───────────────────────────────────────────────────────────────
configure vlan ${data.name} add ports 1-${accessUserMax(dev, allDevices)} untagged
${hasVoice ? `configure vlan ${voice.name} add ports 1-${accessUserMax(dev, allDevices)} tagged
` : ''}${aps.map(x => `configure vlan ${apV.name} add ports ${x.name} untagged
configure vlan ${data.name} add ports ${x.name} tagged
configure ports ${x.name} description-string "AP: ${x.ap.hostname}"
`).join('')}enable inline-power
configure inline-power usage-threshold 85
enable stpd s0 ports 1-${ports}
configure stpd s0 ports edge-safeguard enable 1-${ports}
#
# ── Split uplinks, one to each distribution switch (the pair is not stacked,
# so one LACP bundle across both would suspend a member) ──────────────────
${trunk(`${upStart}-${upStart + 1}`)}
${campusUplinkPeers(dev, allDevices).map((h, i) => `configure ports ${upStart + i} description-string "UPLINK-${i + 1}: ${h}"`).join('\n')}
#
# ── Management SVI ───────────────────────────────────────────────────────────
configure vlan ${mgmt.name} ipaddress ${mgmtIp} 255.255.255.0
configure iproute add default ${mgmt.vip}
`
  }

  const lo0ip = roleIp('10.255.3.1', RoleSlot.CampusLoopback, idx)
  const fwLinks = fwHandoffPlan(dev, allDevices, 'distribution')
  const downMax = Math.max(1, ports - fwLinks.length)
  const prio = isPrimary ? 110 : 100
  const [plA, plB] = peerLinkPorts(dev)
  const peerLink = `${plA}-${plB}`
  const coreUp = upStart + 2
  const coreLinks = campusCoreLinks(dev, allDevices)
  const svi = (name: string, id: number, ip: string, mask: string, vip: string) => `configure vlan ${name} ipaddress ${ip} ${mask}
enable ipforwarding vlan ${name}
create vrrp vlan ${name} vrid ${id}
configure vrrp vlan ${name} vrid ${id} priority ${prio}
configure vrrp vlan ${name} vrid ${id} add ${vip}
enable vrrp vlan ${name} vrid ${id}`
  return `${header}
${vlans}
#
# ── Downlink trunks to access ────────────────────────────────────────────────
${trunk(`1-${downMax}`)}
#
# ── Peer link to ${peerHostname} (LACP, carries every campus VLAN) ─────────────
enable sharing ${upStart} grouping ${peerLink} algorithm address-based L3 lacp
${trunk(`${upStart}`)}
#
# ── SVIs + VRRP (shared subnet with the peer distribution switch) ────────────
${svi(data.name, data.id, `<CHANGE-ME-vlan${data.id}-ip>`, `<CHANGE-ME-vlan${data.id}-mask>`, `<CHANGE-ME-vlan${data.id}-vip>`)}
${hasVoice ? `${svi(voice.name, voice.id, `<CHANGE-ME-vlan${voice.id}-ip>`, `<CHANGE-ME-vlan${voice.id}-mask>`, `<CHANGE-ME-vlan${voice.id}-vip>`)}
` : ''}${hasAp ? `${svi(apV.name, apV.id, `<CHANGE-ME-vlan${apV.id}-ip>`, `<CHANGE-ME-vlan${apV.id}-mask>`, `<CHANGE-ME-vlan${apV.id}-vip>`)}
` : ''}${svi(mgmt.name, mgmt.id, mgmtIp, '255.255.255.0', mgmt.vip)}
configure bootprelay add <CHANGE-ME-dhcp-server-ip> vr VR-Default
${[data.name, ...(hasVoice ? [voice.name] : []), ...(hasAp ? [apV.name] : [])].map(v => `enable bootprelay ipv4 vlan ${v}`).join('\n')}
#
# ── Loopback (router-id) ─────────────────────────────────────────────────────
create vlan Loopback0
enable loopback-mode vlan Loopback0
configure vlan Loopback0 ipaddress ${lo0ip} 255.255.255.255
#
# ── Routed uplink to the campus core ─────────────────────────────────────────
${coreLinks.length ? coreLinks.map((l, i) => exosP2p(`UPLINK-CORE-${i + 1}`, l.name, l.localIp, `UPLINK-TO-CORE-${i + 1}: ${l.peer.hostname}`)).join('\n') : `create vlan UPLINK-CORE
configure vlan UPLINK-CORE add ports ${coreUp} untagged
configure vlan UPLINK-CORE ipaddress <CHANGE-ME-core-uplink-ip> <CHANGE-ME-core-uplink-mask>
enable ipforwarding vlan UPLINK-CORE`}
${fwLinks.length ? `#
# ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster — both units'
#    ports in it; the firewall holds the floating .2) ──────────────────────
${fwHandoffSegments(fwLinks).map(g => `create vlan FW-TRANSIT-${g.cluster + 1} tag ${g.vlan}
configure vlan FW-TRANSIT-${g.cluster + 1} add ports ${g.ports.join(',')} untagged
configure vlan FW-TRANSIT-${g.cluster + 1} ipaddress ${g.ip} ${FW_HANDOFF_MASK}
enable ipforwarding vlan FW-TRANSIT-${g.cluster + 1}
configure iproute add default ${g.fwIp}`).join('\n')}
${fwLinks.map(x => `configure ports ${x.name} description-string "FW-HANDOFF: ${x.fw.hostname}"`).join('\n')}
` : ''}#
# ── OSPF ─────────────────────────────────────────────────────────────────────
configure ospf routerid ${lo0ip}
configure ospf add vlan Loopback0 area 0.0.0.0 passive
configure ospf add vlan ${data.name} area 0.0.0.0 passive
${hasVoice ? `configure ospf add vlan ${voice.name} area 0.0.0.0 passive
` : ''}${hasAp ? `configure ospf add vlan ${apV.name} area 0.0.0.0 passive
` : ''}configure ospf add vlan ${mgmt.name} area 0.0.0.0 passive
${coreLinks.length ? coreLinks.map((_, i) => exosP2pOspf(`UPLINK-CORE-${i + 1}`)).join('\n') : 'configure ospf add vlan UPLINK-CORE area 0.0.0.0 link-type point-to-point'}
${fwHandoffSegments(fwLinks).map(g => `configure ospf add vlan FW-TRANSIT-${g.cluster + 1} area 0.0.0.0 passive`).join('\n')}${fwLinks.length ? `
enable ospf export static cost 10 type ase-type-2` : ''}
enable ospf
#
# ── Spanning tree (distribution is root for the campus VLANs) ────────────────
configure stpd s0 priority ${isPrimary ? 4096 : 8192}
enable stpd s0
`
}

// ── Nokia SR Linux Config ───────────────────────────────────────────────────

function nokiaSrLinuxConfig(dev: BOMDevice, idx: number, isMultisite = false, protoFeatures: string[] = [], needsRoce = false, allDevices: BOMDevice[] = [], appTypes: AppType[] = []): string {
  idx = roleIndex(dev, allDevices, idx)
  const segs = overlaySegments(appTypes)
  const t = TENANT_OVERLAY
  const isSpine = dev.subLayer === 'spine'
  // Lossless QoS is NOT generated for SR Linux: PFC there needs a pfc-queue, a
  // buffer reservation per forwarding complex and a pfc-mapping-profile whose
  // form changes between releases. The block emitted before covered one port
  // with statements that match no release. V-09 reports the gap.
  const losslessNote = needsRoce ? `

    # ── Lossless RoCEv2 QoS is NOT generated for SR Linux ───────────────────
    # Configure PFC (priority 3, DSCP 26) and ECN from Nokia's QoS guide for
    # your release before carrying RoCE or NVMe/RoCE on this fabric.` : ''
  const asn = isSpine ? 65000 : evpnMhLeafAsn(idx)
  const lo0ip = isSpine
    ? roleIp('10.255.1.1', RoleSlot.SpineLoopback, idx)
    : roleIp('10.255.2.1', RoleSlot.LeafLoopback, idx)
  // System-id from the zero-padded loopback (10.255.2.1 → 0102.5500.2001); the
  // unpadded digits gave a NET of the wrong length.
  const isisSysId = lo0ip.split('.').map(o => o.padStart(3, '0')).join('').match(/.{4}/g)!.join('.')
  const role = isSpine ? 'Spine' : 'Leaf (ToR / VTEP)'
  const ipv6 = protoFeatures.includes('IPv6 Dual-Stack')
  // IPv6 dual-stack underlay: a system0 v6 loopback + IS-IS ipv6-unicast AF.
  const sys0v6 = ipv6 ? `
            ipv6 {
                address <CHANGE-ME-system0-v6>/128 { }
            }` : ''
  const isisV6 = ipv6 ? `
                ipv6-unicast {
                    admin-state enable
                }` : ''
  // Multisite DCI: stretch the mac-vrf across sites with the shared
  // ${DCI_RT_ASN}:<vni> route-target namespace (A7 parity with NX-OS/Arista).
  // AN5: always explicit. With no route-target SR Linux derives one from the
  // local AS, and Z8 gave every leaf pair its own AS — so leaves in different
  // pairs never imported each other's MACs. Multisite uses the stretched
  // ${DCI_RT_ASN} namespace so every site imports the same target.
  const bgpVpn = (vni: number) => `bgp-vpn {
                bgp-instance 1 {
                    route-target {
                        export-rt target:${isMultisite ? DCI_RT_ASN : 65000}:${vni}
                        import-rt target:${isMultisite ? DCI_RT_ASN : 65000}:${vni}
                    }
                }
            }`

  // Z8 — real eBGP peers derived from the BOM, the same treatment X1/X3/X4
  // gave Cisco/Arista/Juniper. The spine had NO neighbors at all (just an
  // empty peer-group with an iBGP `route-reflector client` on an eBGP
  // session), and the leaf peered two `<CHANGE-ME-spine*-lo0>` placeholders,
  // so a Nokia fabric never formed a single session.
  const nokiaLeafPeers = allDevices
    .filter(d => d.subLayer === 'leaf')
    .map((_d, i) => `                neighbor ${roleIp('10.255.2.1', RoleSlot.LeafLoopback, i)} {
                    peer-as ${evpnMhLeafAsn(i)}
                    peer-group leaf-peers
                }`)
    .join('\n')
  const nokiaLinkedSpines = new Set(closFabricLinks('leaf', dev, allDevices).map(l => l.peerHostname))
  const nokiaSpinePeers = allDevices
    .filter(d => d.subLayer === 'spine')
    .map((d, i) => ({ d, i }))
    .filter(x => nokiaLinkedSpines.size === 0 || nokiaLinkedSpines.has(x.d.hostname))
    .map(x => `                neighbor ${roleIp('10.255.1.1', RoleSlot.SpineLoopback, x.i)} {
                    peer-as 65000
                    peer-group spine-peers
                }`)
    .join('\n')
  // Topology-driven fabric interfaces (Z8): the generator used to hardcode
  // ethernet-1/1 and 1/2 no matter how many links the BOM actually planned.
  const nokiaLinks = closFabricLinks(isSpine ? 'spine' : 'leaf', dev, allDevices)
  const nokiaFabricIfaces = nokiaLinks.map(l => `    interface ${fabricPort(dev, isSpine ? 'spine' : 'leaf', l.ifIndex).name} {
        description "${isSpine ? 'DOWNLINK' : 'UPLINK'}: ${l.peerHostname}"
        admin-state enable
        mtu 9232
        subinterface 0 {
            ipv4 {
                address ${l.localIp} { }
            }
        }
    }`).join('\n') || `    interface ethernet-1/1 {
        admin-state enable
        mtu 9232
    }`
  const nokiaFabricNiIfaces = nokiaLinks
    .map(l => `        interface ${fabricPort(dev, isSpine ? 'spine' : 'leaf', l.ifIndex).name}.0 { }`).join('\n')
  // Server-facing ports — the mac-vrf and its VNI had no member ports (Z1 class).
  const nokiaHostMax = isSpine ? 0 : leafHostPortMax(dev, allDevices)
  // AP5: SR Linux multihomes a server with an EVPN Ethernet segment on a LACP
  // LAG (all-active, RFC 8365). Both pair members carry the SAME ESI and the
  // SAME LACP system-id, or the server sees two partners and splits the bundle.
  const nokiaEs = isSpine ? null : leafPairPlan(dev, idx, allDevices)
  const nokiaEsMember = nokiaHostMax >= 2 ? nokiaHostMax : 0
  const nokiaAccessMax = nokiaEsMember ? nokiaHostMax - 1 : nokiaHostMax
  const nokiaEsi = nokiaEs ? nokiaEs.esi.replace(/\./g, '').match(/../g)!.join(':') : ''
  // One bridged subinterface per segment: untagged for the server VLAN, tagged
  // for the storage VLANs when the design has them.
  const nokiaHostSubifs = segs.length === 1 ? `        vlan-tagging false
        subinterface 0 {
            type bridged
        }` : `        vlan-tagging true
${segs.map((g, i) => `        subinterface ${i ? g.vlan : 0} {
            type bridged
            vlan {
                encap {
                    ${i ? `single-tagged {
                        vlan-id ${g.vlan}
                    }` : `untagged {
                    }`}
                }
            }
        }`).join('\n')}`
  const nokiaHostIfaces = nokiaHostMax > 0 ? `    # ── SERVER / HOST PORTS (tenant VLAN 10) ────────────────────────────────${nokiaAccessMax > 0 ? `
    interface ethernet-1/{1..${nokiaAccessMax}} {
        description "SERVER-ACCESS"
        admin-state enable
${nokiaHostSubifs}
    }` : ''}${nokiaEsMember ? `
    # Dual-homed server: LACP LAG in an EVPN Ethernet segment (AP5).
    interface ethernet-1/${nokiaEsMember} {
        description "SERVER-ACCESS (ES-LAG member)"
        admin-state enable
        ethernet {
            aggregate-id lag1
        }
    }
    interface lag1 {
        description "DUAL-HOMED SERVER (ES pair ${nokiaEs!.pairId})"
        admin-state enable
${nokiaHostSubifs}
        lag {
            lag-type lacp
            lacp {
                interval FAST
                lacp-mode ACTIVE
                system-id-mac ${nokiaEs!.lacpMac.toUpperCase()}
                system-priority 100
            }
        }
    }` : ''}` : ''
  // Border-leaf firewall handoff (Z3b) — routed /31 inside the tenant ip-vrf.
  const nokiaFwLinks = isSpine ? [] : fwHandoffPlan(dev, allDevices, 'border-leaf')
  const nokiaFwIfaces = nokiaFwLinks.length ? `
    # ── FIREWALL HANDOFF (AN10: one bridged transit segment per HA cluster —
    #    both units' ports in a mac-vrf, routed by an IRB in TENANT-A; the
    #    firewall's inside address floats between the units) ───────────────
${nokiaFwLinks.map(x => `    interface ${x.name} {
        description "FW-HANDOFF: ${x.fw.hostname}"
        admin-state enable
        subinterface 0 {
            type bridged
        }
    }`).join('\n')}
${fwHandoffSegments(nokiaFwLinks).map(g => `    network-instance FW-TRANSIT-${g.cluster + 1} {
        type mac-vrf
${g.ports.map(p => `        interface ethernet-1/${p}.0 { }`).join('\n')}
        interface irb0.${g.vlan} { }
    }`).join('\n')}` : ''

  // Overlay sessions run loopback to loopback over the IS-IS underlay and carry
  // EVPN only.
  const nokiaGroup = (name: string) => `                group ${name} {
                    afi-safi evpn {
                        admin-state enable
                    }
                    afi-safi ipv4-unicast {
                        admin-state disable
                    }
                    multihop {
                        admin-state enable
                        maximum-hops 2
                    }
                    transport {
                        local-address ${lo0ip}
                    }
                }`
  const bgpNeighbors = isSpine
    ? `${nokiaGroup('leaf-peers')}
${nokiaLeafPeers || '                # No leaves in fabric'}`
    : `${nokiaGroup('spine-peers')}
${nokiaSpinePeers || '                # No spines in fabric'}`

  const fwSegs = fwHandoffSegments(nokiaFwLinks)
  const evpnBlock = isSpine ? '' : `
    # ── VXLAN TUNNEL INTERFACES (one bridged VNI per segment, one routed L3VNI) ─
    tunnel-interface vxlan1 {
${segs.map(g => `        vxlan-interface ${g.vlan} {
            type bridged
            ingress {
                vni ${g.l2vni}
            }
        }`).join('\n')}
        vxlan-interface ${t.l3vni} {
            type routed
            ingress {
                vni ${t.l3vni}
            }
        }
    }

    # ── ANYCAST GATEWAYS: the same address and MAC on every leaf. The MAC comes
    #    from virtual-router-id, which must match fabric-wide. ────────────────
    interface irb0 {
        admin-state enable
${segs.map(g => `        subinterface ${g.vlan} {
            description "${g.name} ANYCAST-GW"
            ipv4 {
                address ${g.gw}/24 {
                    anycast-gw true
                }
                arp {
                    learn-unsolicited true
                    host-route {
                        populate dynamic {
                        }
                    }
                    evpn {
                        advertise dynamic {
                        }
                    }
                }
            }
            anycast-gw {
                virtual-router-id 1
            }
        }`).join('\n')}${fwSegs.map(g => `
        subinterface ${g.vlan} {
            description "FW-TRANSIT-${g.cluster + 1}"
            ipv4 {
                address ${g.ip}/${FW_HANDOFF_PREFIX} {
                }
            }
        }`).join('')}
    }

${segs.map((g, i) => `    network-instance ${g.name} {
        type mac-vrf
        admin-state enable${nokiaAccessMax > 0 ? `
        interface ethernet-1/{1..${nokiaAccessMax}}.${i ? g.vlan : 0} { }` : ''}${nokiaEsMember ? `
        interface lag1.${i ? g.vlan : 0} { }` : ''}
        interface irb0.${g.vlan} { }
        vxlan-interface vxlan1.${g.vlan} { }
        protocols {
            bgp-evpn {
                bgp-instance 1 {
                    admin-state enable
                    vxlan-interface vxlan1.${g.vlan}
                    evi ${g.l2vni}
                    ecmp 8
                }
            }
            ${bgpVpn(g.l2vni)}
        }
    }`).join('\n')}

    # ── TENANT IP-VRF (symmetric IRB: type-5 routes over the L3VNI) ──────────
    network-instance ${t.vrf} {
        type ip-vrf
        admin-state enable
${[...segs.map(g => g.vlan), ...fwSegs.map(g => g.vlan)].map(v => `        interface irb0.${v} { }`).join('\n')}
        vxlan-interface vxlan1.${t.l3vni} { }
        protocols {
            bgp-evpn {
                bgp-instance 1 {
                    admin-state enable
                    vxlan-interface vxlan1.${t.l3vni}
                    evi ${t.l3vni}
                    ecmp 8
                }
            }
            ${bgpVpn(t.l3vni)}
        }${fwSegs.length ? `
        static-routes {
            route 0.0.0.0/0 {
                next-hop-group fw-perimeter
            }
        }
        next-hop-groups {
            group fw-perimeter {
${fwSegs.map((g, i) => `                nexthop ${i + 1} {
                    ip-address ${g.fwIp}
                }`).join('\n')}
            }
        }` : ''}
    }`

  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : DC ${role}
# OS     : Nokia SR Linux
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

    system {
        name {
            host-name ${dev.hostname}
        }
        dns {
            server-list [ <CHANGE-ME-dns-ip> ]
        }
        ntp {
            server <CHANGE-ME-ntp-primary> { }
            server <CHANGE-ME-ntp-secondary> { }
        }
        logging {
            remote-server <CHANGE-ME-syslog-ip> {
                transport udp
            }
        }
        aaa {
            authentication {
                authentication-method [ TACACS local ]
                user admin {
                    password "<CHANGE-ME-admin-password>"
                    role admin
                }
            }
            server-group TACACS {
                type tacacs
                server <CHANGE-ME-tacacs-primary-ip> {
                    network-instance mgmt
                    tacacs {
                        secret-key "<CHANGE-ME-tacacs-key>"
                    }
                }
            }
        }
        ssh-server {
            network-instance mgmt
        }
        grpc-server mgmt {
            admin-state enable
            rate-limit 65000
            network-instance mgmt
        }
        gnmi-server {
            admin-state enable
            network-instance mgmt
        }${nokiaEsMember ? `
        network-instance {
            protocols {
                evpn {
                    ethernet-segments {
                        bgp-instance 1 {
                            ethernet-segment ES-${nokiaEs!.pairId} {
                                admin-state enable
                                esi ${nokiaEsi}
                                multi-homing-mode all-active
                                interface lag1 {
                                }
                            }
                        }
                    }
                }
                bgp-vpn {
                    bgp-instance 1 {
                    }
                }
            }
        }` : ''}
    }

    interface mgmt0 {
        admin-state enable
        subinterface 0 {
            ipv4 {
                address <CHANGE-ME-mgmt-ip>/24 { }
            }
        }
    }

    interface system0 {
        admin-state enable
        subinterface 0 {
            ipv4 {
                address ${lo0ip}/32 { }
            }${sys0v6}
        }
    }

    # ── FABRIC LINKS (topology-driven from BOM port-math, Z8) ───────────────
    # Jumbo MTU — VXLAN adds 50B, so the underlay must be jumbo.
${nokiaFabricIfaces}
${nokiaHostIfaces}${nokiaFwIfaces}

    network-instance mgmt {
        type ip-vrf
        interface mgmt0.0 { }
        protocols {
            linux {
                import-routes true
                export-routes true
            }
        }
        static-routes {
            route 0.0.0.0/0 {
                next-hop-group mgmt-gw
            }
        }
        next-hop-groups {
            group mgmt-gw {
                nexthop 1 {
                    ip-address <CHANGE-ME-oob-gateway>
                }
            }
        }
    }

    network-instance default {
        type default
        interface system0.0 { }
${nokiaFabricNiIfaces}
        protocols {
            isis {
                instance default {
                    admin-state enable
                    level-capability L2
                    net [ 49.0001.${isisSysId}.00 ]
                    ipv4-unicast {
                        admin-state enable
                    }${isisV6}
                    interface system0.0 {
                        passive true
                    }${nokiaLinks.map(l => `
                    interface ${fabricPort(dev, isSpine ? 'spine' : 'leaf', l.ifIndex).name}.0 {
                        circuit-type point-to-point
                    }`).join('')}
                }
            }
            bgp {
                autonomous-system ${asn}
                router-id ${lo0ip}
                # SR Linux rejects every eBGP route in and out unless a policy
                # accepts it; this fabric's eBGP peers are all our own switches.
                ebgp-default-policy {
                    import-reject-all false
                    export-reject-all false
                }
                failure-detection {
                    enable-bfd true
                    fast-failover true
                }
                afi-safi evpn {
                    admin-state enable${isSpine ? `
                    # A spine has no route-targets of its own, so it would drop
                    # every EVPN route. inter-as-vpn keeps and re-advertises
                    # them (Nokia Validated Design, 3-stage EVPN fabric).
                    evpn {
                        inter-as-vpn true
                    }` : ''}
                }
                afi-safi ipv4-unicast {
                    admin-state enable
                }
${bgpNeighbors}
            }
        }
    }
${evpnBlock}${losslessNote}
`
}

// ── Juniper Campus Config (distribution / access) ────────────────────────────

function juniperCampusConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = [], appTypes: AppType[] = []): string {
  const mgmtIp = campusMgmtIp(dev, allDevices, idx)
  idx = roleIndex(dev, allDevices, idx)
  const isDist = dev.subLayer === 'distribution'
  const isCore = dev.subLayer === 'core'
  const role = isCore ? 'Campus Core' : isDist ? 'Campus Distribution' : 'Campus Access'
  const { isPrimary } = haPairInfo(dev, idx, allDevices)
  const { data, voice } = CAMPUS_VLANS
  const { mgmt } = campusBlockOf(dev, allDevices)
  const hasVoice = appTypes.includes('voice')
  const hasAp = campusAps(allDevices).length > 0
  const aps = accessApPorts(dev, allDevices)
  const apV = WLAN_VLANS.ap
  // AN7: the router-id used to be 10.254.x — the anycast VTEP / vPC VIP
  // block — and access switches carried one too. Campus router-ids live in
  // 10.255.3.x like every other vendor's; access switches do not route.
  const lo0ip = isCore ? campusCoreLoopback(idx) : roleIp('10.255.3.1', RoleSlot.CampusLoopback, idx)
  const trunkMembers = `[ ${data.name}${hasVoice ? ` ${voice.name}` : ''}${hasAp ? ` ${apV.name}` : ''} ${mgmt.name} ]`
  // AN8: the firewall handoff took the top of the host block on Cisco only;
  // every other campus distribution left the cabled ports unconfigured.
  const fwLinks = isCore ? fwHandoffPlan(dev, allDevices, 'core') : isDist ? fwHandoffPlan(dev, allDevices, 'distribution') : []
  // AQ14: routed /31s between the core and the distribution switches.
  const coreLinks = isCore || isDist ? campusCoreLinks(dev, allDevices) : []
  const icl = isCore ? coreInterconnect(dev, allDevices) : undefined
  const iclPorts = icl ? peerLinkPorts(dev) : []
  const ospfP2p = (i: string) => `set protocols ospf area 0.0.0.0 interface ${i} interface-type p2p
set protocols ospf area 0.0.0.0 interface ${i} authentication md5 1 key "<CHANGE-ME-ospf-md5-key>"`
  const coreLinkBlock = coreLinks.map((l, i) => `set interfaces ${l.name} description "${isCore ? 'TO-DISTRIBUTION' : `UPLINK-TO-CORE-${i + 1}`}: ${l.peer.hostname} ${l.peerName}"
set interfaces ${l.name} unit 0 family inet address ${l.localIp}/31
${ospfP2p(`${l.name}.0`)}`).join('\n')
  const downlinkLast = Math.max(1, (dev.ports || 48) - fwLinks.length) - 1
  const vlanBlock = isCore ? (icl ? `set vlans ${CORE_ICL.name} vlan-id ${CORE_ICL.vlan}
set vlans ${CORE_ICL.name} l3-interface irb.${CORE_ICL.vlan}` : '# none') : `set vlans ${data.name} vlan-id ${data.id}
${hasVoice ? `set vlans ${voice.name} vlan-id ${voice.id}
` : ''}${hasAp ? `set vlans ${apV.name} vlan-id ${apV.id}
` : ''}set vlans ${mgmt.name} vlan-id ${mgmt.id}
set vlans ${mgmt.name} l3-interface irb.${mgmt.id}`
  const prio = isPrimary ? 110 : 100
  // AN7: each distribution switch used to put its SVIs in its OWN /24
  // (10.100.<idx>.1) with the VRRP VIP 10.100.0.1 — the pair shared no subnet,
  // so VRRP could never form and the second switch's VIP was not even on-link.
  const irb = (v: { id: number, name: string }) => `set vlans ${v.name} l3-interface irb.${v.id}
set interfaces irb unit ${v.id} description "${v.name}"
set interfaces irb unit ${v.id} family inet address <CHANGE-ME-vlan${v.id}-ip>/<CHANGE-ME-vlan${v.id}-prefixlen> vrrp-group ${v.id} virtual-address <CHANGE-ME-vlan${v.id}-vip> priority ${prio} preempt`

  const fwBlock = fwLinks.length ? `
!
# ── FIREWALL HANDOFF (AN10: one transit VLAN per HA cluster — both units in
#    it, routed on an IRB; the firewall holds the floating .2) ─────────────
${fwHandoffSegments(fwLinks).map(g => `set vlans FW-TRANSIT-${g.cluster + 1} vlan-id ${g.vlan}
set vlans FW-TRANSIT-${g.cluster + 1} l3-interface irb.${g.vlan}
set interfaces irb unit ${g.vlan} family inet address ${g.ip}/${FW_HANDOFF_PREFIX}
set protocols ospf area 0.0.0.0 interface irb.${g.vlan} passive
set routing-options static route 0.0.0.0/0 next-hop ${g.fwIp}`).join('\n')}
${fwLinks.map(x => `set interfaces ${x.name} description "FW-HANDOFF: ${x.fw.hostname}"
set interfaces ${x.name} unit 0 family ethernet-switching interface-mode access
set interfaces ${x.name} unit 0 family ethernet-switching vlan members FW-TRANSIT-${x.cluster + 1}`).join('\n')}
set policy-options policy-statement ORIGINATE-DEFAULT term 1 from protocol static
set policy-options policy-statement ORIGINATE-DEFAULT term 1 from route-filter 0.0.0.0/0 exact
set policy-options policy-statement ORIGINATE-DEFAULT term 1 then accept
set protocols ospf export ORIGINATE-DEFAULT` : ''

  const routingBlock = isCore
    ? `# ── DISTRIBUTION LINKS (routed /31, OSPF point-to-point) ─────────────────
set routing-options router-id ${lo0ip}
set protocols ospf area 0.0.0.0 interface lo0.0 passive
${coreLinkBlock}${icl ? `
!
# ── CORE INTERCONNECT to ${icl.peer.hostname} (LACP trunk) ────────────────
set chassis aggregated-devices ethernet device-count 1
${iclPorts.map(p => `set interfaces ${p} ether-options 802.3ad ae0`).join('\n')}
set interfaces ae0 description "CORE-INTERCONNECT to ${icl.peer.hostname}"
set interfaces ae0 aggregated-ether-options lacp active
set interfaces ae0 unit 0 family ethernet-switching interface-mode trunk
set interfaces ae0 unit 0 family ethernet-switching vlan members ${CORE_ICL.name}
set interfaces irb unit ${CORE_ICL.vlan} description "${CORE_ICL.name}"
set interfaces irb unit ${CORE_ICL.vlan} family inet address ${icl.localIp}/31
${ospfP2p(`irb.${CORE_ICL.vlan}`)}` : ''}${fwBlock}`
    : isDist
    ? `# ── SVIs + VRRP (shared subnet with the peer distribution switch) ──────────
${irb(data)}
${hasVoice ? `${irb(voice)}
` : ''}${hasAp ? `${irb(apV)}
` : ''}set interfaces irb unit ${mgmt.id} description "${mgmt.name}"
set interfaces irb unit ${mgmt.id} family inet address ${mgmtIp}/24 vrrp-group ${mgmt.id} virtual-address ${mgmt.vip} priority ${prio} preempt
set forwarding-options dhcp-relay server-group DHCP <CHANGE-ME-dhcp-server-ip>
set forwarding-options dhcp-relay active-server-group DHCP
${[data.id, ...(hasVoice ? [voice.id] : []), ...(hasAp ? [apV.id] : [])].map(v => `set forwarding-options dhcp-relay group CAMPUS interface irb.${v}`).join('\n')}
!
# ── OSPF UNDERLAY ────────────────────────────────────────────────────────
set protocols ospf area 0.0.0.0 interface lo0.0 passive
set routing-options router-id ${lo0ip}
set protocols ospf area 0.0.0.0 interface irb.${data.id} passive
${hasVoice ? `set protocols ospf area 0.0.0.0 interface irb.${voice.id} passive
` : ''}${hasAp ? `set protocols ospf area 0.0.0.0 interface irb.${apV.id} passive
` : ''}set protocols ospf area 0.0.0.0 interface irb.${mgmt.id} passive
${coreLinks.length ? coreLinkBlock : `set protocols ospf area 0.0.0.0 interface et-0/0/48.0 interface-type p2p
set protocols ospf area 0.0.0.0 interface et-0/0/49.0 interface-type p2p`}
!
# ── DOWNLINK TRUNKS TO ACCESS ────────────────────────────────────────────
set interfaces interface-range DOWNLINKS member-range xe-0/0/0 to xe-0/0/${downlinkLast}
set interfaces interface-range DOWNLINKS unit 0 family ethernet-switching interface-mode trunk
set interfaces interface-range DOWNLINKS unit 0 family ethernet-switching vlan members ${trunkMembers}
set interfaces interface-range DOWNLINKS native-vlan-id ${mgmt.id}${fwBlock}`
    : `# ── ACCESS LAYER (no routing, trunks to both distribution switches) ────
set interfaces irb unit ${mgmt.id} description "${mgmt.name}"
set interfaces irb unit ${mgmt.id} family inet address ${mgmtIp}/24
set routing-options static route 0.0.0.0/0 next-hop ${mgmt.vip}
!
set interfaces interface-range EDGE member-range ge-0/0/0 to ge-0/0/${accessUserMax(dev, allDevices) - 1}
set interfaces interface-range EDGE unit 0 family ethernet-switching interface-mode access
set interfaces interface-range EDGE unit 0 family ethernet-switching vlan members ${data.name}
${hasVoice ? `set switch-options voip interface access-ports vlan ${voice.name}
` : ''}!
${aps.map(x => `set interfaces ${x.name} description "AP: ${x.ap.hostname}"
set interfaces ${x.name} native-vlan-id ${apV.id}
set interfaces ${x.name} unit 0 family ethernet-switching interface-mode trunk
set interfaces ${x.name} unit 0 family ethernet-switching vlan members [ ${apV.name} ${data.name} ]
`).join('')}${campusAccessUplinks(dev).map((u, i) => `set interfaces ${u} description "UPLINK-${i + 1} to ${campusUplinkPeers(dev, allDevices)[i] ?? 'distribution'}"
set interfaces ${u} unit 0 family ethernet-switching interface-mode trunk
set interfaces ${u} unit 0 family ethernet-switching vlan members ${trunkMembers}
set interfaces ${u} native-vlan-id ${mgmt.id}`).join('\n')}`

  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : ${role}
# OS     : Juniper Junos (EX series)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

set system host-name ${dev.hostname}
set system domain-name <CHANGE-ME-domain.example.com>
set system name-server <CHANGE-ME-dns-ip>
set system login user admin class super-user authentication encrypted-password "<CHANGE-ME-admin-password>"
set system services ssh root-login deny
set system services ssh protocol-version v2
set system services netconf ssh
!
set system authentication-order [ tacplus password ]
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> secret "<CHANGE-ME-tacacs-key>"
!
set system syslog host <CHANGE-ME-syslog-ip> any info
set system ntp server <CHANGE-ME-ntp-primary> prefer
set system ntp server <CHANGE-ME-ntp-secondary>
!
# ── MANAGEMENT ──────────────────────────────────────────────────────────
set interfaces ${junosMgmtIf(dev.model)} unit 0 description "OOB-MANAGEMENT"
set interfaces ${junosMgmtIf(dev.model)} unit 0 family inet address <CHANGE-ME-mgmt-ip>/24
# Z5b/J3-4: the OOB default used to sit in inet.0 — a DATA-PLANE default route
# pointed out the management port, so any unresolved production traffic was
# sent to the OOB network. The management-instance knob puts ${junosMgmtIf(dev.model)} and its
# default route in the dedicated mgmt_junos routing instance instead.
set system management-instance
set routing-instances mgmt_junos routing-options static route 0.0.0.0/0 next-hop <CHANGE-ME-oob-gateway>
!
${isDist || isCore ? `# ── LOOPBACK ────────────────────────────────────────────────────────────
set interfaces lo0 unit 0 description "ROUTER-ID"
set interfaces lo0 unit 0 family inet address ${lo0ip}/32
!
` : ''}# ── VLANs ────────────────────────────────────────────────────────────────
${vlanBlock}
!
${routingBlock}
!
# ── SPANNING TREE ────────────────────────────────────────────────────────
set protocols rstp bridge-priority ${isDist ? '4096' : '32768'}
set protocols rstp interface all
!
# ── STORM CONTROL ────────────────────────────────────────────────────────
set forwarding-options storm-control-profiles default all bandwidth-percentage 80
!
# ── LLDP ─────────────────────────────────────────────────────────────────
set protocols lldp interface all
`
}

// ── Juniper SRX Firewall Config ──────────────────────────────────────────────

/**
 * Node-1 FPC slot for an SRX chassis cluster (Z5b/J3-8). Junos renumbers
 * node 1 by adding the platform's TOTAL FPC count to each original FPC
 * number, so the offset is model-specific — the generator previously
 * hardcoded 7 for every SRX, which is wrong on any platform that isn't a
 * 7-FPC box. Models we cannot state with confidence get a <CHANGE-ME-*>
 * placeholder rather than a plausible-but-wrong slot number; see Juniper's
 * "Chassis Cluster Slot Numbering and Logical Interface Naming".
 */
const SRX_NODE1_FPC: Array<[RegExp, number]> = [
  // SRX4600: renumbering constant 7 (node 0 xe-1/0/0 → node 1 xe-8/0/0), per
  // Juniper's chassis-cluster slot-numbering table (AN10).
  [/SRX\s?4600\b/i,     7],
  [/SRX\s?3(00|20)\b/i, 3],
  [/SRX\s?3(40|45)\b/i, 5],
  [/SRX\s?550\b/i,      9],
  [/SRX\s?1500\b/i,     7],
]

function srxNode1Fpc(model: string): string {
  for (const [re, fpc] of SRX_NODE1_FPC) if (re.test(model)) return String(fpc)
  return '<CHANGE-ME-node1-fpc>'
}

/**
 * Per-model SRX port plan, from Juniper's hardware guides (AN10). The
 * generator used xe-0/0/0, xe-0/0/1 and xe-0/0/3 as data ports on every SRX —
 * on the SRX4600 those are the DEDICATED chassis-cluster control
 * (xe-0/0/0-1) and fabric (xe-0/0/2-3) ports, and the SRX1500 has no
 * xe-0/0/0 at all (its 10G ports are xe-0/0/16-19).
 */
interface SrxProfile { data: (n: number) => string; maxData: number; fabric: string[]; control: string }
const SRX_PROFILES: Array<[RegExp, SrxProfile]> = [
  [/SRX\s?4600/i, {
    data: n => `xe-1/0/${n}`, maxData: 8, fabric: ['xe-0/0/2', 'xe-0/0/3'],
    control: 'dedicated HA control ports xe-0/0/0 and xe-0/0/1 — no control-link configuration is required',
  }],
  [/SRX\s?1500/i, {
    data: n => `xe-0/0/${16 + n}`, maxData: 4, fabric: ['ge-0/0/1'],
    control: 'dedicated HA control port — no control-link configuration is required',
  }],
]

function srxProfile(model: string): SrxProfile | undefined {
  for (const [re, p] of SRX_PROFILES) if (re.test(model)) return p
  return undefined
}

/** A node-0 interface name as node 1 sees it: FPC + the platform's renumbering constant. */
function srxNode1If(ifname: string, model: string): string {
  const fpc = srxNode1Fpc(model)
  const m = /^([a-z]+)-(\d+)\/(.+)$/.exec(ifname)
  if (!m) return ifname
  return /^\d+$/.test(fpc) ? `${m[1]}-${Number(m[2]) + Number(fpc)}/${m[3]}` : `${m[1]}-<CHANGE-ME-node1-fpc>/${m[3]}`
}

function juniperSrxConfig(dev: BOMDevice, _idx: number, useCase: UseCase | '' = '', allDevices: BOMDevice[] = []): string {
  const prof = srxProfile(dev.model)
  const dataIf = (n: number) => prof ? prof.data(n) : `xe-0/0/${n}`
  const where = clusterOf(dev, allDevices)
  const members = where?.cluster.members ?? [dev]
  const clustered = members.length === 2
  const handoffs = firewallHandoffs(dev, allDevices, useCase)
  // reth0 outside, one reth per handoff (firewallInsideIf), then the DMZ.
  const inside = handoffs.length
    ? handoffs.map((h, i) => ({ unit: firewallInsideIf(dev, i), desc: `INSIDE: ${h.peer.hostname}`, addr: `${h.fwIp}/${FW_HANDOFF_PREFIX}` }))
    : [{ unit: 'reth1.0', desc: 'INSIDE-LAN', addr: '<CHANGE-ME-trust-ip>/24' }]
  const e = firewallEdge(dev, allDevices)
  const hasLb = allDevices.some(d => d.subLayer === 'load-balancer')
  const reths = [
    { unit: 'reth0.0', desc: e.outside ? 'UNTRUST: perimeter firewall' : 'UNTRUST-INTERNET', addr: e.outside ? `${e.outside.ip}/${e.outside.prefix}` : '<CHANGE-ME-outside-ip>/<CHANGE-ME-outside-prefix>', zone: 'UNTRUST' },
    ...inside.map(x => ({ ...x, zone: 'TRUST' })),
    ...(e.hasDmz ? [{ unit: `reth${inside.length + 1}.0`, desc: 'DMZ-SERVERS', addr: e.dmz ? `${e.dmz.ip}/${e.dmz.prefix}` : '<CHANGE-ME-dmz-ip>/24', zone: 'DMZ' }] : []),
  ]
  const tooMany = prof && reths.length > prof.maxData
  const ifOf = (u: string) => u.replace(/\.0$/, '')
  // Without a cluster the "reths" are plain routed ports.
  const phys = reths.map((r, i) => ({ ...r, node0: dataIf(i), node1: srxNode1If(dataIf(i), dev.model), name: clustered ? r.unit : `${dataIf(i)}.0` }))
  const ifBlock = clustered
    ? phys.map(r => `set interfaces ${r.node0} gigether-options redundant-parent ${ifOf(r.unit)}
set interfaces ${r.node1} gigether-options redundant-parent ${ifOf(r.unit)}
set interfaces ${ifOf(r.unit)} redundant-ether-options redundancy-group 1
set interfaces ${ifOf(r.unit)} unit 0 description "${r.desc}"
set interfaces ${ifOf(r.unit)} unit 0 family inet address ${r.addr}`).join('\n')
    : phys.map(r => `set interfaces ${r.node0} unit 0 description "${r.desc}"
set interfaces ${r.node0} unit 0 family inet address ${r.addr}`).join('\n')
  const zoneLines = ['TRUST', 'UNTRUST', 'DMZ'].flatMap(z => phys.filter(r => r.zone === z).map(r => `set security zones security-zone ${z} interfaces ${r.name}`)).join('\n')
  const routes = handoffs.flatMap(h => firewallInsideNets(useCase, allDevices, h.peer).map(n => `set routing-options static route ${n.cidr} next-hop ${h.peerIp}`)).join('\n')
  const fab0 = prof?.fabric ?? ['xe-0/0/2']
  const clusterBlock = clustered ? `
# ── CHASSIS CLUSTER (AN10, per Juniper's chassis-cluster guide) ────────────
# Form the cluster first, in operational mode on each node:
#   ${members[0].hostname}: set chassis cluster cluster-id ${(where?.cluster.index ?? 0) + 1} node 0 reboot
#   ${members[1].hostname}: set chassis cluster cluster-id ${(where?.cluster.index ?? 0) + 1} node 1 reboot
# Control link: ${prof ? prof.control : '<CHANGE-ME-confirm-control-ports-for-this-model>'}.
# Both nodes share this one configuration; per-node settings live in groups.
set groups node0 system host-name ${members[0].hostname}
set groups node0 interfaces fxp0 unit 0 family inet address <CHANGE-ME-node0-fxp0-ip>/24
set groups node1 system host-name ${members[1].hostname}
set groups node1 interfaces fxp0 unit 0 family inet address <CHANGE-ME-node1-fxp0-ip>/24
set apply-groups "\${node}"
set chassis cluster reth-count ${reths.length}
set chassis cluster redundancy-group 0 node 0 priority 200
set chassis cluster redundancy-group 0 node 1 priority 100
set chassis cluster redundancy-group 1 node 0 priority 200
set chassis cluster redundancy-group 1 node 1 priority 100
set chassis cluster redundancy-group 1 preempt
${phys.filter(r => r.zone !== 'DMZ').flatMap(r => [
  `set chassis cluster redundancy-group 1 interface-monitor ${r.node0} weight 255`,
  `set chassis cluster redundancy-group 1 interface-monitor ${r.node1} weight 255`,
]).join('\n')}
${fab0.map(f => `set interfaces fab0 fabric-options member-interfaces ${f}`).join('\n')}
${fab0.map(f => `set interfaces fab1 fabric-options member-interfaces ${srxNode1If(f, dev.model)}`).join('\n')}` : `
set system host-name ${dev.hostname}
set interfaces fxp0 unit 0 family inet address <CHANGE-ME-mgmt-ip>/24`
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}${clustered ? ` (chassis cluster with ${members.find(m => m.id !== dev.id)?.hostname})` : ''}
# Role   : ${e.layer === 'internal' ? 'Internal Firewall' : 'Internet Perimeter Firewall'} (NGFW)
# OS     : Juniper Junos (SRX)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════
${clusterBlock}
set system domain-name <CHANGE-ME-domain.example.com>
set system login user admin class super-user authentication encrypted-password "<CHANGE-ME-admin-password>"
set system authentication-order [ tacplus password ]
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> secret "<CHANGE-ME-tacacs-key>"
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> single-connection
set system services ssh root-login deny
set system services ssh protocol-version v2
set system services web-management https system-generated-certificate
!
set system syslog host <CHANGE-ME-syslog-ip> any info
set system ntp server <CHANGE-ME-ntp-primary> prefer
!
# ── DATA-PLANE INTERFACES (${clustered ? 'redundant Ethernet — one member on each node' : 'standalone'}) ─────────────
${tooMany ? `# WARNING: ${reths.length} data interfaces needed but ${dev.model} has ${prof!.maxData} in this plan — add a port module.\n` : ''}${ifBlock}
!
# ── SECURITY ZONES ───────────────────────────────────────────────────────
set security zones security-zone TRUST host-inbound-traffic system-services [ ping ssh ntp ]
set security zones security-zone UNTRUST host-inbound-traffic system-services [ ping ike ]
${e.hasDmz ? 'set security zones security-zone DMZ host-inbound-traffic system-services [ ping ]\n' : ''}${zoneLines}
!
# ── ROUTING ──────────────────────────────────────────────────────────────
set routing-options static route 0.0.0.0/0 next-hop ${e.gateway ?? '<CHANGE-ME-untrust-gw>'}
${routes}
!
# ── SECURITY POLICIES ───────────────────────────────────────────────────
set security policies from-zone TRUST to-zone UNTRUST policy ALLOW-OUTBOUND match source-address any destination-address any application any
set security policies from-zone TRUST to-zone UNTRUST policy ALLOW-OUTBOUND then permit
${hasLb ? `set security address-book global address DMZ-NET ${PERIMETER_VLANS.dmz.subnet}
set security policies from-zone ${e.hasDmz ? 'DMZ' : 'UNTRUST'} to-zone TRUST policy DMZ-TO-SERVERS match source-address DMZ-NET destination-address any application junos-https
set security policies from-zone ${e.hasDmz ? 'DMZ' : 'UNTRUST'} to-zone TRUST policy DMZ-TO-SERVERS then permit
` : ''}set security policies from-zone UNTRUST to-zone TRUST policy DENY-INBOUND match source-address any destination-address any application any
set security policies from-zone UNTRUST to-zone TRUST policy DENY-INBOUND then deny
${e.hasDmz ? `set security policies from-zone TRUST to-zone DMZ policy ALLOW-DMZ match source-address any destination-address any application [ junos-http junos-https ]
set security policies from-zone TRUST to-zone DMZ policy ALLOW-DMZ then permit
` : ''}${e.dmz ? `set security address-book global address PUBLISHED-WEB ${hasLb ? `${LB_ADDR.vip}/32` : '<CHANGE-ME-dmz-server-ip>/32'}
set security policies from-zone UNTRUST to-zone DMZ policy PUBLISH-WEB match source-address any destination-address PUBLISHED-WEB application [ junos-http junos-https ]
set security policies from-zone UNTRUST to-zone DMZ policy PUBLISH-WEB then permit
` : ''}!
# ── IPS ──────────────────────────────────────────────────────────────────
set security idp idp-policy RECOMMENDED rulebase-ips rule 1 match from-zone any to-zone any source-address any destination-address any application default
set security idp idp-policy RECOMMENDED rulebase-ips rule 1 then action recommended
set security idp active-policy RECOMMENDED
!
# ── NAT ──────────────────────────────────────────────────────────────────
${e.nat ? `set security nat source rule-set TRUST-TO-UNTRUST from zone TRUST
set security nat source rule-set TRUST-TO-UNTRUST to zone UNTRUST
set security nat source rule-set TRUST-TO-UNTRUST rule SNAT match source-address 0.0.0.0/0
set security nat source rule-set TRUST-TO-UNTRUST rule SNAT then source-nat interface
${e.dmz ? `set security nat destination pool PUBLISHED-WEB address ${hasLb ? `${LB_ADDR.vip}/32` : '<CHANGE-ME-dmz-server-ip>/32'}
set security nat proxy-arp interface reth0.0 address <CHANGE-ME-public-ip>/32
set security nat destination rule-set FROM-INTERNET from zone UNTRUST
set security nat destination rule-set FROM-INTERNET rule WEB match destination-address <CHANGE-ME-public-ip>/32
set security nat destination rule-set FROM-INTERNET rule WEB then destination-nat pool PUBLISHED-WEB
` : ''}` : '# None: the perimeter firewall translates, so this layer sees real addresses.\n'}`.replace(/^!$/gm, '#')
}

// ── Juniper MX WAN Edge Config ───────────────────────────────────────────────

function juniperWanConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  const lo0ip = wanLoopbackIp(dev, allDevices, idx)
  // 65100 is DCI_RT_ASN, and the global index made it depend on how many
  // fabric devices preceded the router; tier-scoped from 65200 instead.
  const asn = 65200 + roleIndex(dev, allDevices, idx)

  const site = siteLan(dev, allDevices)
  const lan = site ? `# ── SITE LAN ────────────────────────────────────────────────────────────
# SFP+ port at 1G with a copper SFP. The site's two routers share ${site.lan.vip}.
set interfaces ${site.lan.routerIf} description "SITE-LAN to ${site.sw.hostname}"
set interfaces ${site.lan.routerIf} gigether-options speed 1g
set interfaces ${site.lan.routerIf} unit 0 family inet address ${site.lan.ip}/24 vrrp-group 10 virtual-address ${site.lan.vip}
set interfaces ${site.lan.routerIf} unit 0 family inet address ${site.lan.ip}/24 vrrp-group 10 priority ${site.member === 0 ? 110 : 100}
set interfaces ${site.lan.routerIf} unit 0 family inet address ${site.lan.ip}/24 vrrp-group 10 accept-data
set protocols ospf area 0.0.0.0 interface ${site.lan.routerIf}.0 passive
# Without an export policy the provider never learns the site's prefix.
set policy-options policy-statement ADVERTISE-SITE term LAN from route-filter ${site.lan.net}/24 exact
set policy-options policy-statement ADVERTISE-SITE term LAN then accept
set policy-options policy-statement ADVERTISE-SITE term REST then reject
#
` : ''
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : WAN Edge Router
# OS     : Juniper Junos (MX)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

set system host-name ${dev.hostname}
set system domain-name <CHANGE-ME-domain.example.com>
set system login user admin class super-user authentication encrypted-password "<CHANGE-ME-admin-password>"
set system authentication-order [ tacplus password ]
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> secret "<CHANGE-ME-tacacs-key>"
set system tacplus-server <CHANGE-ME-tacacs-primary-ip> single-connection
set system services ssh root-login deny
set system services ssh protocol-version v2
set system services netconf ssh
!
set system syslog host <CHANGE-ME-syslog-ip> any info
set system ntp server <CHANGE-ME-ntp-primary> prefer
set system ntp server <CHANGE-ME-ntp-secondary>
!
# ── MANAGEMENT ──────────────────────────────────────────────────────────
set interfaces fxp0 unit 0 description "OOB-MANAGEMENT"
set interfaces fxp0 unit 0 family inet address <CHANGE-ME-mgmt-ip>/24
# Z5b/J3-4: the OOB default used to sit in inet.0 — a DATA-PLANE default route
# pointed out the management port, so any unresolved production traffic was
# sent to the OOB network. The management-instance knob puts fxp0 and its
# default route in the dedicated mgmt_junos routing instance instead.
set system management-instance
set routing-instances mgmt_junos routing-options static route 0.0.0.0/0 next-hop <CHANGE-ME-oob-gateway>
!
# ── LOOPBACK ────────────────────────────────────────────────────────────
set interfaces lo0 unit 0 family inet address ${lo0ip}/32
!
# ── WAN INTERFACES ──────────────────────────────────────────────────────
set interfaces et-0/0/0 description "WAN-UPLINK-PRIMARY"
set interfaces et-0/0/0 unit 0 family inet address <CHANGE-ME-wan-primary-ip>/30
set interfaces et-0/0/0 unit 0 family mpls
set interfaces et-0/0/1 description "WAN-UPLINK-SECONDARY"
set interfaces et-0/0/1 unit 0 family inet address <CHANGE-ME-wan-secondary-ip>/30
set interfaces et-0/0/1 unit 0 family mpls
!
${lan}# ── OSPF UNDERLAY ────────────────────────────────────────────────────────
set protocols ospf area 0.0.0.0 interface lo0.0 passive
set protocols ospf area 0.0.0.0 interface et-0/0/0.0 interface-type p2p
set protocols ospf area 0.0.0.0 interface et-0/0/1.0 interface-type p2p
!
# ── BGP ──────────────────────────────────────────────────────────────────
set protocols bgp group WAN-PEERS type external
set protocols bgp group WAN-PEERS local-as ${asn}
set protocols bgp group WAN-PEERS neighbor <CHANGE-ME-peer-ip-1> peer-as <CHANGE-ME-peer-asn>
set protocols bgp group WAN-PEERS neighbor <CHANGE-ME-peer-ip-2> peer-as <CHANGE-ME-peer-asn>
set protocols bgp group WAN-PEERS family inet unicast
set protocols bgp group WAN-PEERS multipath
${site ? 'set protocols bgp group WAN-PEERS export ADVERTISE-SITE\n' : ''}set protocols bgp group WAN-PEERS bfd-liveness-detection minimum-interval 300
!
# ── MPLS / LDP ───────────────────────────────────────────────────────────
set protocols mpls interface et-0/0/0.0
set protocols mpls interface et-0/0/1.0
set protocols ldp interface et-0/0/0.0
set protocols ldp interface et-0/0/1.0
!
# ── LLDP ─────────────────────────────────────────────────────────────────
set protocols lldp interface all
`
}

// ── Arista Campus Config (distribution / access) ─────────────────────────────

function aristaCampusConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = [], appTypes: AppType[] = []): string {
  const mgmtIp = campusMgmtIp(dev, allDevices, idx)
  idx = roleIndex(dev, allDevices, idx)
  const isDist = dev.subLayer === 'distribution'
  const role = isDist ? 'Campus Distribution' : 'Campus Access'
  const { data, voice } = CAMPUS_VLANS
  const { mgmt } = campusBlockOf(dev, allDevices)
  const hasVoice = appTypes.includes('voice')
  // AN7: was 10.254.x (the VTEP / vPC VIP block), on access switches too.
  const lo0ip = roleIp('10.255.3.1', RoleSlot.CampusLoopback, idx)
  const hasAp = campusAps(allDevices).length > 0
  const aps = accessApPorts(dev, allDevices)
  const allowed = [data.id, ...(hasVoice ? [voice.id] : []), ...(hasAp ? [WLAN_VLANS.ap.id] : []), mgmt.id].join(',')
  // AN8: firewall handoff on the top of the host block (Cisco parity). The
  // downlink range also used to be a fixed Ethernet1-46 on a 24-port box.
  const fwLinks = isDist ? fwHandoffPlan(dev, allDevices, 'distribution') : []
  const downlinkMax = Math.max(1, (dev.ports || 48) - fwLinks.length)
  const coreLinks = isDist ? campusCoreLinks(dev, allDevices) : []

  const vlanBlock = `vlan ${data.id}
   name ${data.name}
${hasVoice ? `vlan ${voice.id}
   name ${voice.name}
` : ''}${hasAp ? `vlan ${WLAN_VLANS.ap.id}
   name ${WLAN_VLANS.ap.name}
` : ''}vlan ${mgmt.id}
   name ${mgmt.name}`

  // AN7: each switch used to address its SVIs out of its OWN /24
  // (10.100.<idx>.1) behind a virtual-router address of 10.100.0.1, so the
  // pair shared no subnet and the VIP was off-link on the second switch.
  const svi = (v: { id: number, name: string }) => `interface Vlan${v.id}
   description ${v.name}
   ip address <CHANGE-ME-vlan${v.id}-ip>/<CHANGE-ME-vlan${v.id}-prefixlen>
   ip virtual-router address <CHANGE-ME-vlan${v.id}-vip>
   ip helper-address <CHANGE-ME-dhcp-server-ip>
!`
  const userVlans = [...(hasVoice ? [voice.id] : []), ...(hasAp ? [WLAN_VLANS.ap.id] : [])]
  const routingBlock = isDist
    ? `!
${svi(data)}
${hasVoice ? `${svi(voice)}
` : ''}${hasAp ? `${svi(WLAN_VLANS.ap)}
` : ''}interface Vlan${mgmt.id}
   description ${mgmt.name}
   ip address ${mgmtIp}/24
   ip virtual-router address ${mgmt.vip}
!
ip virtual-router mac-address 00:1c:73:00:00:01
!
ip routing
!
interface ${aristaIf(dev, 1)}-${downlinkMax}
   description DOWNLINK-TO-ACCESS
   switchport mode trunk
   switchport trunk native vlan ${mgmt.id}
   switchport trunk allowed vlan ${allowed}
!
${coreLinks.map((l, i) => `interface ${l.name}
   description UPLINK-TO-CORE-${i + 1}: ${l.peer.hostname} ${l.peerName}
   no switchport
   ip address ${l.localIp}/31
   ip ospf network point-to-point
   ip ospf authentication message-digest
   ip ospf message-digest-key 1 md5 <CHANGE-ME-ospf-md5-key>
!
`).join('')}${fwHandoffSegments(fwLinks).map(g => `! FIREWALL HANDOFF (AN10): one transit VLAN per HA cluster — both units in it.
vlan ${g.vlan}
   name FW-TRANSIT-${g.cluster + 1}
interface Vlan${g.vlan}
   description FW-TRANSIT to ${g.fws.map(f => f.hostname).join(' / ')}
   ip address ${g.ip}/${FW_HANDOFF_PREFIX}
!`).join('\n')}
${fwLinks.map(x => `interface ${x.name}
   description FW-HANDOFF: ${x.fw.hostname}
   switchport mode access
   switchport access vlan ${x.vlan}
   spanning-tree portfast
!`).join('\n')}${fwLinks.length ? `
${fwHandoffSegments(fwLinks).map(g => `ip route 0.0.0.0/0 ${g.fwIp}`).join('\n')}
!
` : ''}router ospf 1
   router-id ${lo0ip}
   passive-interface Vlan${data.id}${userVlans.map(v => `
   passive-interface Vlan${v}`).join('')}${fwHandoffSegments(fwLinks).map(g => `
   passive-interface Vlan${g.vlan}
   network ${g.net}/${FW_HANDOFF_PREFIX} area 0.0.0.0`).join('')}${fwLinks.length ? `
   default-information originate` : ''}
   network ${lo0ip}/32 area 0.0.0.0${coreLinks.map(l => `
   network ${l.net}/31 area 0.0.0.0`).join('')}
   network ${mgmt.subnet} area 0.0.0.0
   network <CHANGE-ME-vlan${data.id}-network>/<CHANGE-ME-vlan${data.id}-prefixlen> area 0.0.0.0${userVlans.map(v => `
   network <CHANGE-ME-vlan${v}-network>/<CHANGE-ME-vlan${v}-prefixlen> area 0.0.0.0`).join('')}
   max-lsa 12000`
    : `!
interface Vlan${mgmt.id}
   description ${mgmt.name}
   ip address ${mgmtIp}/24
!
ip route 0.0.0.0/0 ${mgmt.vip}
!
interface ${aristaIf(dev, 1)}-${accessUserMax(dev, allDevices)}
   switchport access vlan ${data.id}
${hasVoice ? `   switchport phone vlan ${voice.id}
` : ''}   spanning-tree portfast
   spanning-tree bpduguard enable
!
${aps.map(x => `interface ${x.name}
   description AP: ${x.ap.hostname}
   switchport mode trunk
   switchport trunk native vlan ${WLAN_VLANS.ap.id}
   switchport trunk allowed vlan ${data.id},${WLAN_VLANS.ap.id}
   spanning-tree portfast
   spanning-tree bpduguard enable
!
`).join('')}interface ${campusAccessUplinks(dev)[0]}
   description "UPLINK-1 to ${campusUplinkPeers(dev, allDevices)[0]}"
   switchport mode trunk
   switchport trunk native vlan ${mgmt.id}
   switchport trunk allowed vlan ${allowed}
!
interface ${campusAccessUplinks(dev)[1]}
   description "UPLINK-2 to ${campusUplinkPeers(dev, allDevices)[1] ?? 'distribution'}"
   switchport mode trunk
   switchport trunk native vlan ${mgmt.id}
   switchport trunk allowed vlan ${allowed}`

  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : ${role}
! OS     : Arista EOS
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

hostname ${dev.hostname}
!
${eosMgmtBlock()}
!
${vlanBlock}
!
${isDist ? `interface Loopback0
   description ROUTER-ID
   ip address ${lo0ip}/32
!
` : ''}spanning-tree mode rapid-pvst
spanning-tree priority ${isDist ? '4096' : '32768'}
!
${routingBlock}
!
lldp run
`
}

// ── Generic fallback ─────────────────────────────────────────────────────────

function genericConfig(dev: BOMDevice): string {
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : ${dev.subLayer}
! Model  : ${dev.model} (${dev.vendor})
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

${mgmtBlock(dev.hostname, 'Loopback0')}
!
! Management and router-id source (AM3): every mgmt service sources from here.
interface Loopback0
 description ROUTER-ID / MGMT-SOURCE
 ip address <CHANGE-ME-loopback-ip> 255.255.255.255
!
! ── TODO: Add ${dev.vendor} ${dev.subLayer}-specific configuration ────────────
! This template provides management plane hardening.
! Add data-plane config (routing, switching, VLANs) for your deployment.
`
}

// ── Cisco Catalyst SD-WAN cEdge / vEdge Config (G-A12) ───────────────────────

export function isSdWanEdge(dev: BOMDevice): boolean {
  return dev.subLayer === 'wan-edge' && (dev.features || []).includes('SD-WAN')
    && !(dev.features || []).includes('IOS-XR')
}
/**
 * Viptela OS (vEdge hardware) and IOS-XE SD-WAN (cEdge) are different
 * operating systems with different CLIs. `sdwanEdgeConfig` emitted Viptela's
 * — top-level `vpn 0`, `system-ip`, a bare `omp` container — under a header
 * that claimed IOS-XE. Two of the three SD-WAN SKUs in the catalogue are
 * cEdges (the ASR 1002-HX, which is the DEFAULT WAN edge, and the Catalyst
 * 8300, which is the AA2 cloud on-ramp), and on those boxes none of that
 * syntax exists. Cisco has end-of-sale'd the vEdge line in favour of cEdge,
 * so IOS-XE is the default and Viptela OS is opt-in by model.
 */
export function isViptelaOs(dev: BOMDevice): boolean {
  return /vedge/i.test(dev.model || '')
}

export interface SdWanCtx {
  dev: BOMDevice
  siteId: number
  sysIp: string
  wanIp: string
  wanGw: string
  lanIp: string
  guestIp: string
  /** Set when the site has access switches behind the router pair (AQ17). */
  site?: SiteLan
  /** The router joins a data centre to the other sites and has no branch LAN (AQ18). */
  dci?: boolean
}

/** Site identity + addressing of an SD-WAN edge, shared by the config and the LLD (AO4). */
export function sdwanAddressing(dev: BOMDevice, allDevices: BOMDevice[], idx = 0): SdWanCtx {
  // Identity is tier-scoped and SITE-scoped (Z5). The site-id used to come
  // from the GLOBAL device index, so a 2-site multicloud design whose BOM
  // also holds four cloud appliances produced site-ids 104-107: four SD-WAN
  // sites for two real ones, and the pair at each site did not agree. Both
  // routers at a site now share the site-id — which is how SD-WAN models a
  // dual-router site — and differ by system-ip.
  const tierIdx = roleIndex(dev, allDevices, idx)
  // A data-centre site is known from the BOM; roleIndex already restarts there.
  const siteOrd = dev.site ?? Math.floor(tierIdx / 2)
  const member = tierIdx % 2
  // Addresses go through ipAdd so a large site count walks into the next
  // octet instead of emitting 10.10.300.1 (the Z7 overflow class).
  return {
    dev,
    siteId: 101 + siteOrd,
    sysIp: ipAdd('10.10.101.0', siteOrd * 256 + member + 1),
    wanIp: ipAdd('203.0.113.0', (siteOrd * 2 + member) * 4 + 1),
    wanGw: ipAdd('203.0.113.0', (siteOrd * 2 + member) * 4 + 2),
    // A /24 per site from 10.101.0.0, guest from 10.104.0.0. The old stride
    // was a whole /16 PER SITE, so an 8-site design reached 10.108.x and ran
    // through the reserved overflow supernet (AF3); guest then started at
    // 10.101.128.0, which site 129's LAN also used (AQ17).
    lanIp: ipAdd('10.101.0.0', siteOrd * 256 + member + 1),
    guestIp: ipAdd('10.104.0.0', siteOrd * 256 + member + 1),
  }
}

function sdwanEdgeConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  const ctx = { ...sdwanAddressing(dev, allDevices, idx), site: siteLan(dev, allDevices), dci: isDciRouter(dev, allDevices) }
  return isViptelaOs(dev) ? sdwanVedgeConfig(ctx) : sdwanCedgeConfig(ctx)
}

/**
 * Shared gateway of a dual-router site. The pair used to hold two addresses
 * and no gateway, so a host could only ever point at one router. Losing the
 * overlay moves the gateway to the other router.
 */
function cedgeVrrp(s: SiteLan | undefined, seg: 'lan' | 'guest'): string {
  const vip = s?.[seg]?.vip
  if (!s || !vip) return ''
  return `
 vrrp ${seg === 'lan' ? 10 : 20} address-family ipv4
  vrrpv2
  address ${vip} primary
  priority ${s.member === 0 ? 110 : 100}
  track omp shutdown
  exit-vrrp`
}
function vedgeVrrp(s: SiteLan | undefined, seg: 'lan' | 'guest'): string {
  const vip = s?.[seg]?.vip
  if (!s || !vip) return ''
  return `
    vrrp ${seg === 'lan' ? 10 : 20}
      priority ${s.member === 0 ? 110 : 100}
      track-omp
      ipv4 ${vip}
    !`
}

/** Cisco IOS-XE SD-WAN (cEdge) — ASR 1000, Catalyst 8000, ISR 1000/4000. */
function sdwanCedgeConfig(c: SdWanCtx): string {
  const { dev, siteId, sysIp, wanIp, wanGw, lanIp, guestIp } = c
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : SD-WAN Edge (cEdge)
! OS     : Cisco IOS-XE SD-WAN
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════
! IOS-XE SD-WAN, not Viptela OS: interfaces, VRFs, ZBF and QoS are standard
! IOS-XE; only the controller bring-up and the overlay live under 'sdwan'.

! ── SYSTEM / CONTROLLER BRING-UP ────────────────────────────────────────────
hostname ${dev.hostname}
system
 system-ip            ${sysIp}
 site-id              ${siteId}
 organization-name    <CHANGE-ME-org-name>
 vbond <CHANGE-ME-vbond-ip> port 12346
!
clock timezone <CHANGE-ME-timezone> 0 0
service timestamps debug datetime msec localtime show-timezone
service timestamps log   datetime msec localtime show-timezone
service password-encryption
no ip domain lookup
ip domain name <CHANGE-ME-domain>
!
! ── VRFs (IOS-XE names them; VPN numbers are the Viptela OS spelling) ───────
vrf definition Mgmt-intf
 description OUT-OF-BAND-MANAGEMENT
 address-family ipv4
 exit-address-family
!
vrf definition 1
 description ${c.dci ? 'DATA-CENTRE-INTERCONNECT' : 'CORPORATE-LAN'}
 rd 1:${siteId}
 address-family ipv4
  route-target export 1:1
  route-target import 1:1
 exit-address-family
${c.dci ? '' : `!
vrf definition 2
 description GUEST-IOT
 rd 2:${siteId}
 address-family ipv4
 exit-address-family
`}!
! ── TRANSPORT (global table = VPN 0) ────────────────────────────────────────
interface GigabitEthernet0/0/0
 description INET-TRANSPORT
 ip address ${wanIp} 255.255.255.252
 no shutdown
!
interface GigabitEthernet0/0/1
 description MPLS-TRANSPORT
 ip address <CHANGE-ME-mpls-ip> 255.255.255.252
 no shutdown
!
interface Tunnel1
 description SDWAN-INET
 ip unnumbered GigabitEthernet0/0/0
 tunnel source GigabitEthernet0/0/0
 tunnel mode sdwan
 no shutdown
!
interface Tunnel2
 description SDWAN-MPLS
 ip unnumbered GigabitEthernet0/0/1
 tunnel source GigabitEthernet0/0/1
 tunnel mode sdwan
 no shutdown
!
ip route 0.0.0.0 0.0.0.0 ${wanGw}
!
! ── MANAGEMENT (VPN 512) ────────────────────────────────────────────────────
interface GigabitEthernet0
 description MGMT-OUT-OF-BAND
 vrf forwarding Mgmt-intf
 ip address <CHANGE-ME-mgmt-ip> 255.255.255.0
 no shutdown
!
ip route vrf Mgmt-intf 0.0.0.0 0.0.0.0 <CHANGE-ME-mgmt-gw>
!
${c.dci ? '' : `! ── SERVICE-SIDE ────────────────────────────────────────────────────────────
interface GigabitEthernet0/0/2
 description LAN-INTERFACE
 vrf forwarding 1
 ip address ${lanIp} 255.255.255.0${cedgeVrrp(c.site, 'lan')}
 no shutdown
!
interface GigabitEthernet0/0/3
 description GUEST-SEGMENT
 vrf forwarding 2
 ip address ${guestIp} 255.255.255.0${cedgeVrrp(c.site, 'guest')}
 no shutdown
!
`}! ── SD-WAN OVERLAY ──────────────────────────────────────────────────────────
sdwan
 interface GigabitEthernet0/0/0
  tunnel-interface
   encapsulation ipsec weight 1
   color biz-internet
   allow-service all
   no allow-service netconf
  exit
 exit
 interface GigabitEthernet0/0/1
  tunnel-interface
   encapsulation ipsec weight 1
   color mpls restrict
   allow-service all
  exit
 exit
 omp
  no shutdown
  graceful-restart
  address-family ipv4
   advertise connected
   advertise static
  exit
 exit
 appqoe
  no dreopt enable
 exit
!
! ── AAA ─────────────────────────────────────────────────────────────────────
aaa new-model
tacacs server TACACS-PRIMARY
 address ipv4 <CHANGE-ME-tacacs-primary-ip>
 key <CHANGE-ME-tacacs-key>
!
aaa group server tacacs+ TACACS-GROUP
 server name TACACS-PRIMARY
 ip vrf forwarding Mgmt-intf
 ip tacacs source-interface GigabitEthernet0
!
aaa authentication login default group TACACS-GROUP local
aaa authorization exec default group TACACS-GROUP local
aaa accounting exec default start-stop group TACACS-GROUP
username admin privilege 15 secret <CHANGE-ME-admin-password>
!
ip ssh version 2
line vty 0 4
 transport input ssh
 exec-timeout 10 0
!
${c.dci ? `! No zone firewall here: VXLAN flows take different source ports each way, so
! a stateful inspection would drop the replies. The site firewalls inspect.
!
` : `! ── ZONE-BASED FIREWALL (IOS-XE ZBF — not the Viptela policy container) ─────
class-map type inspect match-any CM-LAN-TO-WAN
 match protocol tcp
 match protocol udp
 match protocol icmp
!
policy-map type inspect PM-LAN-TO-WAN
 class type inspect CM-LAN-TO-WAN
  inspect
 class class-default
  drop log
!
zone security LAN
zone security WAN
zone security GUEST
!
zone-pair security ZP-LAN-WAN source LAN destination WAN
 service-policy type inspect PM-LAN-TO-WAN
!
zone-pair security ZP-GUEST-WAN source GUEST destination WAN
 service-policy type inspect PM-LAN-TO-WAN
!
! WAN is the overlay tunnels only, so this admits the other sites, not the
! internet. Without it a server here could not be reached from another site.
zone-pair security ZP-WAN-LAN source WAN destination LAN
 service-policy type inspect PM-LAN-TO-WAN
!
interface GigabitEthernet0/0/2
 zone-member security LAN
!
interface GigabitEthernet0/0/3
 zone-member security GUEST
!
interface Tunnel1
 zone-member security WAN
!
interface Tunnel2
 zone-member security WAN
!
`}! ── APPLICATION-AWARE ROUTING + SLA ─────────────────────────────────────────
policy
 sla-class VOICE-SLA
  latency 150
  loss    1
  jitter  30
 !
 sla-class DATA-SLA
  latency 250
  loss    5
  jitter  100
 !
 app-route-policy BUSINESS-CRITICAL
  vpn-list VPN-1-LIST
  sequence 10
   match
    app-list VOICE-VIDEO
   !
   action
    sla-class VOICE-SLA preferred-color mpls
   !
  !
  sequence 20
   match
    app-list SAAS-APPS
   !
   action
    sla-class DATA-SLA preferred-color biz-internet
   !
  !
 !
 lists
  vpn-list VPN-1-LIST
   vpn 1
  !
 !
!
! ── QoS (standard IOS-XE MQC) ───────────────────────────────────────────────
class-map match-any CM-VOICE
 match dscp ef
class-map match-any CM-VIDEO
 match dscp af41
class-map match-any CM-CRITICAL
 match dscp af31
!
policy-map PM-WAN-EDGE
 class CM-VOICE
  priority level 1
  police rate percent 20
 class CM-VIDEO
  bandwidth remaining percent 25
 class CM-CRITICAL
  bandwidth remaining percent 25
 class class-default
  bandwidth remaining percent 30
  random-detect
!
interface GigabitEthernet0/0/0
 service-policy output PM-WAN-EDGE
!
! ── MANAGEMENT SERVICES ─────────────────────────────────────────────────────
ntp server vrf Mgmt-intf <CHANGE-ME-ntp-primary> prefer
ntp server vrf Mgmt-intf <CHANGE-ME-ntp-secondary>
!
logging host <CHANGE-ME-syslog-ip> vrf Mgmt-intf
logging trap informational
logging source-interface GigabitEthernet0
!
snmp-server group NETDESIGN-RO v3 priv read NETDESIGN-VIEW
snmp-server view NETDESIGN-VIEW 1.3.6.1 included
snmp-server user netmon NETDESIGN-RO v3 auth sha <CHANGE-ME-snmp-auth-pass> priv aes 128 <CHANGE-ME-snmp-priv-pass>
snmp-server host <CHANGE-ME-nms-ip> vrf Mgmt-intf version 3 priv netmon
snmp-server location <CHANGE-ME-site-location>
snmp-server contact <CHANGE-ME-noc-email>
!
`
}

/** Viptela OS — vEdge hardware and the vEdge Cloud virtual appliance. */
function sdwanVedgeConfig(c: SdWanCtx): string {
  const { dev, siteId, sysIp, wanIp, wanGw, lanIp, guestIp } = c
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : SD-WAN Edge (vEdge)
! OS     : Viptela OS
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

! ── SYSTEM SETTINGS ──────────────────────────────────────────────────────────
system
  system-ip             ${sysIp}
  site-id               ${siteId}
  organization-name     <CHANGE-ME-org-name>
  sp-organization-name  <CHANGE-ME-sp-org-name>
  vbond <CHANGE-ME-vbond-ip>
  clock timezone <CHANGE-ME-timezone>
  host-name ${dev.hostname}
  ! NTP and syslog belong under 'system' on Viptela OS. They used to ALSO be
  ! emitted as top-level blocks at the end of the file, with different
  ! placeholders — two conflicting time sources in one config.
  ntp
    server <CHANGE-ME-ntp-primary>
      version 4
      prefer
    !
    server <CHANGE-ME-ntp-secondary>
      version 4
    !
  !
  logging
    disk
      enable
    !
    server <CHANGE-ME-syslog-ip>
      vpn 512
      priority information
    !
  !
  aaa
    auth-order tacacs local
    usergroup basic
      task system read write
      task interface read write
    !
    user admin
      password <CHANGE-ME-admin-password>
    !
  !
  tacacs
    server <CHANGE-ME-tacacs-primary-ip>
      vpn        512
      secret-key <CHANGE-ME-tacacs-key>
      priority   0
    !
  !
!
snmp
  contact <CHANGE-ME-noc-email>
  location <CHANGE-ME-site-location>
  view NETDESIGN-VIEW oid 1.3.6.1
  !
  group NETDESIGN-RO auth-priv view NETDESIGN-VIEW
  !
  user netmon
    auth sha auth-password <CHANGE-ME-snmp-auth-pass>
    priv aes-cfb-128 priv-password <CHANGE-ME-snmp-priv-pass>
    group NETDESIGN-RO
  !
  trap target vpn 512 <CHANGE-ME-nms-ip> 162
    group-name NETDESIGN-RO
    community-name netmon
  !
!
! ── VPN 0 — TRANSPORT (WAN underlay) ────────────────────────────────────────
vpn 0
  interface ge0/0
    description INET-TRANSPORT
    ip address ${wanIp}/30
    tunnel-interface
      encapsulation ipsec weight 1
      color biz-internet
      allow-service all
      no allow-service netconf
    !
    no shutdown
  !
  interface ge0/1
    description MPLS-TRANSPORT
    ip address <CHANGE-ME-mpls-ip>/30
    tunnel-interface
      encapsulation ipsec weight 1
      color mpls
      restrict
      allow-service all
    !
    no shutdown
  !
  ip route 0.0.0.0/0 ${wanGw}
!
! ── VPN 512 — MANAGEMENT ────────────────────────────────────────────────────
vpn 512
  interface mgmt0
    description MGMT-OUT-OF-BAND
    ip address <CHANGE-ME-mgmt-ip>/24
    no shutdown
  !
  ip route 0.0.0.0/0 <CHANGE-ME-mgmt-gw>
!
! ── VPN 1 — SERVICE (LAN-side) ──────────────────────────────────────────────
vpn 1
  name CORPORATE-LAN
  interface ge0/2
    description LAN-INTERFACE
    ip address ${lanIp}/24${vedgeVrrp(c.site, 'lan')}
    no shutdown
  !
  ip route 0.0.0.0/0 vpn 0
  dns <CHANGE-ME-dns-primary> primary
  dns <CHANGE-ME-dns-secondary> secondary
!
! ── VPN 2 — GUEST / IOT ─────────────────────────────────────────────────────
vpn 2
  name GUEST-IOT
  interface ge0/3
    description GUEST-SEGMENT
    ip address ${guestIp}/24${vedgeVrrp(c.site, 'guest')}
    no shutdown
  !
  ip route 0.0.0.0/0 vpn 0
!
! ── OMP (Overlay Management Protocol) ───────────────────────────────────────
omp
  no shutdown
  graceful-restart
  advertise connected
  advertise static
  ! No 'advertise ospf external': nothing here runs OSPF, and advertising a
  ! protocol the device does not run is a dangling reference.
!
! ── POLICY ──────────────────────────────────────────────────────────────────
! One container. The zone firewall, the app-route policy, the SLA classes and
! the QoS map used to each re-open a top-level 'policy' block, and the zone
! definitions were written in IOS-XE syntax (zone security / zone-pair),
! which Viptela OS does not accept.
policy
  lists
    vpn-list VPN-1-LIST
      vpn 1
    !
    zone LAN-ZONE
      vpn 1
    !
    zone WAN-ZONE
      vpn 0
    !
  !
  zone-based-policy EDGE-FW
    sequence 10
      match
        source-data-prefix-list INTERNAL-NETS
      !
      action inspect
    !
    sequence 20
      match
        protocol 17
        destination-port 53
      !
      action inspect
    !
    default-action drop
  !
  zone-pair ZP-LAN-WAN
    source-zone LAN-ZONE
    destination-zone WAN-ZONE
    zone-policy EDGE-FW
  !
  sla-class VOICE-SLA
    latency 150
    loss 1
    jitter 30
  !
  sla-class DATA-SLA
    latency 250
    loss 5
    jitter 100
  !
  app-route-policy BUSINESS-CRITICAL
    vpn-list VPN-1-LIST
    sequence 10
      match
        app-list VOICE-VIDEO
      !
      action
        sla-class VOICE-SLA preferred-color mpls
      !
    !
    sequence 20
      match
        app-list SAAS-APPS
      !
      action
        sla-class DATA-SLA preferred-color biz-internet
      !
    !
    sequence 30
      action
        sla-class BEST-EFFORT
      !
    !
  !
  qos-map QOS-POLICY
    queue 0
      class VOICE
      bandwidth-percent 20
      scheduling llq
    !
    queue 1
      class INTERACTIVE-VIDEO
      bandwidth-percent 25
      scheduling wrr
    !
    queue 2
      class CRITICAL-DATA
      bandwidth-percent 25
      scheduling wrr
    !
    queue 3
      class BEST-EFFORT
      bandwidth-percent 30
      scheduling wrr
    !
  !
!
`
}

function sdwanControllerConfig(dev: BOMDevice, idx: number): string {
  const model = dev.model || ''
  const isVsmart = model.toLowerCase().includes('vsmart')
  const isVbond = model.toLowerCase().includes('vbond')

  const sysIp = isVsmart
    ? `10.255.0.${idx + 1}`
    : isVbond
      ? `10.255.0.${idx + 10}`
      : `10.255.0.${idx + 20}`

  const role = isVsmart ? 'vSmart Controller' : isVbond ? 'vBond Orchestrator' : 'vManage NMS'

  let body = `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : SD-WAN ${role}
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

! ── SYSTEM ───────────────────────────────────────────────────────────────────
system
  host-name             ${dev.hostname}
  system-ip             ${sysIp}
  site-id               1000
  organization-name     <CHANGE-ME-org-name>
  sp-organization-name  <CHANGE-ME-sp-org-name>
  vbond <CHANGE-ME-vbond-ip>${isVbond ? ' local' : ''}
  clock timezone <CHANGE-ME-timezone>
  logging
    disk
      enable
  !
!
`

  if (isVbond) {
    body += `! ── VPN 0 — TRANSPORT ────────────────────────────────────────────────────────
vpn 0
  interface ge0/0
    description WAN-FACING-ORCHESTRATION
    ip address <CHANGE-ME-vbond-wan-ip>/24
    tunnel-interface
      encapsulation ipsec
      allow-service all
    !
    no shutdown
  !
  ip route 0.0.0.0/0 <CHANGE-ME-vbond-gw>
!
`
  } else if (isVsmart) {
    body += `! ── VPN 0 — TRANSPORT ────────────────────────────────────────────────────────
vpn 0
  interface eth0
    description CONTROL-PLANE
    ip address <CHANGE-ME-vsmart-ip>/24
    tunnel-interface
      allow-service all
    !
    no shutdown
  !
  ip route 0.0.0.0/0 <CHANGE-ME-vsmart-gw>
!
! ── OMP (vSmart route reflector) ────────────────────────────────────────────
omp
  no shutdown
  graceful-restart
  send-path-limit  4
  ecmp-limit       4
  send-backup-paths
  advertise connected
  advertise static
!
`
  } else {
    body += `! ── VPN 0 — TRANSPORT ────────────────────────────────────────────────────────
vpn 0
  interface eth0
    description CONTROL-PLANE
    ip address <CHANGE-ME-vmanage-ip>/24
    tunnel-interface
      allow-service all
    !
    no shutdown
  !
  ip route 0.0.0.0/0 <CHANGE-ME-vmanage-gw>
!
! ── VPN 512 — MANAGEMENT ────────────────────────────────────────────────────
vpn 512
  interface eth1
    description OOB-MANAGEMENT
    ip address <CHANGE-ME-vmanage-mgmt-ip>/24
    no shutdown
  !
  ip route 0.0.0.0/0 <CHANGE-ME-vmanage-mgmt-gw>
!
`
  }

  body += `! ── AAA ──────────────────────────────────────────────────────────────────────
aaa
  auth-order local radius
  usergroup basic
    task system read write
    task interface read write
  !
!
user admin
  password <CHANGE-ME-admin-password>
!
! ── NTP / LOGGING ───────────────────────────────────────────────────────────
ntp
  server <CHANGE-ME-ntp-server> vpn 0
!
logging
  server <CHANGE-ME-syslog-server> vpn 0
!
`
  return body
}

// ── Dispatch ──────────────────────────────────────────────────────────────────

/**
 * Detect Cisco SP/WAN routers that run IOS-XR (vs IOS-XE). IOS-XR platforms are
 * the ASR 9000 family, NCS (Network Convergence System), CRS, and XRv/IOS-XRv —
 * matched via model string or an explicit "IOS-XR" feature flag. ASR 1000-series
 * (e.g. ASR 1002-HX) and Catalyst SD-WAN vEdge run IOS-XE, so they fall through
 * to iosxeWanConfig().
 */
export function isIosXrPlatform(dev: BOMDevice): boolean {
  const model = (dev.model || '').toUpperCase()
  const features = (dev.features || []).map(f => f.toUpperCase())
  if (features.includes('IOS-XR') || features.includes('IOSXR')) return true
  // ASR 1xxx is IOS-XE; ASR 9xxx is IOS-XR.
  if (/\bASR\s*9\d{3}\b/.test(model)) return true
  if (/\bNCS\b|\bNCS\d/.test(model)) return true
  if (/\bCRS\b/.test(model)) return true
  if (/IOS-?XRV?\b/.test(model)) return true
  return false
}

// ── O-RAN / Private 5G config generators (G-A10) ─────────────────────────────

/**
 * O-RAN fronthaul is a SHARED broadcast domain, so its VLAN is a property of
 * the fabric, not of any one switch. `oranFronthaulConfig` used to derive it
 * from the GLOBAL device index (`idx + 100`), so in a 41-device design the two
 * fronthaul switches at one cell site came out as VLAN 134 and 135 — a radio
 * homed to one and its DU reached via the other could never exchange eCPRI.
 * The radios and DUs carried a `<CHANGE-ME-ecpri-vlan>` placeholder, so
 * nothing reconciled the two ends either.
 */
export const ORAN_FRONTHAUL_VLAN = 134
export const ORAN_PTP_VLAN = 900
export const ORAN_MGMT_VLAN = 999
export const ORAN_PTP_DOMAIN = 24

/** Physical Cell Identity range in 5G NR (TS 38.211): 0..1007. */
const NR_PCI_MAX = 1008

/**
 * PCI for the nth radio. Consecutive assignment is deliberate: PCI mod 3 sets
 * the SSB frequency-domain shift, so neighbouring cells — which are adjacent
 * in this ordering — land on different shifts. The generated config still
 * tells the operator to validate the plan against the real neighbour list;
 * PCI collision/confusion is the classic 5G RAN outage.
 */
function oranPci(ruIdx: number): number {
  return ruIdx % NR_PCI_MAX
}

/** The CU an O-DU homes to: four consecutive DUs per CU, on the same routers (AQ20). */
function oranHomeCu(duIdx: number, allDevices: BOMDevice[]): { idx: number; hostname: string } {
  const cus = allDevices.filter(d => d.subLayer === 'oran-cu')
  if (!cus.length) return { idx: 0, hostname: '<CHANGE-ME-cu-hostname>' }
  const i = homeCuIndex(duIdx) % cus.length
  return { idx: i, hostname: cus[i].hostname }
}

/** The O-DU serving a radio. Both sit on the same fronthaul pair (AQ20). */
function oranServingDu(ruIdx: number, allDevices: BOMDevice[]): string | undefined {
  const dus = allDevices.filter(d => d.subLayer === 'oran-du')
  return dus.length ? dus[Math.floor(ruIdx / RU_PER_DU) % dus.length].hostname : undefined
}

/** Cabling and next hops of a DU, CU or UPF, as its host network must carry them. */
function oranHostPorts(dev: BOMDevice, allDevices: BOMDevice[]): string {
  const up = midhaulUplinks(dev, allDevices)
  const fh = dev.subLayer === 'oran-du' ? fronthaulUplinks(dev, allDevices) : []
  if (!up.length && !fh.length) return ''
  return `
# ── Ports ────────────────────────────────────────────────────────────────────
# portN is the cable plan's numbering: map it to the server's NIC names.
# Both routes stay active, so losing one router or cable keeps the node up.
ports:
${[...fh.map(f => `  - ${f.port}: fronthaul VLAN ${ORAN_FRONTHAUL_VLAN} to ${f.sw.hostname} ${f.swPort}`),
    ...up.map(u => `  - ${u.port}: ${u.ip}/31 to ${u.router.hostname} ${u.routerPort}`)].join('\n')}
${up.length ? `routes:
${up.map(u => `  - 10.240.0.0/15 via ${u.gateway}`).join('\n')}
` : ''}`
}

function oranCuConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  // Tier-scoped (Z5): the id used to come from the global device index.
  const cuIdx = roleIndex(dev, allDevices, idx)
  const cuId = cuIdx + 1
  const f1cIp = oranIp.cuF1c(cuIdx)
  const f1uIp = oranIp.cuF1u(cuIdx)
  const upfs = allDevices.filter(d => d.subLayer === 'oran-core').length
  const upfIp = upfs ? oranIp.upfN3(upfForCu(cuIdx, upfs)) : '<CHANGE-ME-upf-ip>'
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : O-RAN Centralized Unit (O-CU-CP + O-CU-UP)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

# ── System Identity ──────────────────────────────────────────────────────────
hostname ${dev.hostname}
gnb-cu-id ${cuId}
plmn-id mcc <CHANGE-ME-mcc> mnc <CHANGE-ME-mnc>
tracking-area-code <CHANGE-ME-tac>
cell-id <CHANGE-ME-nci>

${oranHostPorts(dev, allDevices)}
# ── F1 Interface (CU ↔ DU) ──────────────────────────────────────────────────
f1-c:
  local-address ${f1cIp}
  sctp-port 38472
f1-u:
  local-address ${f1uIp}
  gtp-u-port 2152

# ── E1 Interface (CU-CP ↔ CU-UP) ───────────────────────────────────────────
e1:
  cu-cp-address <CHANGE-ME-cu-cp-e1-ip>
  cu-up-address <CHANGE-ME-cu-up-e1-ip>
  sctp-port 38462

# ── NG Interface (CU ↔ 5GC AMF) ─────────────────────────────────────────────
ng-c:
  amf-address <CHANGE-ME-amf-ip>
  sctp-port 38412
ng-u:
  upf-address ${upfIp}
  gtp-u-port 2152

# ── PTP Timing (ITU-T G.8275.1 Telecom Profile) ─────────────────────────────
ptp:
  profile g8275.1
  domain ${ORAN_PTP_DOMAIN}
  clock-class slave
  transport ethernet
  announce-interval -3
  sync-interval -4
  delay-request-interval -4
  grandmaster <CHANGE-ME-ptp-gm-ip>
  priority1 128
  priority2 128

# ── Management ───────────────────────────────────────────────────────────────
management:
  ip-address <CHANGE-ME-mgmt-ip>/24
  gateway <CHANGE-ME-mgmt-gw>
  ssh-server enabled
  ntp-server <CHANGE-ME-ntp-primary>
  syslog-server <CHANGE-ME-syslog-ip>
  tacacs-server <CHANGE-ME-tacacs-primary-ip> key <CHANGE-ME-tacacs-key>
  netconf enabled port 830
  o1-interface:
    ves-collector <CHANGE-ME-ves-collector-ip>:8443

# ── QoS (5QI Mapping) ───────────────────────────────────────────────────────
qos:
  5qi-1:   # Conversational Voice
    dscp ef
    priority 1
  5qi-5:   # IMS Signaling
    dscp af31
    priority 2
  5qi-9:   # Default data bearer
    dscp 0
    priority 9
  5qi-85:  # URLLC (ultra-reliable low-latency)
    dscp 46
    priority 0
`
}

function oranDuConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  // Tier-scoped (Z5): with two CUs ahead of them in the BOM the DU ids used
  // to start at 3, and every DU shared one <CHANGE-ME-du-f1c-ip> and pointed
  // at one <CHANGE-ME-cu-f1c-ip> even though the design has two CUs.
  const duIdx = roleIndex(dev, allDevices, idx)
  const duId = duIdx + 1
  const cu = oranHomeCu(duIdx, allDevices)
  const duF1c = oranIp.duF1c(duIdx)
  const duF1u = oranIp.duF1u(duIdx)
  const cuF1c = oranIp.cuF1c(cu.idx)
  const cuF1u = oranIp.cuF1u(cu.idx)
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : O-RAN Distributed Unit (O-DU)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

# ── System Identity ──────────────────────────────────────────────────────────
hostname ${dev.hostname}
gnb-du-id ${duId}
plmn-id mcc <CHANGE-ME-mcc> mnc <CHANGE-ME-mnc>

${oranHostPorts(dev, allDevices)}
# ── F1 Interface (DU → CU) ──────────────────────────────────────────────────
f1-c:
  local-address ${duF1c}
  cu-address ${cuF1c}            # ${cu.hostname}
  sctp-port 38472
f1-u:
  local-address ${duF1u}
  cu-address ${cuF1u}            # ${cu.hostname}
  gtp-u-port 2152

# ── eCPRI Fronthaul (DU ↔ RU — O-RAN 7.2x split) ───────────────────────────
ecpri:
  transport ethernet
  vlan-id ${ORAN_FRONTHAUL_VLAN}
  local-address ${oranIp.duEcpri(duIdx)}
  message-type iq-data
  # O-RAN 7.2x lower-layer split: RU handles RF + low-PHY (FFT/beamforming),
  # DU handles high-PHY + MAC + RLC
  compression:
    type block-floating-point
    bit-width 9
  max-sections-per-symbol 273    # 100 MHz NR
  ul-channels 4
  dl-channels 4

# ── PTP Timing (ITU-T G.8275.1 Telecom Profile) ─────────────────────────────
ptp:
  profile g8275.1
  domain ${ORAN_PTP_DOMAIN}
  clock-class slave
  transport ethernet
  sync-interval -4
  delay-request-interval -4
  grandmaster <CHANGE-ME-ptp-gm-ip>
  # DUs and radios both take time from the fronthaul switch (O-RAN LLS-C3):
  # grandmaster → switch (boundary clock) → DU and O-RU

# ── Cell Configuration ──────────────────────────────────────────────────────
nr-cell:
  band n78                       # 3.5 GHz (C-band)
  bandwidth 100                  # MHz
  scs 30                         # kHz subcarrier spacing
  duplex tdd
  tdd-pattern:
    dl-slots 7
    ul-slots 2
    special-slots 1
    # DDDDDDDSUDDDDDDDDSU — 2.5ms periodicity
  arfcn <CHANGE-ME-dl-arfcn>

# ── Real-Time Processing ────────────────────────────────────────────────────
l1-offload:
  type fpga
  dpdk-cores 4-11               # isolated CPUs for L1 processing
  huge-pages 16G
  fapi-interface:
    slot-indication-timer 500us  # 500µs for 30kHz SCS

# ── Management ───────────────────────────────────────────────────────────────
management:
  ip-address <CHANGE-ME-mgmt-ip>/24
  gateway <CHANGE-ME-mgmt-gw>
  ssh-server enabled
  ntp-server <CHANGE-ME-ntp-primary>
  syslog-server <CHANGE-ME-syslog-ip>
  tacacs-server <CHANGE-ME-tacacs-primary-ip> key <CHANGE-ME-tacacs-key>
  o1-interface:
    ves-collector <CHANGE-ME-ves-collector-ip>:8443
`
}

function oranRuConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  // Every O-RU in the dumped design was byte-identical apart from its
  // hostname: no ru-id, no cell identity and no PCI. PCI planning is the
  // defining O-RU parameter and PCI collision is the classic 5G RAN outage.
  const ruIdx = roleIndex(dev, allDevices, idx)
  const ruId = ruIdx + 1
  const pci = oranPci(ruIdx)
  // PCI reuse across a large deployment is normal and unavoidable — the space
  // is 1008 wide. Silent reuse is not: say so on the radio that is reusing.
  const ruTotal = allDevices.filter(d => d.subLayer === 'oran-ru').length
  const pciReused = ruTotal > NR_PCI_MAX
    ? `\n# PCI REUSE: this design has ${ruTotal} radios in a 1008-wide PCI space.
# This PCI repeats every ${NR_PCI_MAX} radios. Confirm the reusing cells are far
# enough apart that neither appears in the other's neighbour list.`
    : ''
  const ruIp = oranIp.ruEcpri(ruIdx)
  const mp = mPlane(Math.floor(ruIdx / RU_PER_PAIR))
  const links = fronthaulUplinks(dev, allDevices)
  const duHost = oranServingDu(ruIdx, allDevices) ?? '<CHANGE-ME-du-hostname>'
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : O-RAN Radio Unit (O-RU)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

# ── System Identity ──────────────────────────────────────────────────────────
hostname ${dev.hostname}
ru-id ${ruId}
# Physical Cell Identity — 0..1007 (TS 38.211). PCI mod 3 sets the SSB
# frequency-domain shift, so adjacent radios are given adjacent PCIs and
# therefore different shifts. VALIDATE this plan against the real neighbour
# list before go-live: a PCI collision is a silent, hard-to-find outage.${pciReused}
pci ${pci}
cell-id <CHANGE-ME-nci-prefix>${String(ruId).padStart(3, '0')}
served-by ${duHost}

${links.length ? `
# ── Ports (one to each fronthaul switch) ─────────────────────────────────────
ports:
${links.map(l => `  - ${l.port}: to ${l.sw.hostname} ${l.swPort}`).join('\n')}
` : ''}
# ── eCPRI Fronthaul (RU → DU — O-RAN 7.2x split) ───────────────────────────
ecpri:
  transport ethernet
  vlan-id ${ORAN_FRONTHAUL_VLAN}
  local-address ${ruIp}
  du-mac <CHANGE-ME-du-mac-address>
  ru-mac <CHANGE-ME-ru-mac-address>
  # O-RAN 7.2x split: RU performs RF + low-PHY (FFT, iFFT, beamforming)
  compression:
    type block-floating-point
    bit-width 9

# ── PTP Timing (G.8275.1, slave to the switch) ──────────────────────────────
ptp:
  profile g8275.1
  domain ${ORAN_PTP_DOMAIN}
  clock-class slave-only
  transport ethernet
  sync-interval -4
  delay-request-interval -4
  # Time comes from the fronthaul switch, which is a boundary clock

# ── Radio Configuration ─────────────────────────────────────────────────────
radio:
  band n78
  bandwidth 100                  # MHz
  center-frequency <CHANGE-ME-center-freq-mhz>
  tx-power <CHANGE-ME-tx-power-dbm>
  mimo-config 64T64R
  beamforming:
    type digital
    max-beams 8
    codebook-mode type-II
  antenna:
    azimuth <CHANGE-ME-azimuth-deg>
    tilt <CHANGE-ME-electrical-tilt-deg>
    height <CHANGE-ME-height-m>

# ── Management ───────────────────────────────────────────────────────────────
management:
  ip-address ${mp.ru(ruIdx % RU_PER_PAIR)}/${M_PLANE.prefix}
  gateway ${mp.vip}
  o1-interface:
    ves-collector <CHANGE-ME-ves-collector-ip>:8443
  # O-RAN WG4 M-plane: NETCONF over SSHv2; accounts via o-ran-usermgmt (NACM)
  m-plane:
    transport netconf-over-ssh port 830
  # ZTP: DHCP option 43 for initial O-RU bootstrap
  ztp:
    dhcp-vendor-class O-RAN-FHM
    config-url <CHANGE-ME-ztp-server>/oran-ru-bootstrap.json
`
}

function oranFronthaulConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  const fhIdx = roleIndex(dev, allDevices, idx)
  const pair = Math.floor(fhIdx / 2), member = fhIdx % 2
  const mp = mPlane(pair)
  const ports = fronthaulPorts(dev, allDevices)
  const TRUNK = `${ORAN_FRONTHAUL_VLAN},${ORAN_PTP_VLAN},${ORAN_MGMT_VLAN}`
  const lastDu = RU_PER_PAIR + DU_PER_PAIR
  const mate = ports.find(p => p.use === 'peer')?.peer
  const uplink = ports.find(p => p.use === 'uplink')
  const gm = ports.find(p => p.use === 'timing')
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : O-RAN Fronthaul Switch (PTP Boundary Clock)
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

hostname ${dev.hostname}
!
feature lldp
feature ptp
feature frequency-synchronization
feature lacp
! Required before NX-OS accepts the management SVI below.
feature interface-vlan
!
username admin password <CHANGE-ME-admin-password> role network-admin
!
${sshHardeningBlock('nxos', `Vlan${ORAN_MGMT_VLAN}`)}
!
feature tacacs+
tacacs-server host <CHANGE-ME-tacacs-primary-ip> key <CHANGE-ME-tacacs-key>
aaa group server tacacs+ TACACS-GROUP
  server <CHANGE-ME-tacacs-primary-ip>
  use-vrf default
  source-interface Vlan${ORAN_MGMT_VLAN}
aaa authentication login default group TACACS-GROUP local
!
ntp server <CHANGE-ME-ntp-primary> prefer
ntp server <CHANGE-ME-ntp-secondary>
ntp source-interface Vlan${ORAN_MGMT_VLAN}
!
! ── PTP: G.8275.1 telecom boundary clock ─────────────────────────────────────
! G.8275.1 needs a boundary clock at every hop. This switch supports only that
! role for the profile, and transparent clocks are not part of the profile.
! PTP runs untagged on the physical ports, together with SyncE.
frequency synchronization quality itu-t option 1
ptp profile 8275-1
ptp domain ${ORAN_PTP_DOMAIN}
!
! ── eCPRI Fronthaul VLANs ────────────────────────────────────────────────────
! Both switches of the pair, its radios and its DUs share this VLAN. Another
! pair reuses the number, but the two never join at Layer 2.
vlan ${ORAN_FRONTHAUL_VLAN}
  name ECPRI-FRONTHAUL
!
vlan ${ORAN_PTP_VLAN}
  name PTP-TIMING
!
vlan ${ORAN_MGMT_VLAN}
  name MGMT-OOB
!
! ── Downlinks: O-RUs on 1-${RU_PER_PAIR}, O-DUs on ${RU_PER_PAIR + 1}-${lastDu} ─────────────────────────────
interface Ethernet1/1-${lastDu}
  switchport
  switchport mode trunk
  switchport trunk allowed vlan ${TRUNK}
  spanning-tree port type edge trunk
  priority-flow-control mode on
  mtu 9216
  lldp transmit
  lldp receive
  ptp
  frequency synchronization
  no shutdown
!
${ports.filter(p => p.use === 'ru' || p.use === 'du').map(p => `interface ${p.name}
  description ${p.peer.hostname} ${p.peerPort}`).join('\n')}
!
! ── PTP grandmaster ──────────────────────────────────────────────────────────
interface Ethernet1/45
  description ${gm ? `${gm.peer.hostname} ${gm.peerPort}` : 'PTP-GRANDMASTER'}
  switchport
  switchport access vlan ${ORAN_PTP_VLAN}
  speed 1000
  ptp
  frequency synchronization
  no shutdown
!
! ── Uplink: management-plane gateway on the midhaul router ───────────────────
! DUs reach the CUs over their own routed ports, so only VLAN ${ORAN_MGMT_VLAN} goes up.
interface Ethernet1/46
  description ${uplink ? `${uplink.peer.hostname} ${uplink.peerPort}` : 'MIDHAUL-ROUTER'}
  switchport
  switchport mode trunk
  switchport trunk allowed vlan ${ORAN_MGMT_VLAN}
  mtu 9216
  ptp
  frequency synchronization
  no shutdown
!
! ── Trunk to the other switch of the pair ────────────────────────────────────
interface port-channel1
  description TRUNK-TO-${mate?.hostname ?? 'PAIR-SWITCH'}
  switchport
  switchport mode trunk
  switchport trunk allowed vlan ${TRUNK}
  spanning-tree port type network
  mtu 9216
interface Ethernet1/49-50
  switchport
  switchport mode trunk
  switchport trunk allowed vlan ${TRUNK}
  mtu 9216
  channel-group 1 mode active
  no shutdown
!
interface Ethernet1/47-48, Ethernet1/51-54
  shutdown
!
! ── QoS — eCPRI Class C7 (low-latency scheduling) ──────────────────────────
class-map type qos match-any CM-ECPRI
  match cos 7
class-map type qos match-any CM-PTP
  match cos 6
!
policy-map type qos PM-FRONTHAUL
  class CM-ECPRI
    set qos-group 7
  class CM-PTP
    set qos-group 6
!
policy-map type queuing PM-FRONTHAUL-QUEUING
  class type queuing c-out-q7
    priority level 1
    bandwidth percent 60
  class type queuing c-out-q6
    priority level 2
    bandwidth percent 10
  class type queuing c-out-q-default
    bandwidth remaining percent 100
!
! ── Management ───────────────────────────────────────────────────────────────
interface Vlan${ORAN_MGMT_VLAN}
  ip address ${mp.sw(member)}/${M_PLANE.prefix}
  no shutdown
!
ip route 0.0.0.0/0 ${mp.vip}
!
logging server <CHANGE-ME-syslog-ip>
logging source-interface Vlan${ORAN_MGMT_VLAN}
!
line vty
  access-class MGMT-ACL in
!
ip access-list MGMT-ACL
  permit ip <CHANGE-ME-mgmt-subnet> any
  deny ip any any log
`
}

function oranMidhaulConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  // Tier-scoped (Z5): the router-id and NET came from the global device
  // index, so in a 41-device design the two midhaul routers were numbered
  // 37 and 38 rather than 1 and 2.
  const mhIdx = roleIndex(dev, allDevices, idx)
  const routerId = ipAdd('10.250.1.0', mhIdx + 1)
  const isisNet = `49.0001.0102.5001.${String(mhIdx + 1).padStart(4, '0')}.00`
  const ports = midhaulPorts(dev, allDevices)
  const PTP_DOWN = ` ptp
  profile TBC-DOWN
 !
 frequency synchronization
 !`
  const ifaces = ports.map(p => p.use === 'fronthaul' ? `interface ${p.name}
 description ${p.peer.hostname} ${p.peerPort}
 mtu 9216
 ptp
  profile TBC-ANY
 !
 frequency synchronization
  selection input
 !
 no shutdown
!
interface ${p.name}.${ORAN_MGMT_VLAN}
 description MANAGEMENT-PLANE-GATEWAY
 encapsulation dot1q ${ORAN_MGMT_VLAN}
 ipv4 address ${p.ip} ${M_PLANE.mask}
!` : `interface ${p.name}
 description ${p.peer.hostname} ${p.peerPort}
 mtu 9216
 ipv4 address ${p.ip} 255.255.255.254
${p.use === 'router' ? ` ptp
  profile TBC-ANY
 !
 frequency synchronization
  selection input
 !` : PTP_DOWN}
 no shutdown
!`).join('\n')
  const statics = ports.flatMap(p => (p.hosts ?? []).map(h => `  ${h}/32 ${p.name} ${p.peerIp}`))
  const gws = ports.filter(p => p.gateway)
  return `! ═══════════════════════════════════════════════════════════════
! Device : ${dev.hostname}
! Role   : O-RAN Midhaul/Backhaul Router (PTP Boundary-Clock)
! Model  : ${dev.model}
! Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
! ═══════════════════════════════════════════════════════════════

hostname ${dev.hostname}
!
! ── PTP: G.8275.1 telecom boundary clock, with SyncE ─────────────────────────
! Time arrives from the fronthaul switches, which hold the grandmasters, and
! from the other routers. Ports toward servers only send time.
ptp
 clock
  domain ${ORAN_PTP_DOMAIN}
  profile g.8275.1 clock-type T-BC
 !
 profile TBC-ANY
  transport ethernet
  port state any
  sync frequency 16
  announce frequency 8
  delay-request frequency 16
 !
 profile TBC-DOWN
  transport ethernet
  port state master-only
  sync frequency 16
  announce frequency 8
  delay-request frequency 16
 !
!
frequency synchronization
 quality itu-t option 1
!
vrf MGMT
 address-family ipv4 unicast
!
interface Loopback0
 ipv4 address ${routerId} 255.255.255.255
!
! ── Ports ────────────────────────────────────────────────────────────────────
${ifaces}
!
! ── Management-plane gateway of the fronthaul pairs ──────────────────────────
! The two routers of a block share it, and the trunk between the two switches
! carries VLAN ${ORAN_MGMT_VLAN} between them.
${gws.length ? `router vrrp
${gws.map(p => ` interface ${p.name}.${ORAN_MGMT_VLAN}
  address-family ipv4
   vrrp ${ORAN_MGMT_VLAN % 256}
    priority ${p.gateway!.member ? 100 : 110}
    address ${p.gateway!.vip}
   !
  !
 !`).join('\n')}
!` : '!'}
! ── IS-IS + Segment Routing (transport underlay) ─────────────────────────────
router isis XHAUL
 is-type level-2-only
 net ${isisNet}
 address-family ipv4 unicast
  metric-style wide
  segment-routing mpls sr-prefer
  redistribute static
  redistribute connected
 !
 interface Loopback0
  passive
  address-family ipv4 unicast
   prefix-sid index ${mhIdx + 100}
  !
 !
${ports.filter(p => p.use === 'router').map(p => ` interface ${p.name}
  point-to-point
  address-family ipv4 unicast
   metric 10
  !
 !`).join('\n')}
!
! ── F1 and N3 addresses of the attached servers ──────────────────────────────
! A route is withdrawn when its port goes down; the other router keeps serving.
router static
 address-family ipv4 unicast
${statics.join('\n') || '  ! no servers attached'}
 !
 vrf MGMT
  address-family ipv4 unicast
   0.0.0.0/0 <CHANGE-ME-mgmt-gw>
  !
 !
!
! ── QoS — differentiated transport for CU/DU/RU traffic ────────────────────
class-map match-any CM-F1-CONTROL
  match dscp af31
class-map match-any CM-F1-USER
  match dscp ef
class-map match-any CM-TIMING
  match dscp cs7
!
policy-map PM-XHAUL
  class CM-TIMING
    priority level 1
    police rate percent 5
  class CM-F1-CONTROL
    bandwidth percent 15
  class CM-F1-USER
    bandwidth percent 60
  class class-default
    bandwidth percent 20
!
! ── Management ───────────────────────────────────────────────────────────────
interface MgmtEth0/RP0/CPU0/0
 vrf MGMT
 ipv4 address <CHANGE-ME-mgmt-ip>/24
 no shutdown
!
ssh server v2
ssh server vrf MGMT
logging <CHANGE-ME-syslog-ip> vrf MGMT
ntp
 server vrf MGMT <CHANGE-ME-ntp-primary>
!
tacacs-server host <CHANGE-ME-tacacs-primary-ip> port 49
 key <CHANGE-ME-tacacs-key>
!
aaa group server tacacs+ TACACS-GROUP
 server <CHANGE-ME-tacacs-primary-ip>
 vrf MGMT
!
aaa authentication login default group TACACS-GROUP local
aaa authorization exec default group TACACS-GROUP local
!
telemetry model-driven
  sensor-group XHAUL-HEALTH
    sensor-path Cisco-IOS-XR-ptp-oper:ptp/local-clock
    sensor-path Cisco-IOS-XR-freqsync-oper:frequency-synchronization
    sensor-path Cisco-IOS-XR-infra-statsd-oper:infra-statistics/interfaces
  subscription XHAUL-SUB
    sensor-group-id XHAUL-HEALTH sample-interval 10000
    destination-id COLLECTOR
  destination-group COLLECTOR
    vrf MGMT
    address-family ipv4 <CHANGE-ME-telemetry-collector-ip> port 57500
      encoding self-describing-gpb
      protocol grpc
`
}

function oranCoreConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  // Tier-scoped (Z5) — the global index numbered the first UPF after every RU/DU/CU.
  idx = roleIndex(dev, allDevices, idx)
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : 5G Core — User Plane Function (UPF)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

# ── System Identity ──────────────────────────────────────────────────────────
hostname ${dev.hostname}
upf-id ${idx + 1}

${oranHostPorts(dev, allDevices)}
# ── N3 Interface (gNB → UPF — user-plane GTP-U tunnel) ──────────────────────
n3:
  local-address ${oranIp.upfN3(idx)}
  gtp-u-port 2152
  mtu 9000
  # Receives GTP-U encapsulated user data from CU-UP

# ── N6 Interface (UPF → Data Network / Internet) ────────────────────────────
n6:
  local-address <CHANGE-ME-n6-ip>
  data-network:
    dnn internet
      ip-pool <CHANGE-ME-ue-pool-cidr>
    dnn enterprise
      ip-pool <CHANGE-ME-enterprise-pool-cidr>

# ── N9 Interface (UPF ↔ UPF — inter-UPF forwarding) ────────────────────────
n9:
  local-address <CHANGE-ME-n9-ip>
  gtp-u-port 2152

# ── N4 Interface (SMF → UPF — PFCP control) ────────────────────────────────
n4:
  smf-address <CHANGE-ME-smf-ip>
  local-address <CHANGE-ME-n4-ip>
  pfcp-port 8805
  heartbeat-interval 10

# ── DPDK / SmartNIC Offload ──────────────────────────────────────────────────
dataplane:
  type dpdk
  pci-devices:
    - <CHANGE-ME-smartnic-pci-addr>
  cores 4-15                     # isolated CPUs for packet processing
  huge-pages 32G
  rx-queues 8
  tx-queues 8
  flow-offload:
    gtp-u-decap enabled
    header-enrichment enabled

# ── QoS Enforcement ─────────────────────────────────────────────────────────
qos:
  ambr-enforcement enabled
  5qi-to-dscp:
    5qi-1: ef                    # Conversational Voice
    5qi-5: af31                  # IMS Signaling
    5qi-9: be                    # Default
    5qi-85: 46                   # URLLC
  rate-limiting:
    per-session-max-bitrate <CHANGE-ME-max-bps>
    aggregate-max-bitrate <CHANGE-ME-aggregate-bps>

# ── Management ───────────────────────────────────────────────────────────────
management:
  ip-address <CHANGE-ME-mgmt-ip>/24
  gateway <CHANGE-ME-mgmt-gw>
  ssh-server enabled
  ntp-server <CHANGE-ME-ntp-primary>
  syslog-server <CHANGE-ME-syslog-ip>
  tacacs-server <CHANGE-ME-tacacs-primary-ip> key <CHANGE-ME-tacacs-key>
  prometheus-exporter:
    port 9090
    metrics: [sessions, throughput, latency, packet_drops, gtp_tunnels]
`
}

function oranTimingConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  // Tier-scoped (AO4): from the global index, priority2 reached ~1000 in a
  // large O-RAN design — outside PTP's 0-255 range, so the clock rejected it.
  idx = roleIndex(dev, allDevices, idx)
  return `# ═══════════════════════════════════════════════════════════════
# Device : ${dev.hostname}
# Role   : PTP Grandmaster Clock (GNSS-synced)
# Model  : ${dev.model}
# Generated by NetDesign AI — replace <CHANGE-ME-*> before deploying.
# ═══════════════════════════════════════════════════════════════

# ── GNSS Receiver ────────────────────────────────────────────────────────────
gnss:
  constellation GPS+Galileo+BeiDou
  antenna-cable-delay <CHANGE-ME-cable-delay-ns>
  survey-mode:
    type self-survey
    duration 86400               # 24h position averaging
  anti-spoofing enabled

# ── PTP Configuration (ITU-T G.8275.1 Telecom Profile) ──────────────────────
ptp:
  profile g8275.1
  domain ${ORAN_PTP_DOMAIN}
  clock-class grandmaster
  clock-accuracy 0x21            # ±100ns (GNSS-locked)
  time-source gps
  priority1 128
  priority2 ${Math.min(255, 128 + idx)}         # GM selection tiebreaker
  transport ethernet
  announce-interval -3           # 8 per second
  sync-interval -4               # 16 per second
  delay-request-interval -4

# ── Output Ports ─────────────────────────────────────────────────────────────
ports:
${[1, 2].map(n => {
    const l = fronthaulUplinks(dev, allDevices)[n - 1]
    return `  - id ${n}
    description ${l ? `${l.sw.hostname} ${l.swPort}` : 'TO-FRONTHAUL-SWITCH'}
    mode master
    profile g8275.1
    transport ethernet`
  }).join('\n')}

# ── SyncE (physical layer frequency) ────────────────────────────────────────
synce:
  enabled true
  quality-level prc              # Primary Reference Clock
  esmc enabled

# ── Monitoring & Alarms ─────────────────────────────────────────────────────
monitoring:
  gnss-lock-alarm:
    holdover-timeout 60          # seconds before alarm
  clock-drift-threshold 100      # ns before warning
  snmp:
    community <CHANGE-ME-snmp-community>
    trap-receiver <CHANGE-ME-snmp-trap-ip>

# ── Management ───────────────────────────────────────────────────────────────
management:
  hostname ${dev.hostname}
  ip-address <CHANGE-ME-mgmt-ip>/24
  gateway <CHANGE-ME-mgmt-gw>
  ssh enabled
  ntp-server <CHANGE-ME-ntp-primary>
  syslog-server <CHANGE-ME-syslog-ip>
  tacacs-server <CHANGE-ME-tacacs-primary-ip> key <CHANGE-ME-tacacs-key>
  snmp:
    version v3
    user netmon auth sha <CHANGE-ME-snmp-auth-pass> priv aes <CHANGE-ME-snmp-priv-pass>
`
}

function isOranSubLayer(subLayer: string): boolean {
  return subLayer.startsWith('oran-')
}

function oranConfig(dev: BOMDevice, idx: number, allDevices: BOMDevice[] = []): string {
  switch (dev.subLayer) {
    case 'oran-cu':        return oranCuConfig(dev, idx, allDevices)
    case 'oran-du':        return oranDuConfig(dev, idx, allDevices)
    case 'oran-ru':        return oranRuConfig(dev, idx, allDevices)
    case 'oran-fronthaul': return oranFronthaulConfig(dev, idx, allDevices)
    case 'oran-midhaul':   return oranMidhaulConfig(dev, idx, allDevices)
    case 'oran-core':      return oranCoreConfig(dev, idx, allDevices)
    case 'oran-timing':    return oranTimingConfig(dev, idx, allDevices)
    default:               return genericConfig(dev)
  }
}

const NON_NETWORK_LAYERS = new Set(['gpu-compute', 'cloud-gw', 'cloud-transit', 'ap'])

/**
 * Whether a design's fabric carries RDMA and must be lossless (AQ6): the GPU
 * use case always does, and any other design does when the HPC / AI or the
 * storage workload type is selected (NVMe/RoCE is RDMA; storage PFC used to be
 * emitted on the leaves only, so it was never lossless end to end — AQ8). The same answer for every vendor — it used to be on for
 * every Dell or NVIDIA DC design whether or not anything asked for it.
 */
export function needsLosslessFabric(useCase: UseCase | '', appTypes: readonly AppType[] = []): boolean {
  return useCase === 'gpu' || appTypes.includes('hpc') || appTypes.includes('storage')
}

export function generateConfig(dev: BOMDevice, idx: number, useCase: UseCase | '' = '', appTypes: AppType[] = [], allDevices: BOMDevice[] = [], protoFeatures: string[] = []): string {
  // One data centre at a time, in the standard address plan, then moved to the
  // site's own block together with its interconnect section (AQ18).
  const base = fabricConfig(dev, idx, useCase, appTypes, siteScope(dev, allDevices), protoFeatures)
  return dev.site === undefined || !base ? base : readdress(base + dciConfig(dev, allDevices), dev.site)
}

function fabricConfig(dev: BOMDevice, idx: number, useCase: UseCase | '', appTypes: AppType[], allDevices: BOMDevice[], protoFeatures: string[]): string {
  if (NON_NETWORK_LAYERS.has(dev.subLayer)) return ''
  const service = perimeterConfig(dev, allDevices, useCase) ?? siteSwitchConfig(dev, allDevices)
  if (service !== undefined) return service
  const v = dev.vendor
  const l = dev.subLayer === 'perimeter-fw' ? 'firewall' : dev.subLayer
  // Lossless RoCEv2 QoS follows the inputs, never the vendor (AQ6). PFC on a
  // fabric with no RDMA traffic risks pause storms and head-of-line blocking,
  // so a general-purpose DC gets it only when the design asks for it.
  const needsRoce = needsLosslessFabric(useCase, appTypes)
  const storage = appTypes.includes('storage')

  if (v === 'Palo Alto' && l === 'firewall')                        return paloAltoFirewallConfig(dev, idx, useCase, allDevices)
  if (isOranSubLayer(l))                                             return oranConfig(dev, idx, allDevices)
  if (v === 'Cisco'     && l === 'firewall')                         return isFtdModel(dev.model) ? ciscoFtdFirewallConfig(dev, idx, useCase, allDevices) : ciscoFirewallConfig(dev, idx)
  if (v === 'Cisco'     && l === 'sdwan-controller')                 return sdwanControllerConfig(dev, idx)
  if (v === 'Cisco'     && l === 'wan-edge' && isSdWanEdge(dev))     return sdwanEdgeConfig(dev, idx, allDevices)
  if (v === 'Cisco'     && l === 'wan-edge' && isIosXrPlatform(dev))  return iosxrPeConfig(dev, idx, allDevices)
  if (v === 'Cisco'     && l === 'wan-edge')                         return iosxeWanConfig(dev, idx, allDevices)
  if (v === 'Cisco'     && l === 'spine')                            return nxosSpineConfig(dev, idx, needsRoce, allDevices, protoFeatures, storage)
  if (v === 'Cisco'     && l === 'leaf')                             return nxosLeafConfig(dev, idx, needsRoce, allDevices, protoFeatures, useCase === 'multisite', appTypes)
  if (l === 'wlc') return c9800Config(dev, allDevices)
  if (l === 'core') return v === 'Juniper' ? juniperCampusConfig(dev, idx, allDevices, appTypes)
    : v === 'Fortinet' ? fortinetCampusConfig(dev, idx, appTypes, allDevices)
    : ['Cisco', 'Arista', 'HPE Aruba', 'Extreme Networks'].includes(v) ? campusCoreConfig(dev, idx, allDevices) : genericConfig(dev)
  if (v === 'Cisco'     && (l === 'distribution' || l === 'access')) return perBlockPlaceholders(iosxeCampusConfig(dev, idx, appTypes, allDevices), dev, allDevices)
  if (v === 'Arista'    && l === 'spine')                            return aristaSpineConfig(dev, idx, needsRoce, allDevices, protoFeatures, storage)
  if (v === 'Arista'    && l === 'leaf')                             return aristaLeafConfig(dev, idx, needsRoce, allDevices, protoFeatures, useCase === 'multisite', appTypes)
  if (v === 'Arista'    && (l === 'distribution' || l === 'access')) return perBlockPlaceholders(aristaCampusConfig(dev, idx, allDevices, appTypes), dev, allDevices)
  if (v === 'Juniper'   && l === 'spine')                            return juniperSpineConfig(dev, idx, protoFeatures, needsRoce, allDevices, storage)
  if (v === 'Juniper'   && l === 'leaf')                             return juniperLeafConfig(dev, idx, useCase === 'multisite', protoFeatures, needsRoce, appTypes, allDevices)
  if (v === 'Juniper'   && (l === 'distribution' || l === 'access')) return perBlockPlaceholders(juniperCampusConfig(dev, idx, allDevices, appTypes), dev, allDevices)
  if (v === 'Juniper'   && l === 'firewall')                         return juniperSrxConfig(dev, idx, useCase, allDevices)
  if (v === 'Juniper'   && l === 'wan-edge')                         return juniperWanConfig(dev, idx, allDevices)
  if (v === 'Nokia'     && (l === 'spine' || l === 'leaf'))          return nokiaSrLinuxConfig(dev, idx, useCase === 'multisite', protoFeatures, needsRoce, allDevices, appTypes)
  if (v === 'Fortinet'  && l === 'firewall')                         return fortinetFirewallConfig(dev, idx, useCase, allDevices)
  if (v === 'Fortinet'  && (l === 'distribution' || l === 'access')) return perBlockPlaceholders(fortinetCampusConfig(dev, idx, appTypes, allDevices), dev, allDevices)
  if (v === 'Dell EMC'  && (l === 'spine' || l === 'leaf'))          return dellOs10SwitchConfig(dev, idx, needsRoce, allDevices, appTypes, useCase)
  if (v === 'HPE Aruba' && (l === 'spine' || l === 'leaf'))          return arubaFabricConfig(dev, idx, allDevices, needsRoce, appTypes, useCase)
  if (v === 'HPE Aruba')                                             return perBlockPlaceholders(arubaCampusConfig(dev, idx, allDevices, appTypes), dev, allDevices)
  if (v === 'NVIDIA'    && (l === 'spine' || l === 'leaf'))          return nvidiaSpectrumConfig(dev, idx, needsRoce, allDevices, useCase, appTypes)
  if (v === 'Extreme Networks')                                      return extremeExosConfig(dev, idx, allDevices, appTypes, useCase)
  return genericConfig(dev)
}

export function generateAllConfigs(
  devices: BOMDevice[],
  useCase: UseCase | '' = '',
  policyBlocks: string[] = [],
  appTypes: AppType[] = [],
  protoFeatures: string[] = [],
): Record<string, string> {
  const entries: [string, string][] = []
  for (let i = 0; i < devices.length; i++) {
    const dev = devices[i]
    const base = generateConfig(dev, i, useCase, appTypes, devices, protoFeatures)
    if (!base) continue
    const withPolicies = policyBlocks.length
      ? applyPolicies(base, dev, useCase, policyBlocks)
      : base
    entries.push([dev.id, withPolicies])
  }
  return Object.fromEntries(entries)
}
