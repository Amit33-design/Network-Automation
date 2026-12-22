import { dciView } from '@/lib/dci'
import { readdressAll, siteAggregate, siteBlock, siteGroups } from '@/lib/site-plan'
import { SITE_VLANS, siteLan } from '@/lib/branch'
import { OOB_VLAN, PERIMETER_VLANS, perimeterView } from '@/lib/perimeter'
import type { AppType, BOMDevice, UseCase } from '@/types'
import { TENANT_OVERLAY, fabricOverlay, CAMPUS_VLANS, campusBlocks, campusMgmtIp, campusCores, campusCoreLoopback, coreInterconnect, CORE_ICL, WLAN_VLANS, wirelessControl, ADDRESS_PLAN, RoleSlot, roleIp, firewallHandoffs, firewallTransitPlan, FW_HANDOFF_PREFIX } from '@/lib/configgen'

// ── IPAM data model ──────────────────────────────────────────────────────────
// Canonical IP / VLAN / VNI planning, derived from the BOM + intent. This is
// the single source of truth for the Step 4 "IP Plan" / "VLAN & VNI" tabs and
// for the NetBox-importable CSV export below (NetBox/Nautobot parity, IPAM).

export interface IPBlock { label: string; subnet: string; detail: string; range: string }
export interface IPRow { device: string; layer: string; iface: string; ip: string; prefix: string; purpose: string }
export interface VLANRow { id: number; name: string; subnet: string; gw: string; dhcp: string; purpose: string; layer: string }
export interface VNIRow { vni: number; vlan: string; type: string; vrf: string; irb: string; rt: string }

// ── Aggregate prefix plan ────────────────────────────────────────────────────

const SITE_USE_CASES = new Set(['wan', 'multicloud', 'aviatrix'])

export function genIPBlocks(useCase: string, totalEndpoints: number, numSites: number, devices: BOMDevice[]): IPBlock[] {
  const isDC    = useCase === 'dc' || useCase === 'multisite'
  const isGPU   = useCase === 'gpu'
  const nSpines = devices.filter(d => d.subLayer === 'spine').length
  const nLeaves = devices.filter(d => d.subLayer === 'leaf').length
  const nDist   = devices.filter(d => d.subLayer === 'distribution').length
  const nAccess = devices.filter(d => d.subLayer === 'access').length
  const totalInfra = devices.length

  const p2pTotal = isDC ? nLeaves * nSpines : nAccess + nDist

  // ── Infrastructure: taken from the generators, not invented here (AF3) ────
  // These blocks used to be an independently authored list, so the export
  // contradicted the running config on every one of them — and declared the
  // reserved loopback-overflow supernet as P2P fabric space.
  const detailFor: Record<string, string> = {
    'P2P FABRIC LINKS': `/31 per link · ${p2pTotal} links`,
    'LOOPBACKS':        `/32 per device · ${totalInfra} devices`,
    'FIREWALL HANDOFF': `/29 per switch × firewall HA cluster (switch .1, floating .2, standby .3)`,
    'TENANT / SERVER':  `${totalEndpoints || 0} endpoints across ${numSites} site(s)`,
  }
  const blocks: IPBlock[] = ADDRESS_PLAN
    .filter(r => !r.useCases || r.useCases.includes(useCase))
    .map(r => ({
      label: r.label,
      subnet: r.prefix,
      detail: detailFor[r.label] ?? r.purpose,
      range: r.purpose,
    }))

  // AQ18: site 1 uses the blocks above; every other data centre has one of its own.
  for (const [d] of siteGroups(devices)) {
    const subnet = siteBlock(d.site ?? 0)
    if (!subnet) continue
    const a = siteAggregate(d.site!)
    blocks.push({ label: `DATA CENTRE S${d.site! + 1}`, subnet, detail: `Same layout as site 1 · ${a.net}/${a.len} is announced to the other sites`, range: 'Loopbacks and VTEPs, firewall transit, perimeter, fabric links' })
  }

  // ── User/tenant segments: a PLAN, not something the generators allocate ──
  // A WAN or cloud site's user LANs are the SITE LAN / SITE GUEST blocks (AQ17).
  if (!SITE_USE_CASES.has(useCase)) blocks.push(
    { label: 'CORPORATE DATA', subnet: '10.20.0.0/22', detail: `VLAN 20 · ${totalEndpoints || 0} endpoints`, range: '10.20.0.1 – 10.20.3.254 (1022 hosts)' },
    { label: 'VOICE / UC',     subnet: '10.30.0.0/23', detail: 'VLAN 30 · IP Phones, UC', range: '10.30.0.1 – 10.30.1.254 (510 hosts)' },
    { label: 'SERVER / DMZ',   subnet: '10.50.0.0/22', detail: 'VLAN 50/60 · Physical & VM servers', range: '10.50.0.1 – 10.50.3.254 (1022 hosts)' },
    { label: 'IoT / GUEST',    subnet: '10.60.0.0/23', detail: 'VLAN 61/21 · Isolated · internet-only ACL', range: '10.60.0.1 – 10.60.1.254 (510 hosts)' },
  )

  // AN6: no separate "DC overlay" block. It declared 10.200.0.0/14 for VXLAN
  // tenant subnets while every DC config puts the tenant anycast gateway in the
  // TENANT / SERVER block (10.10.0.0/16) already exported from ADDRESS_PLAN —
  // two contradictory answers to where tenant subnets live.
  if (isGPU) {
    blocks.push({ label: 'GPU COMPUTE fabric', subnet: '192.168.100.0/22', detail: 'RoCEv2 RDMA fabric · lossless · PFC priority 3', range: '192.168.100.1 – 192.168.103.254' })
    blocks.push({ label: 'STORAGE — NVMe-oF / GPUDirect', subnet: '192.168.200.0/23', detail: 'NVMe-oF storage fabric · GPUDirect RDMA', range: '192.168.200.1 – 192.168.201.254' })
  }
  return blocks
}

// ── Per-device IP allocations ────────────────────────────────────────────────

export function genIPRows(useCase: string, devices: BOMDevice[]): IPRow[] {
  return siteGroups(devices).flatMap(g => readdressAll(fabricIPRows(useCase, g), g[0]?.site))
}

function fabricIPRows(useCase: string, devices: BOMDevice[]): IPRow[] {
  const rows: IPRow[] = []
  const spines = devices.filter(d => d.subLayer === 'spine')
  const leaves = devices.filter(d => d.subLayer === 'leaf')
  const dists  = devices.filter(d => d.subLayer === 'distribution')
  const access = devices.filter(d => d.subLayer === 'access')
  const fws    = devices.filter(d => d.subLayer === 'firewall')

  fws.forEach(d => {
    // AF3: the addresses here come from the SAME allocators the config
    // generators use. AN10: a firewall pair is one HA cluster whose inside
    // address floats between the units, so both units list the same floating
    // address (NetBox: the same IP on both members, role "vip").
    const h = firewallHandoffs(d, devices, useCase as never)[0]
    if (h) rows.push({ device: d.hostname, layer: 'Firewall', iface: 'Inside (first handoff, floating)', ip: h.fwIp, prefix: `/${FW_HANDOFF_PREFIX}`, purpose: `HA cluster floating address on the transit to ${h.peer.hostname}` })
  })

  spines.forEach((d, i) => {
    rows.push({ device: d.hostname, layer: 'Spine', iface: 'Loopback0', ip: roleIp('10.255.1.1', RoleSlot.SpineLoopback, i), prefix: '/32', purpose: `BGP Router-ID · spine ${i + 1} of ${spines.length}` })
  })

  const showLeaves = leaves.slice(0, 10)
  showLeaves.forEach((d, i) => {
    rows.push({ device: d.hostname, layer: 'Leaf', iface: 'Loopback0', ip: roleIp('10.255.2.1', RoleSlot.LeafLoopback, i), prefix: '/32', purpose: `BGP Router-ID · leaf ${i + 1} of ${leaves.length}` })
    // The two platforms model this differently and both are correct: EOS
    // shares ONE anycast VTEP across the MLAG pair, while NX-OS gives each
    // member a per-device PIP plus a pair-shared VIP (advertise-pip).
    const sharedVtep = d.vendor === 'Arista'
    rows.push({
      device: d.hostname, layer: 'Leaf', iface: 'Loopback1 (VTEP)',
      ip: roleIp('10.254.0.1', RoleSlot.Vtep, sharedVtep ? Math.floor(i / 2) : i),
      prefix: '/32',
      purpose: sharedVtep ? 'VXLAN NVE source — anycast, shared by the MLAG pair' : 'VXLAN NVE source (PIP) — the pair VIP is advertised separately',
    })
  })
  if (leaves.length > 10) {
    rows.push({ device: `… +${leaves.length - 10} more`, layer: 'Leaf', iface: '—', ip: `${roleIp('10.255.2.1', RoleSlot.LeafLoopback, 10)} – ${roleIp('10.255.2.1', RoleSlot.LeafLoopback, leaves.length - 1)}`, prefix: '/32', purpose: 'Same scheme continues' })
  }

  // AQ16: perimeter tiers, from the allocators their configs use.
  const LABEL: Record<string, string> = { 'internet-edge': 'Internet edge', 'perimeter-fw': 'Perimeter firewall', firewall: 'Firewall', 'load-balancer': 'Load balancer' }
  const shared = new Set<string>()
  for (const d of devices.filter(x => LABEL[x.subLayer])) {
    for (const v of perimeterView(d, devices, useCase as UseCase)) {
      const m = /^(\d+(?:\.\d+){3})[/:](\d+)$/.exec(v.ip)
      if (!m || shared.has(m[1])) continue
      shared.add(m[1])
      rows.push({ device: d.hostname, layer: LABEL[d.subLayer], iface: v.name, ip: m[1], prefix: v.ip.includes('/') ? `/${m[2]}` : '/32',
        purpose: d.subLayer === 'internet-edge' ? 'Router-ID' : d.subLayer === 'load-balancer' ? 'DMZ' : 'Floating address of the HA cluster' })
    }
  }
  devices.filter(d => d.subLayer === 'core').forEach((d, i, all) => {
    rows.push({ device: d.hostname, layer: 'Core', iface: 'Loopback0', ip: campusCoreLoopback(i), prefix: '/32', purpose: `Router-ID and management source · core ${i + 1} of ${all.length}` })
    const icl = coreInterconnect(d, devices)
    if (icl) rows.push({ device: d.hostname, layer: 'Core', iface: `Vlan${CORE_ICL.vlan}`, ip: icl.localIp, prefix: '/31', purpose: `Core interconnect to ${icl.peer.hostname}` })
  })
  dists.forEach((d, i) => {
    rows.push({ device: d.hostname, layer: 'Distribution', iface: 'Loopback0', ip: roleIp('10.255.3.1', RoleSlot.CampusLoopback, i), prefix: '/32', purpose: `Router-ID · device ${i + 1} of ${dists.length}` })
  })

  devices.filter(d => d.subLayer === 'wlc').slice(0, 2).forEach((d, i, all) => {
    const w = WLAN_VLANS.wlc
    if (i === 0) rows.push({ device: d.hostname, layer: 'Wireless', iface: `Vlan${w.id}`, ip: w.ip, prefix: '/24', purpose: 'Wireless management interface, shared by the HA pair' })
    if (all.length > 1) rows.push({ device: d.hostname, layer: 'Wireless', iface: `Vlan${w.id} (RMI)`, ip: w.rmi[i], prefix: '/24', purpose: `Redundancy management interface · chassis ${i + 1}` })
  })
  // AQ17: the LAN of every WAN site.
  for (const d of devices.filter(x => x.subLayer === 'wan-edge')) {
    const s = siteLan(d, devices)
    if (!s) continue
    const where = `site ${s.site + 1}`
    rows.push({ device: d.hostname, layer: 'WAN edge', iface: s.lan.routerIf, ip: s.lan.ip, prefix: '/24', purpose: `LAN · ${where}` })
    if (s.guest) rows.push({ device: d.hostname, layer: 'WAN edge', iface: s.guest.routerIf, ip: s.guest.ip, prefix: '/24', purpose: `Guest · ${where}` })
    if (s.member === 0) {
      rows.push({ device: d.hostname, layer: 'WAN edge', iface: `${s.lan.routerIf} (gateway)`, ip: s.lan.vip, prefix: '/24', purpose: `Shared LAN gateway · ${where}` })
      if (s.guest) rows.push({ device: d.hostname, layer: 'WAN edge', iface: `${s.guest.routerIf} (gateway)`, ip: s.guest.vip, prefix: '/24', purpose: `Shared guest gateway · ${where}` })
    }
    if (s.sw.vendor === 'Cisco') rows.push({ device: s.sw.hostname, layer: 'Site switch', iface: `Vlan${SITE_VLANS.lan.id}`, ip: s.lan.swIp, prefix: '/24', purpose: `Management · ${where}` })
  }
  for (const d of devices.filter(x => x.subLayer === 'wan-edge')) {
    for (const v of dciView(d, devices)) {
      rows.push({ device: d.hostname, layer: 'WAN edge', iface: v.name, ip: v.ip.split('/')[0], prefix: '/31', purpose: `Interconnect to ${v.peer}` })
    }
  }
  const showAccess = access.slice(0, 8)
  showAccess.forEach(d => {
    rows.push({ device: d.hostname, layer: 'Access', iface: 'Vlan99', ip: campusMgmtIp(d, devices), prefix: '/24', purpose: 'OOB management SVI' })
  })
  if (access.length > 8) {
    rows.push({ device: `… +${access.length - 8} more`, layer: 'Access', iface: 'Vlan99', ip: `${campusMgmtIp(access[8], devices)} – ${campusMgmtIp(access[access.length - 1], devices)}`, prefix: '/24', purpose: 'OOB management — same scheme' })
  }

  return rows
}

// ── VLAN / VNI plan ──────────────────────────────────────────────────────────

export function genVLANs(useCase: string, devices: BOMDevice[] = [], appTypes: AppType[] = []): VLANRow[] {
  // AN10: each firewall HA cluster lands on one transit VLAN per switch.
  const transit: VLANRow[] = firewallTransitPlan(devices, useCase as never).map(g => ({
    id: g.vlan, name: `FW-TRANSIT-${g.cluster + 1}`, subnet: `${g.net}/${FW_HANDOFF_PREFIX}`, gw: `${g.ip} (${g.peer.hostname})`,
    dhcp: 'Static', purpose: `Firewall HA cluster transit — floating ${g.fwIp}`, layer: 'fw',
  }))
  const core: VLANRow[] = campusCores(devices).length > 1 ? [{
    id: CORE_ICL.vlan, name: CORE_ICL.name, subnet: `${CORE_ICL.net}/31`, gw: '—', dhcp: 'Static', purpose: 'Routed link between the core switches', layer: 'mgmt',
  }] : []
  const ctl = wirelessControl(devices)
  const wireless: VLANRow[] = !ctl ? [] : [
    ...campusBlocks(devices).map(({ id }, _i, all) => ({ id: WLAN_VLANS.ap.id, name: WLAN_VLANS.ap.name, subnet: `<CHANGE-ME-${id === 1 ? 'site' : `block${id}`}-ap-subnet>`, gw: 'FHRP VIP (distribution pair)', dhcp: 'Site DHCP (controller option)', purpose: `Access points, ${ctl.label}${all.length > 1 ? ` (block ${id})` : ''}`, layer: 'access' })),
    ...(ctl.mode === 'wlc' ? [
      { id: WLAN_VLANS.corp.id, name: WLAN_VLANS.corp.name, subnet: '<CHANGE-ME-wlan-corp-subnet>', gw: 'FHRP VIP (first distribution pair)', dhcp: 'Site DHCP', purpose: 'Staff WLAN, WPA3-Enterprise', layer: 'access' },
      { id: WLAN_VLANS.guest.id, name: WLAN_VLANS.guest.name, subnet: '<CHANGE-ME-wlan-guest-subnet>', gw: 'FHRP VIP (first distribution pair)', dhcp: 'Site DHCP', purpose: 'Guest WLAN, internet only', layer: 'access' },
      { id: WLAN_VLANS.wlc.id, name: WLAN_VLANS.wlc.name, subnet: WLAN_VLANS.wlc.subnet, gw: WLAN_VLANS.wlc.vip, dhcp: 'Static', purpose: 'Wireless controller management', layer: 'mgmt' },
    ] : []),
  ]
  const V = PERIMETER_VLANS
  // One set per data centre: the ids repeat, the subnets do not (AQ18).
  const perimeter: VLANRow[] = siteGroups(devices).flatMap((g, _i, all) => {
  const has = (sub: string) => g.some(d => d.subLayer === sub)
  const rows: VLANRow[] = [
    ...(has('dmz-switch') ? [
      { id: V.outside.id, name: V.outside.name, subnet: '<CHANGE-ME-public-prefix>', gw: '<CHANGE-ME-outside-gateway> (edge router pair)', dhcp: 'Static', purpose: 'Internet edge routers to the firewall outside', layer: 'fw' },
      { id: V.dmz.id, name: V.dmz.name, subnet: V.dmz.subnet, gw: '10.96.10.1 (firewall)', dhcp: 'Static', purpose: 'Published services and load balancers', layer: 'fw' },
    ] : []),
    ...(has('perimeter-fw') ? [{ id: V.transit.id, name: V.transit.name, subnet: V.transit.subnet, gw: '10.96.20.1 (perimeter firewall)', dhcp: 'Static', purpose: 'Between the two firewall layers', layer: 'fw' }] : []),
    ...(has('oob-switch') && useCase !== 'campus' ? [{ id: OOB_VLAN.id, name: OOB_VLAN.name, subnet: '<CHANGE-ME-oob-subnet>', gw: '<CHANGE-ME-oob-gateway>', dhcp: 'ZTP reservations', purpose: 'Device management ports', layer: 'mgmt' }] : []),
  ]
  return all.length > 1 ? readdressAll(rows, g[0].site).map(r => ({ ...r, purpose: `${r.purpose} · data centre S${g[0].site! + 1}` })) : rows
  })
  return [...genVLANsBase(useCase, devices, appTypes), ...wireless, ...core, ...transit, ...perimeter]
}

function genVLANsBase(useCase: string, devices: BOMDevice[], appTypes: AppType[]): VLANRow[] {
  const isDC = useCase === 'dc' || useCase === 'multisite' || useCase === 'gpu'
  const base: VLANRow[] = [
    { id: 10,  name: 'MGMT',          subnet: '10.0.0.0/24',   gw: '10.0.0.1',   dhcp: '10.0.0.10–250',   purpose: 'Network device OOB management',  layer: 'mgmt'  },
    { id: 20,  name: 'CORP-DATA',     subnet: '10.10.0.0/22',  gw: '10.10.0.1',  dhcp: '10.10.0.10–1000', purpose: 'Corporate user endpoints',        layer: 'access'},
    { id: 21,  name: 'GUEST',         subnet: '10.11.0.0/23',  gw: '10.11.0.1',  dhcp: '10.11.0.10–500',  purpose: 'Guest / BYOD (internet only)',    layer: 'access'},
    { id: 30,  name: 'VOICE',         subnet: '10.20.0.0/23',  gw: '10.20.0.1',  dhcp: '10.20.0.10–500',  purpose: 'IP Telephony / UC',               layer: 'dist'  },
    { id: 40,  name: 'WIRELESS-CORP', subnet: '10.30.0.0/22',  gw: '10.30.0.1',  dhcp: '10.30.0.10–1000', purpose: 'Corporate SSID (802.1X)',         layer: 'access'},
    { id: 50,  name: 'SERVER-FARM',   subnet: '10.50.0.0/22',  gw: '10.50.0.1',  dhcp: 'Static only',     purpose: 'Physical & VM servers',          layer: 'dist'  },
    { id: 60,  name: 'DMZ',           subnet: '10.60.0.0/24',  gw: '10.60.0.1',  dhcp: 'Static only',     purpose: 'Internet-facing / public SVC',   layer: 'fw'    },
    { id: 99,  name: 'NATIVE-TRUNK',  subnet: '—',             gw: '—',          dhcp: '—',               purpose: 'Native VLAN on trunk links',     layer: 'mgmt'  },
  ]
  // AN6: a fabric's only switched VLAN is the tenant VLAN the leaves carry
  // into the VNI. The campus list above is not what a DC runs — it put MGMT on
  // VLAN 10, which every DC leaf uses as the tenant VLAN — and the old DC rows
  // (100 / 101 / 200) were configured nowhere.
  if (isDC) {
    const { segments, l3 } = fabricOverlay(useCase, devices, appTypes)
    return segments.map((g, i) => ({
      id: g.vlan, name: g.name, subnet: i ? '<CHANGE-ME-storage-subnet>' : '10.10.0.0/16 (tenant block)',
      gw: l3 ? `Anycast gateway (${g.gw})` : 'None generated (EXOS)', dhcp: 'Static',
      purpose: `${i ? 'Storage' : 'Tenant servers'} — L2VNI ${g.l2vni}${l3 ? `, ${TENANT_OVERLAY.vrf}` : ''}`, layer: 'leaf',
    }))
  }
  if (SITE_USE_CASES.has(useCase)) {
    // AQ17: the ids repeat at every site, the subnets do not.
    return devices.filter(d => d.subLayer === 'wan-edge').flatMap(d => {
      const s = siteLan(d, devices)
      if (!s || s.member !== 0) return []
      const { lan, guest } = SITE_VLANS
      return [
        { id: lan.id, name: lan.name, subnet: `${s.lan.net}/24`, gw: `${s.lan.vip} (router pair)`, dhcp: 'Site DHCP', purpose: `Users and switch management · site ${s.site + 1}`, layer: 'access' },
        ...(s.guest ? [{ id: guest.id, name: guest.name, subnet: `${s.guest.net}/24`, gw: `${s.guest.vip} (router pair)`, dhcp: 'Site DHCP', purpose: `Guest and IoT · site ${s.site + 1}`, layer: 'access' }] : []),
      ]
    })
  }
  // AN7: the campus VLANs every campus generator configures. This list used to
  // put MGMT on VLAN 10 — which every generator uses for user data — and
  // declare 21/40/50/60 that no campus switch creates.
  if (useCase === 'campus') {
    const { data, voice } = CAMPUS_VLANS
    // One row set per distribution block: the VLAN ids repeat, the subnets do not.
    const blocks = campusBlocks(devices)
    return blocks.flatMap(({ id, mgmt }) => {
      const p = id === 1 ? 'site' : `block${id}`
      const where = blocks.length > 1 ? ` (block ${id})` : ''
      return [
        { id: data.id,  name: data.name,  subnet: `<CHANGE-ME-${p}-data-subnet>`,  gw: 'FHRP VIP (distribution pair)', dhcp: 'Site DHCP', purpose: `User endpoints${where}`, layer: 'access' },
        { id: voice.id, name: voice.name, subnet: `<CHANGE-ME-${p}-voice-subnet>`, gw: 'FHRP VIP (distribution pair)', dhcp: 'Site DHCP', purpose: `IP telephony — configured only when the voice app type is selected${where}`, layer: 'access' },
        { id: mgmt.id,  name: mgmt.name,  subnet: mgmt.subnet, gw: mgmt.vip, dhcp: 'Static', purpose: `Switch management SVI and trunk native VLAN${where}`, layer: 'mgmt' },
      ]
    })
  }
  return base
}

/**
 * The overlay the fabric really runs, from the config engine's own constant
 * (AN6). This used to declare VNIs 100000/100001/100050/999000/999001, which no
 * generator configured — NetBox would have recorded a network that does not
 * exist.
 */
export function genVNIs(useCase: UseCase | '' = 'dc', devices: BOMDevice[] = [], appTypes: AppType[] = []): VNIRow[] {
  const t = TENANT_OVERLAY
  const { segments, l3 } = fabricOverlay(useCase, devices, appTypes)
  return [
    ...segments.map(g => ({ vni: g.l2vni, vlan: String(g.vlan), type: 'L2' as const, vrf: l3 ? t.vrf : '—', irb: l3 ? `Anycast gateway (${g.gw})` : 'None generated (EXOS)', rt: g.rt })),
    ...(l3 && segments.length ? [{ vni: t.l3vni, vlan: '—', type: 'L3 IP-VRF' as const, vrf: t.vrf, irb: 'Symmetric IRB (L3VNI)', rt: t.rtL3 }] : []),
  ]
}

// ── NetBox-importable CSV export (IPAM source-of-truth sync) ──────────────────
// NetBox bulk CSV import uses headers matching model field names. These match
// NetBox 3.x / 4.x ipam.prefix, ipam.vlan and ipam.ipaddress importers.

/** Quote a CSV cell when it contains a comma, quote or newline (RFC 4180). */
function csvCell(value: string): string {
  const v = value ?? ''
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

function csvRow(cells: string[]): string {
  return cells.map(csvCell).join(',')
}

/** True when a string is a single, importable CIDR (not a range or placeholder). */
function isCidr(s: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/.test(s.trim())
}

/**
 * NetBox `ipam.prefix` import CSV. Aggregate plan blocks become `container`
 * prefixes (they're parent supernets carved into smaller subnets); per-VLAN
 * subnets become `active` prefixes carrying their VLAN id. Prefixes are
 * de-duplicated by CIDR (first occurrence wins).
 */
export function toNetBoxPrefixCsv(blocks: IPBlock[], vlans: VLANRow[]): string {
  const header = 'prefix,status,role,vlan_vid,description'
  const seen = new Set<string>()
  const lines: string[] = []

  for (const b of blocks) {
    if (!isCidr(b.subnet) || seen.has(b.subnet)) continue
    seen.add(b.subnet)
    lines.push(csvRow([b.subnet, 'container', 'infrastructure', '', b.label]))
  }
  for (const v of vlans) {
    if (!isCidr(v.subnet) || seen.has(v.subnet)) continue
    seen.add(v.subnet)
    lines.push(csvRow([v.subnet, 'active', v.layer, String(v.id), `${v.name} — ${v.purpose}`]))
  }
  return [header, ...lines].join('\n') + '\n'
}

/** NetBox `ipam.vlan` import CSV. */
export function toNetBoxVlanCsv(vlans: VLANRow[]): string {
  const header = 'vid,name,status,description'
  const lines = vlans.map(v => csvRow([String(v.id), v.name, 'active', v.purpose]))
  return [header, ...lines].join('\n') + '\n'
}

/**
 * NetBox `ipam.ipaddress` import CSV. Summary rows (ranges / "… +N more")
 * are skipped — only concrete per-device host/loopback addresses are emitted.
 */
export function toNetBoxIpAddressCsv(rows: IPRow[]): string {
  const header = 'address,status,dns_name,description'
  const lines: string[] = []
  for (const r of rows) {
    if (r.device.startsWith('…') || /[–-]\s/.test(r.ip) || !/^\d{1,3}(\.\d{1,3}){3}$/.test(r.ip.trim())) continue
    const address = `${r.ip}${r.prefix}`
    const dns = r.device.toLowerCase()
    lines.push(csvRow([address, 'active', dns, `${r.layer} ${r.iface} — ${r.purpose}`]))
  }
  return [header, ...lines].join('\n') + '\n'
}

export interface NetBoxIpamExport {
  prefixesCsv: string
  vlansCsv: string
  ipAddressesCsv: string
}

/** Build all three NetBox IPAM CSVs from the computed design. */
export function buildNetBoxIpamExport(
  useCase: string,
  totalEndpoints: number,
  numSites: number,
  devices: BOMDevice[],
  appTypes: AppType[] = [],
): NetBoxIpamExport {
  const blocks = genIPBlocks(useCase, totalEndpoints, numSites, devices)
  const vlans  = genVLANs(useCase, devices, appTypes)
  const rows   = genIPRows(useCase, devices)
  return {
    prefixesCsv: toNetBoxPrefixCsv(blocks, vlans),
    vlansCsv: toNetBoxVlanCsv(vlans),
    ipAddressesCsv: toNetBoxIpAddressCsv(rows),
  }
}
