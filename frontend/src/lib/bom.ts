import type { AppState, BOMDevice, BudgetTier, CampusTopology, CampusWireless, PerimeterDesign, Scale, UseCase } from '@/types'
import { PRODUCTS } from './products'
import { peerLinkPorts, wlcLinks, wirelessControl, handoffPeers, leafHostPortMax, campusBlocks, campusDownlinkMax } from './configgen'
import { oobSwitchCount, perimeterPortMap } from './perimeter'
import { dciPortCount, dciPortMap } from './dci'
import { MAX_FABRIC_SITES, siteGroups } from './site-plan'
import { SITE_USER_PORTS, siteLan, sitePortMap } from './branch'

// ── Scale definitions ────────────────────────────────────────────────────────

type RoleCounts = Record<string, number>

const SCALE_DEFS: Record<Scale, Record<UseCase, RoleCounts>> = {
  small: {
    dc:         { spine: 2, leaf: 4 },
    gpu:        { spine: 2, leaf: 4 },
    campus:     { distribution: 2, access: 4 },
    wan:        { 'wan-edge': 2 },
    multisite:  { spine: 2, leaf: 4, 'wan-edge': 2 },
    multicloud: { 'cloud-transit': 1, 'cloud-gw': 2 },
    aviatrix:   { 'cloud-transit': 1, 'cloud-gw': 2 },
    oran:       { 'oran-cu': 1, 'oran-du': 2, 'oran-ru': 4, 'oran-fronthaul': 1, 'oran-midhaul': 1, 'oran-core': 1, 'oran-timing': 1 },
  },
  medium: {
    dc:         { spine: 4, leaf: 8, firewall: 2 },
    gpu:        { spine: 4, leaf: 8 },
    campus:     { distribution: 4, access: 12, firewall: 2 },
    wan:        { 'wan-edge': 4 },
    multisite:  { spine: 4, leaf: 8, 'wan-edge': 4, firewall: 2 },
    multicloud: { 'cloud-transit': 2, 'cloud-gw': 4 },
    aviatrix:   { 'cloud-transit': 2, 'cloud-gw': 4 },
    oran:       { 'oran-cu': 2, 'oran-du': 4, 'oran-ru': 12, 'oran-fronthaul': 2, 'oran-midhaul': 2, 'oran-core': 2, 'oran-timing': 1 },
  },
  large: {
    dc:         { spine: 8, leaf: 24, firewall: 4 },
    gpu:        { spine: 8, leaf: 16 },
    campus:     { distribution: 8, access: 32, firewall: 4 },
    wan:        { 'wan-edge': 8 },
    multisite:  { spine: 8, leaf: 24, 'wan-edge': 8, firewall: 4 },
    multicloud: { 'cloud-transit': 4, 'cloud-gw': 8 },
    aviatrix:   { 'cloud-transit': 4, 'cloud-gw': 8 },
    oran:       { 'oran-cu': 4, 'oran-du': 8, 'oran-ru': 32, 'oran-fronthaul': 4, 'oran-midhaul': 4, 'oran-core': 4, 'oran-timing': 2 },
  },
}

const PREFERRED_PRODUCTS: Record<UseCase, Record<string, string>> = {
  dc:         { spine: 'nxos-9336c',   leaf: 'nxos-93180yc', firewall: 'ftd4145' },
  gpu:        { spine: 'nxos-9364c',   leaf: 'nxos-9332c' },
  campus:     { core: 'cat9500-32c', distribution: 'cat9500', access: 'cat9200',  firewall: 'ftd4145', wlc: 'cat9800-40', ap: 'cw9172i' },
  wan:        { 'wan-edge': 'asr1002hx' },
  multisite:  { spine: 'nxos-9336c',   leaf: 'nxos-93180yc', 'wan-edge': 'asr1002hx', firewall: 'ftd4145' },
  // AA2: the cloud gateways are virtual appliances that terminate tunnels —
  // something on the ground has to originate them. The default on-ramp is the
  // Catalyst 8300 cEdge: 8x10G with IPsec/SD-WAN, which can actually carry a
  // Direct Connect / ExpressRoute circuit.
  multicloud: { 'cloud-transit': 'aviatrix-transit', 'cloud-gw': 'aviatrix-gw', 'wan-edge': 'cat8300-edge' },
  aviatrix:   { 'cloud-transit': 'aviatrix-transit', 'cloud-gw': 'aviatrix-gw', 'wan-edge': 'cat8300-edge' },
  oran:       { 'oran-cu': 'oran-cu', 'oran-du': 'oran-du', 'oran-ru': 'oran-ru', 'oran-fronthaul': 'oran-fronthaul-sw', 'oran-midhaul': 'oran-midhaul-rtr', 'oran-core': 'oran-core-upf', 'oran-timing': 'ptp-grandmaster' },
}

// Maps vendor → use-case → role → product ID
// Used when vendorPrefs overrides the Cisco defaults above
const VENDOR_PRODUCT_MAP: Record<string, Partial<Record<UseCase, Record<string, string>>>> = {
  'Arista': {
    dc:        { spine: 'arista-7800r3',    leaf: 'arista-7050cx3' },
    gpu:       { spine: 'arista-7800r3',    leaf: 'arista-7050cx3' },
    campus:    { core: 'arista-7050cx3', distribution: 'arista-750', access: 'arista-720xp', wlc: '', ap: 'arista-c460' },
    multisite: { spine: 'arista-7800r3',    leaf: 'arista-7050cx3' },
  },
  'Juniper': {
    dc:        { spine: 'juniper-qfx5130', leaf: 'juniper-qfx5120', firewall: 'juniper-srx4600' },
    gpu:       { spine: 'juniper-qfx5130', leaf: 'juniper-qfx5120' },
    campus:    { core: 'juniper-qfx5120-32c', distribution: 'juniper-ex4650', access: 'juniper-ex4400', wlc: '', ap: 'juniper-ap47', firewall: 'juniper-srx4600' },
    wan:       { 'wan-edge': 'juniper-mx204' },
    multisite: { spine: 'juniper-qfx5130', leaf: 'juniper-qfx5120', 'wan-edge': 'juniper-mx204', firewall: 'juniper-srx4600' },
    multicloud: { firewall: 'juniper-srx4600', 'wan-edge': 'juniper-mx204' },
    aviatrix:   { 'wan-edge': 'juniper-mx204' },
  },
  'Palo Alto': {
    dc:        { firewall: 'panos-pa5260' },
    campus:    { firewall: 'panos-pa5260' },
    multisite: { firewall: 'panos-pa5260' },
    multicloud: { firewall: 'panos-pa5260' },
  },
  'Fortinet': {
    dc:        { firewall: 'fortinet-fg2600f' },
    campus:    { firewall: 'fortinet-fg2600f', core: 'fortinet-fs3032e', distribution: 'fortinet-fst1024e', access: 'fortinet-fst148f', wlc: '', ap: 'fortinet-fap231k' },
    multisite: { firewall: 'fortinet-fg2600f' },
    multicloud: { firewall: 'fortinet-fg2600f' },
  },
  'Dell EMC': {
    dc:        { spine: 'dell-z9332f',  leaf: 'dell-s5248f' },
    gpu:       { spine: 'dell-z9332f',  leaf: 'dell-s5248f' },
    multisite: { spine: 'dell-z9332f',  leaf: 'dell-s5248f' },
  },
  'HPE Aruba': {
    campus:    { core: 'aruba-cx8325-32c', distribution: 'aruba-cx6400', access: 'aruba-cx6300', wlc: '', ap: 'aruba-ap735' },
    dc:        { spine: 'aruba-cx10000', leaf: 'aruba-cx6400' },
    multisite: { spine: 'aruba-cx10000', leaf: 'aruba-cx6400' },
  },
  'NVIDIA': {
    gpu:       { spine: 'nvidia-sn5600', leaf: 'nvidia-sn4600c' },
    dc:        { spine: 'nvidia-sn5600', leaf: 'nvidia-sn4600c' },
  },
  'Extreme Networks': {
    dc:        { spine: 'extreme-8720',  leaf: 'extreme-8520' },
    multisite: { spine: 'extreme-8720',  leaf: 'extreme-8520' },
    campus:    { core: 'extreme-8720', distribution: 'extreme-5720', access: 'extreme-5420', wlc: '', ap: 'extreme-ap5020' },
  },
  'Nokia': {
    dc:        { spine: 'nokia-srl-7250ixr', leaf: 'nokia-srl-7220d3' },
    multisite: { spine: 'nokia-srl-7250ixr', leaf: 'nokia-srl-7220d3' },
  },
}

// ── Budget tier bands & product overrides ──────────────────────────────────
// Budget bands define the MAXIMUM total BOM cost expected per tier.
// Used both for product selection (cheaper SKUs for lower tiers) and validation.

export const BUDGET_BANDS: Record<Exclude<BudgetTier, ''>, { label: string; maxUSD: number }> = {
  smb:        { label: 'SMB (< $100K)',           maxUSD: 100_000 },
  mid:        { label: 'Mid-Market ($100K–$500K)', maxUSD: 500_000 },
  enterprise: { label: 'Enterprise ($500K–$2M)',   maxUSD: 2_000_000 },
  hyperscale: { label: 'Hyperscale ($2M+)',        maxUSD: Infinity },
}

// Maps budgetTier → use-case → role → product ID.
// Layers on top of PREFERRED_PRODUCTS (Cisco defaults) to select cheaper SKUs
// for lower budget tiers. 'enterprise' and 'hyperscale' use the defaults (premium gear).
const BUDGET_TIER_PREFS: Record<string, Partial<Record<UseCase, Record<string, string>>>> = {
  smb: {
    dc:        { spine: 'nxos-3232c',  leaf: 'nxos-93108tc', firewall: 'ftd1150' },
    gpu:       { spine: 'nxos-3232c',  leaf: 'nxos-93108tc' },
    campus:    { core: 'cat9500', distribution: 'cat9300', access: 'cat9200', firewall: 'ftd1150', wlc: 'cat9800-l' },
    wan:       { 'wan-edge': 'isr4331' },
    multisite: { spine: 'nxos-3232c',  leaf: 'nxos-93108tc', 'wan-edge': 'isr4331', firewall: 'ftd1150' },
    multicloud: { 'wan-edge': 'isr4331' },
    aviatrix:   { 'wan-edge': 'isr4331' },
  },
  mid: {
    dc:        { spine: 'nxos-9336c',  leaf: 'nxos-93180yc', firewall: 'ftd1150' },
    gpu:       { spine: 'nxos-9336c',  leaf: 'nxos-93180yc' },
    campus:    { core: 'cat9500-32c', distribution: 'cat9500', access: 'cat9200', firewall: 'ftd1150' },
    wan:       { 'wan-edge': 'asr1002hx' },
    multisite: { spine: 'nxos-9336c',  leaf: 'nxos-93180yc', 'wan-edge': 'asr1002hx', firewall: 'ftd1150' },
    multicloud: { 'wan-edge': 'cat8300-edge' },
    aviatrix:   { 'wan-edge': 'cat8300-edge' },
  },
}

// Maps budgetTier × vendor → use-case → role → product ID.
// Selects cheaper vendor-specific SKUs for smb/mid tiers.
const BUDGET_VENDOR_OVERRIDES: Record<string, Record<string, Partial<Record<UseCase, Record<string, string>>>>> = {
  smb: {
    'Arista': {
      dc:        { spine: 'arista-7060x',  leaf: 'arista-7020r' },
      gpu:       { spine: 'arista-7060x',  leaf: 'arista-7020r' },
      campus:    { core: 'arista-7050cx3', distribution: 'arista-750', access: 'arista-720xp', wlc: '', ap: 'arista-c460' },
      multisite: { spine: 'arista-7060x',  leaf: 'arista-7020r' },
    },
    'Juniper': {
      dc:        { spine: 'juniper-qfx10002', leaf: 'juniper-qfx5120' },
      gpu:       { spine: 'juniper-qfx10002', leaf: 'juniper-qfx5120' },
      campus:    { core: 'juniper-qfx5120-32c', distribution: 'juniper-ex4650', access: 'juniper-ex4400', wlc: '', ap: 'juniper-ap47' },
      wan:       { 'wan-edge': 'juniper-mx204' },
      multisite: { spine: 'juniper-qfx10002', leaf: 'juniper-qfx5120', 'wan-edge': 'juniper-mx204' },
    },
    'Palo Alto': {
      dc:        { firewall: 'panos-pa3260' },
      campus:    { firewall: 'panos-pa460' },
      multisite: { firewall: 'panos-pa3260' },
    },
    'Fortinet': {
      dc:        { firewall: 'fortinet-fg600f' },
      campus:    { firewall: 'fortinet-fg100f' },
      multisite: { firewall: 'fortinet-fg600f' },
    },
    'Dell EMC': {
      dc:        { spine: 'dell-s5232f',  leaf: 'dell-n3248te' },
      gpu:       { spine: 'dell-s5232f',  leaf: 'dell-s5248f' },
      multisite: { spine: 'dell-s5232f',  leaf: 'dell-n3248te' },
    },
    'HPE Aruba': {
      campus:    { core: 'aruba-cx8325-32c', distribution: 'aruba-cx6400', access: 'aruba-cx6200', wlc: '', ap: 'aruba-ap735' },
    },
    'Nokia': {
      dc:        { spine: 'nokia-srl-7250ixr', leaf: 'nokia-srl-7220d3' },
      multisite: { spine: 'nokia-srl-7250ixr', leaf: 'nokia-srl-7220d3' },
    },
  },
  mid: {
    'Arista': {
      dc:        { spine: 'arista-7060x',  leaf: 'arista-7050cx3' },
      gpu:       { spine: 'arista-7060x',  leaf: 'arista-7050cx3' },
      campus:    { core: 'arista-7050cx3', distribution: 'arista-750', access: 'arista-720xp', wlc: '', ap: 'arista-c460' },
      multisite: { spine: 'arista-7060x',  leaf: 'arista-7050cx3' },
    },
    'Juniper': {
      dc:        { spine: 'juniper-qfx5130', leaf: 'juniper-qfx5120' },
      gpu:       { spine: 'juniper-qfx5130', leaf: 'juniper-qfx5120' },
      campus:    { core: 'juniper-qfx5120-32c', distribution: 'juniper-ex4650', access: 'juniper-ex4400', wlc: '', ap: 'juniper-ap47' },
      wan:       { 'wan-edge': 'juniper-mx204' },
      multisite: { spine: 'juniper-qfx5130', leaf: 'juniper-qfx5120', 'wan-edge': 'juniper-mx204' },
    },
    'Palo Alto': {
      dc:        { firewall: 'panos-pa3260' },
      campus:    { firewall: 'panos-pa3260' },
      multisite: { firewall: 'panos-pa3260' },
    },
    'Fortinet': {
      dc:        { firewall: 'fortinet-fg600f' },
      campus:    { firewall: 'fortinet-fg600f' },
      multisite: { firewall: 'fortinet-fg600f' },
    },
    'Dell EMC': {
      dc:        { spine: 'dell-s5232f',  leaf: 'dell-s5248f' },
      gpu:       { spine: 'dell-z9332f',  leaf: 'dell-s5248f' },
      multisite: { spine: 'dell-s5232f',  leaf: 'dell-s5248f' },
    },
    'Nokia': {
      dc:        { spine: 'nokia-srl-7250ixr', leaf: 'nokia-srl-7220d3' },
      multisite: { spine: 'nokia-srl-7250ixr', leaf: 'nokia-srl-7220d3' },
    },
  },
}

/** Build role→productId prefs by layering budgetTier and vendorPrefs on top of Cisco defaults. */
function resolvePrefs(useCase: UseCase, vendorPrefs: string[], budgetTier?: BudgetTier): Record<string, string> {
  const base = { ...(PREFERRED_PRODUCTS[useCase] ?? PREFERRED_PRODUCTS.dc) }

  // Layer 1: budget tier overrides (Cisco defaults → cheaper Cisco SKUs)
  const tier = budgetTier || ''
  if (tier && tier !== 'enterprise' && tier !== 'hyperscale') {
    const tierMap = BUDGET_TIER_PREFS[tier]
    if (tierMap) {
      const ucMap = tierMap[useCase]
      if (ucMap) {
        for (const [role, prodId] of Object.entries(ucMap)) {
          base[role] = prodId
        }
      }
    }
  }

  // Layer 2: vendor overrides (may override budget tier selections)
  for (const vendor of vendorPrefs) {
    // First try budget-aware vendor overrides
    if (tier && tier !== 'enterprise' && tier !== 'hyperscale') {
      const budgetVendor = BUDGET_VENDOR_OVERRIDES[tier]?.[vendor]
      if (budgetVendor) {
        const ucMap = budgetVendor[useCase]
        if (ucMap) {
          for (const [role, prodId] of Object.entries(ucMap)) base[role] = prodId
          continue
        }
      }
    }
    // Fall back to standard vendor overrides
    const vendorMap = VENDOR_PRODUCT_MAP[vendor]
    if (!vendorMap) continue
    const ucMap = vendorMap[useCase]
    if (!ucMap) continue
    for (const [role, prodId] of Object.entries(ucMap)) {
      base[role] = prodId
    }
  }

  return base
}

// ── Role codes for hostnames ─────────────────────────────────────────────────

const ROLE_CODE: Record<string, string> = {
  spine:              'SPINE',
  leaf:               'LEAF',
  distribution:       'DIST',
  access:             'ACC',
  'wan-edge':         'WAN',
  'sdwan-controller': 'SDCTL',
  firewall:           'FW',
  'cloud-gw':         'CGW',
  'cloud-transit':    'CTGW',
  core:               'CORE',
  wlc:                'WLC',
  ap:                 'AP',
  'oran-cu':          'OCU',
  'oran-du':          'ODU',
  'oran-ru':          'ORU',
  'oran-fronthaul':   'OFH',
  'oran-midhaul':     'OMH',
  'oran-core':        'OC5G',
  'oran-timing':      'OPTM',
  'gpu-compute':      'GPU',
  'internet-edge':    'INET',
  'perimeter-fw':     'PFW',
  'dmz-switch':       'DMZ',
  'load-balancer':    'LB',
  'oob-switch':       'OOB',
  'site-switch':      'SW',
}

export const GPUS_PER_SERVER = 8

/** Bijective base-26 column label: 0→A … 25→Z, 26→AA, 27→AB … (no overflow). */
export function alphaLabel(n: number): string {
  let s = ''
  let x = n + 1
  while (x > 0) {
    const rem = (x - 1) % 26
    s = String.fromCharCode(65 + rem) + s
    x = Math.floor((x - 1) / 26)
  }
  return s
}

function rackLabel(idx: number): string {
  return alphaLabel(Math.floor(idx / 2))
}

const SEQUENTIAL_ROLES = new Set(['gpu-compute', 'ap'])

export function generateHostnames(devices: BOMDevice[], siteCode: string): BOMDevice[] {
  // A multisite design marks the data centre after the site code: IAD-S2-….
  const [, code5, dc = ''] = /^(.*?)(-S\d+)?$/.exec((siteCode || 'SITE').toUpperCase())!
  const site = code5.slice(0, 5) + dc
  const counters: Record<string, number> = {}

  return devices.map(dev => {
    const code = ROLE_CODE[dev.subLayer] ?? dev.subLayer.toUpperCase().slice(0, 4)
    if (!counters[code]) counters[code] = 0
    const idx = counters[code]++
    if (SEQUENTIAL_ROLES.has(dev.subLayer)) {
      const num = String(idx + 1).padStart(3, '0')
      return { ...dev, hostname: `${site}-${code}-${num}` }
    }
    const rack = rackLabel(idx)
    const num = String((idx % 2) + 1).padStart(2, '0')
    return { ...dev, hostname: `${site}-${code}-${rack}${num}` }
  })
}

/** Planning density for the AP count; a site survey sets the real one. */
const ENDPOINTS_PER_AP = 30

/** Below this many endpoints one distribution pair doubles as the core. */
const COLLAPSED_CORE_MAX_ENDPOINTS = 200

/**
 * Whether a campus gets its own core pair (AQ14). The Step 2 choice wins;
 * otherwise it is three-tier unless the site is small enough to collapse. More
 * than one distribution pair needs a core whatever the size: nothing else
 * joins the pairs but the firewalls.
 */
export function campusHasCore(d: { topology?: CampusTopology; budgetTier?: BudgetTier; scale: Scale; endpoints: number; distribution: number }): boolean {
  if (d.topology === 'three-tier') return true
  if (d.topology === 'collapsed') return false
  if (d.distribution > 2) return true
  if (d.budgetTier === 'smb') return false
  return d.endpoints > 0 ? d.endpoints >= COLLAPSED_CORE_MAX_ENDPOINTS : d.scale !== 'small'
}

// ── Device list builder ───────────────────────────────────────────────────────

type DeviceListState = Pick<AppState, 'useCase' | 'scale' | 'siteCode'> & {
  totalEndpoints?: number
  bandwidthPerServer?: string
  oversubscription?: number
  vendorPrefs?: string[]
  trafficPattern?: string
  firewallModel?: string
  campusTopology?: CampusTopology
  perimeterDesign?: PerimeterDesign
  campusWireless?: CampusWireless
  overlayProtocols?: string[]
  numSites?: number
  cloudProviders?: string[]
  budgetTier?: BudgetTier
}

/** Address blocks for 32 sites (see `lib/site-plan.ts`). */
const siteCountOf = (n: number | undefined) => Math.min(MAX_FABRIC_SITES, Math.max(2, n ?? 1))

/**
 * A multisite design is one complete data centre per site (AQ18): its own
 * fabric, perimeter, router pair and out-of-band switch. It used to be a single
 * fabric with a router pair beside it, whatever the site count. Endpoints are
 * split evenly; SD-WAN controllers are shared, so only the first site has them.
 */
export function buildDeviceList(state: DeviceListState): BOMDevice[] {
  if (state.useCase !== 'multisite') return buildFabricDevices(state)
  const n = siteCountOf(state.numSites)
  const perSite = Math.ceil((state.totalEndpoints ?? 0) / n)
  return Array.from({ length: n }, (_, site) => buildFabricDevices({ ...state, totalEndpoints: perSite, siteCode: `${(state.siteCode || 'DC').toUpperCase()}-S${site + 1}` })
    .filter(d => site === 0 || d.subLayer !== 'sdwan-controller')
    .map(d => ({ ...d, site, id: `${d.id}-s${site + 1}` }))).flat()
}

function buildFabricDevices(state: DeviceListState): BOMDevice[] {
  const useCase = (state.useCase || 'dc') as UseCase
  const scale = (state.scale || 'small') as Scale
  const budgetTier = state.budgetTier || ''

  const prefs = resolvePrefs(useCase, state.vendorPrefs ?? [], budgetTier)

  // Firewall needed when: medium/large scale OR intent explicitly includes N-S traffic
  const nsTraffic = state.trafficPattern === 'ns' || state.trafficPattern === 'both'
  const fwAllowed = prefs['firewall'] && state.firewallModel !== 'none'
  // These designs always have a perimeter, as in the original design engine: the
  // wizard exposes no scale control, so their default had no firewall (AQ14).
  const needFirewall = fwAllowed && (scale !== 'small' || nsTraffic || ['campus', 'dc', 'multisite'].includes(useCase))

  const perimeter = perimeterTiers({ design: state.perimeterDesign, useCase, budgetTier, scale, endpoints: state.totalEndpoints ?? 0, firewall: Boolean(needFirewall) })

  const withWireless = useCase === 'campus' && state.campusWireless !== 'none' && !!prefs.ap
  const wirelessAps = (endpoints: number) => withWireless ? Math.max(2, Math.ceil(endpoints / ENDPOINTS_PER_AP)) : 0

  // Port-math: derive device counts from topology inputs when totalEndpoints > 0
  let scaleDef: RoleCounts
  let computedLeafUplinks: number | undefined
  const endpointCount = state.totalEndpoints ?? 0
  const bwGbps = parseInt(state.bandwidthPerServer ?? '25') || 25
  const oversub = Math.max(1, state.oversubscription ?? 3)
  const numSites = Math.max(1, state.numSites ?? 1)

  // Helper: compute spine-leaf Clos from endpoint count and SKU specs
  function computeSpineLeaf(leafProdId: string | undefined, spineProdId: string | undefined): RoleCounts | null {
    const leafSku = leafProdId ? PRODUCTS.find(p => p.id === leafProdId) : undefined
    const spineSku = spineProdId ? PRODUCTS.find(p => p.id === spineProdId) : undefined
    if (!leafSku || !spineSku) return null

    const downlinkPorts = Math.max(1, leafSku.ports - (leafSku.uplinks || 0))
    const rawLeaves = Math.ceil(endpointCount / downlinkPorts)
    const leafCount = rawLeaves % 2 === 0 ? rawLeaves : rawLeaves + 1

    const serverCapacityPerLeaf = downlinkPorts * bwGbps
    const spinePortSpeed = Math.max(1, parseInt(spineSku.speed) || 100)
    const rawUplinksNeeded = Math.max(1, Math.ceil(serverCapacityPerLeaf / oversub / spinePortSpeed))

    // A leaf can physically home to at most `leafSku.uplinks` spines, and needs
    // at least 2 for redundancy. Capping here prevents an absurd spine count
    // when a 1:1 non-blocking target demands more uplinks than the SKU has
    // ports (512 GPUs @400G/1:1 once produced 56 spines from an 8-uplink
    // leaf); validateBOM warns about the resulting oversubscription.
    const maxUplinks = Math.max(2, leafSku.uplinks || rawUplinksNeeded)
    const uplinksPerLeaf = Math.min(Math.max(2, rawUplinksNeeded), maxUplinks)

    // The spine tier must (a) give every leaf uplink a distinct spine when
    // possible (spineCount ≥ uplinksPerLeaf) and (b) supply enough total ports
    // to terminate every leaf uplink (leafCount × uplinksPerLeaf) — the old
    // ceil(leafCount / spinePorts) fan-out under-built the spine tier (e.g.
    // 48 leaves × 4 uplinks = 192 links on 4×36 = 144 spine ports).
    const spinesByPortSupply = Math.ceil((leafCount * uplinksPerLeaf) / spineSku.ports)
    const spineCount = Math.max(uplinksPerLeaf, spinesByPortSupply, 2)

    computedLeafUplinks = uplinksPerLeaf
    return { spine: spineCount, leaf: leafCount }
  }

  if (endpointCount > 0) {
    if (useCase === 'dc' || useCase === 'gpu') {
      const clos = computeSpineLeaf(prefs['leaf'], prefs['spine'])
      if (clos) {
        scaleDef = { ...clos }
        if (needFirewall) scaleDef['firewall'] = clos.spine <= 4 ? 2 : 4
      } else {
        scaleDef = (SCALE_DEFS[scale] ?? SCALE_DEFS.small)[useCase] ?? SCALE_DEFS.small.dc
        if (needFirewall && !scaleDef['firewall']) scaleDef = { ...scaleDef, firewall: 2 }
      }

    } else if (useCase === 'campus') {
      const accessProdId = prefs['access']
      const accessSku = accessProdId ? PRODUCTS.find(p => p.id === accessProdId) : undefined
      const accessPorts = Math.max(1, (accessSku?.ports ?? 48) - (accessSku?.uplinks ?? 4))

      // Every access point takes a PoE port on an access switch (AQ15).
      const rawAccess = Math.ceil((endpointCount + wirelessAps(endpointCount)) / accessPorts)
      const accessCount = rawAccess % 2 === 0 ? rawAccess : rawAccess + 1

      const distProdId = prefs['distribution']
      const distSku = distProdId ? PRODUCTS.find(p => p.id === distProdId) : undefined
      const distDownlinks = Math.max(1, (distSku?.ports ?? 48) - (distSku?.uplinks ?? 4))
      // Each access switch takes a port on BOTH members of its pair, so one
      // pair serves as many access switches as one member has downlinks (AQ13).
      const distCount = 2 * Math.max(1, Math.ceil(accessCount / distDownlinks))

      scaleDef = { distribution: distCount, access: accessCount }
      if (needFirewall) scaleDef['firewall'] = distCount <= 4 ? 2 : 4

    } else if (useCase === 'wan') {
      // A site is a router pair, so the site count decides the router count
      // (AA3). Endpoints used to add pairs too, and every extra pair became
      // another SD-WAN site: 4 sites with 10,000 users were built as 13.
      const wanCount = numSites * 2
      scaleDef = { 'wan-edge': wanCount }

    } else if (useCase === 'multisite') {
      const clos = computeSpineLeaf(prefs['leaf'], prefs['spine'])
      if (clos) {
        // One site of the design; buildDeviceList repeats it (AQ18).
        scaleDef = { ...clos, 'wan-edge': 2 }
        if (needFirewall) scaleDef['firewall'] = clos.spine <= 4 ? 2 : 4
      } else {
        scaleDef = { ...(SCALE_DEFS[scale] ?? SCALE_DEFS.small).multisite, 'wan-edge': 2 }
        if (needFirewall && !scaleDef['firewall']) scaleDef = { ...scaleDef, firewall: 2 }
      }

    } else if (useCase === 'oran') {
      // O-RAN: endpoints = radio units (antennas/cells)
      const ruCount = Math.max(1, endpointCount)
      // Each DU serves ~3 RUs, each CU serves ~4 DUs
      const duCount = Math.max(1, Math.ceil(ruCount / 3))
      const cuCount = Math.max(1, Math.ceil(duCount / 4))
      // Fronthaul switches: each switch ports ~12 RUs (using downlink ports)
      const fhProdId = prefs['oran-fronthaul']
      const fhSku = fhProdId ? PRODUCTS.find(p => p.id === fhProdId) : undefined
      const fhDownlinks = Math.max(1, (fhSku?.ports ?? 48) - (fhSku?.uplinks ?? 6))
      const rawFh = Math.ceil(ruCount / fhDownlinks)
      const fhCount = rawFh % 2 === 0 ? rawFh : rawFh + 1
      // Midhaul routers: aggregate fronthaul switches
      const mhProdId = prefs['oran-midhaul']
      const mhSku = mhProdId ? PRODUCTS.find(p => p.id === mhProdId) : undefined
      const mhDownlinks = Math.max(1, (mhSku?.ports ?? 20) - (mhSku?.uplinks ?? 4))
      const rawMh = Math.max(1, Math.ceil(fhCount / mhDownlinks))
      const mhCount = rawMh % 2 === 0 ? rawMh : rawMh + 1
      scaleDef = {
        'oran-cu': cuCount, 'oran-du': duCount, 'oran-ru': ruCount,
        'oran-fronthaul': fhCount, 'oran-midhaul': mhCount,
        'oran-core': Math.max(1, cuCount), 'oran-timing': Math.max(1, Math.ceil(ruCount / 32)),
      }

    } else if (useCase === 'multicloud' || useCase === 'aviatrix') {
      // Cloud virtual appliances: transit gateways per site, spoke gateways per endpoint group
      const transitCount = Math.max(1, numSites)
      const gwCount = Math.max(2, state.cloudProviders?.length ?? 0, Math.ceil(endpointCount / 500))
      // AA2: a multicloud design used to contain ONLY cloud gateways and
      // transit VPCs, so its endpoints had nothing on the ground to attach to
      // and the tunnels had no on-premises termination. Each site gets an edge
      // PAIR — the on-ramp that terminates the Direct Connect / ExpressRoute
      // circuit or the IPsec tunnel, with a second router so a single failure
      // does not take the site off the cloud.
      scaleDef = {
        'cloud-transit': transitCount,
        'cloud-gw': gwCount,
        'wan-edge': Math.max(1, numSites) * 2,
      }

    } else {
      scaleDef = (SCALE_DEFS[scale] ?? SCALE_DEFS.small)[useCase] ?? SCALE_DEFS.small.dc
      if (needFirewall && !scaleDef['firewall']) scaleDef = { ...scaleDef, firewall: 2 }
    }
  } else {
    scaleDef = (SCALE_DEFS[scale] ?? SCALE_DEFS.small)[useCase] ?? SCALE_DEFS.small.dc
    if (needFirewall && !scaleDef['firewall']) scaleDef = { ...scaleDef, firewall: 2 }
  }

  if (useCase === 'campus' && campusHasCore({ topology: state.campusTopology, budgetTier, scale, endpoints: endpointCount, distribution: scaleDef.distribution ?? 0 })) {
    scaleDef = { core: 2, ...scaleDef }
  }
  if (withWireless) {
    const aps = endpointCount > 0 ? wirelessAps(endpointCount) : 2 * (scaleDef.access ?? 0)
    // No controller in the BOM where the vendor runs it in its cloud or on the
    // firewall; `''` in the preference map says so.
    scaleDef = { ...scaleDef, ...(prefs.wlc ? { wlc: 2 } : {}), ap: aps }
  }

  // AQ17: a WAN or multicloud site is a router pair with a switch pair behind it.
  if (SITE_USE_CASES.has(useCase)) {
    const routers = scaleDef['wan-edge'] ?? 2 * (scaleDef['cloud-transit'] ?? 1)
    scaleDef = { ...scaleDef, 'wan-edge': routers, 'site-switch': routers }
    prefs['site-switch'] = serviceSku('site-switch', state.vendorPrefs ?? [])
  }

  if (Object.keys(perimeter).length) {
    // Two firewall layers: one internal pair, so the perimeter pair has one
    // stateful next hop and return traffic cannot land on another cluster.
    scaleDef = { ...scaleDef, ...(perimeter['perimeter-fw'] ? { firewall: 2 } : {}), ...perimeter }
    Object.assign(prefs, perimeterProducts(prefs, state.vendorPrefs ?? []))
  }

  const devices: BOMDevice[] = []
  let globalIdx = 0

  for (const [role, qty] of Object.entries(scaleDef)) {
    const prodId = prefs[role]
    const product = prodId
      ? PRODUCTS.find(p => p.id === prodId)
      : PRODUCTS.find(p => p.subLayer === role && p.useCases.includes(useCase))

    if (!product) continue

    for (let i = 0; i < qty; i++) {
      // The SLOT decides the tier, not the SKU's catalogue role (AM5): the
      // CX 6400 is catalogued as `distribution` but fills the DC `leaf` slot,
      // and taking product.subLayer made every Aruba DC leaf a distribution
      // switch — invisible to fabric links, VTEPs and the border-leaf handoff.
      const actualUplinks = (role === 'leaf' && computedLeafUplinks !== undefined)
        ? computedLeafUplinks
        : product.uplinks
      devices.push({
        id: `${product.id}-${++globalIdx}`,
        hostname: '',
        role,
        subLayer: role,
        model: product.model,
        vendor: product.vendor,
        count: 1,
        unitPrice: product.priceUSD,
        totalPrice: product.priceUSD,
        speed: product.speed,
        ports: product.ports,
        uplinks: actualUplinks,
        uplinkStart: product.uplinkStart,
        uplinkSpeed: product.uplinkSpeed,
        portIf: product.portIf,
        uplinkIf: product.uplinkIf,
        rackUnits: product.rackUnits,
        rackUnitsNote: product.rackUnitsNote,
        features: product.features,
      })
    }
  }

  // GPU compute server injection: derive server count from GPU endpoint count
  if (useCase === 'gpu' && endpointCount > 0) {
    const gpuServerProd = PRODUCTS.find(p => p.id === 'gpu-server-4u')
    if (gpuServerProd) {
      const numServers = Math.ceil(endpointCount / GPUS_PER_SERVER)
      for (let i = 0; i < numServers; i++) {
        devices.push({
          id: `gpu-server-4u-${++globalIdx}`,
          hostname: '',
          role: 'gpu-compute',
          subLayer: gpuServerProd.subLayer,
          model: gpuServerProd.model,
          vendor: gpuServerProd.vendor,
          count: 1,
          unitPrice: gpuServerProd.priceUSD,
          totalPrice: gpuServerProd.priceUSD,
          speed: gpuServerProd.speed,
          ports: gpuServerProd.ports,
          uplinks: gpuServerProd.uplinks,
          features: gpuServerProd.features,
        })
      }
    }
  }

  // SD-WAN controller injection: when overlay includes SD-WAN and use case is
  // WAN / multisite / multicloud, add vManage (1) + vSmart (2 HA) + vBond (2 HA)
  const hasSdWan = (state.overlayProtocols ?? []).some(
    o => o.toLowerCase().includes('sd-wan') || o.toLowerCase().includes('sdwan'),
  )
  if (hasSdWan && (useCase === 'wan' || useCase === 'multisite' || useCase === 'multicloud')) {
    const ctrlDefs: Array<{ id: string; qty: number }> = [
      { id: 'sdwan-vmanage', qty: 1 },
      { id: 'sdwan-vsmart',  qty: 2 },
      { id: 'sdwan-vbond',   qty: 2 },
    ]
    for (const def of ctrlDefs) {
      const product = PRODUCTS.find(p => p.id === def.id)
      if (!product) continue
      for (let i = 0; i < def.qty; i++) {
        devices.push({
          id: `${product.id}-${++globalIdx}`,
          hostname: '',
          role: 'sdwan-controller',
          subLayer: product.subLayer,
          model: product.model,
          vendor: product.vendor,
          count: 1,
          unitPrice: product.priceUSD,
          totalPrice: product.priceUSD,
          speed: product.speed,
          ports: product.ports,
          uplinks: product.uplinks,
          uplinkStart: product.uplinkStart,
          uplinkSpeed: product.uplinkSpeed,
          portIf: product.portIf,
          uplinkIf: product.uplinkIf,
          rackUnits: product.rackUnits,
          rackUnitsNote: product.rackUnitsNote,
          features: product.features,
        })
      }
    }
    // Swap traditional WAN edges to Catalyst 8300 cEdge for SD-WAN.
    // Purpose-built SD-WAN edges have AppQoE/DPI; traditional routers (ASR 1002-HX)
    // may list "SD-WAN" as a supported mode but are not native cEdge/vEdge platforms.
    const cat8300 = PRODUCTS.find(p => p.id === 'cat8300-edge')
    if (cat8300) {
      for (let d = 0; d < devices.length; d++) {
        if (devices[d].subLayer === 'wan-edge' && !devices[d].features.includes('AppQoE')) {
          devices[d] = {
            ...devices[d],
            id: `cat8300-edge-${d + 100}`,
            model: cat8300.model,
            unitPrice: cat8300.priceUSD,
            totalPrice: cat8300.priceUSD,
            speed: cat8300.speed,
            ports: cat8300.ports,
            uplinks: cat8300.uplinks,
            features: cat8300.features,
          }
        }
      }
    }
  }

  // Out-of-band management: one port per device that has a management port.
  if (OOB_USE_CASES.has(useCase) && budgetTier !== 'smb') {
    const product = PRODUCTS.find(p => p.id === serviceSku('oob-switch', state.vendorPrefs ?? []))!
    // Non-Cisco switches manage themselves through their own port, so the
    // count is taken with the switches included.
    for (let have = 0, need = oobSwitchCount(devices); have < need; need = oobSwitchCount(devices)) {
      devices.push(deviceOf(product, 'oob-switch', ++globalIdx))
      have++
    }
  }

  return generateHostnames(devices, state.siteCode)
}

const OOB_USE_CASES = new Set<UseCase>(['dc', 'gpu', 'campus', 'multisite'])
const SITE_USE_CASES = new Set<UseCase>(['wan', 'multicloud', 'aviatrix'])
const PERIMETER_USE_CASES = new Set<UseCase>(['dc', 'campus', 'multisite'])

/**
 * Which perimeter tiers a design has (AQ16). Every firewalled data centre and
 * campus gets an internet edge. A data centre also gets the DMZ between two
 * firewall layers, as the original design engine drew it, unless it is small.
 * On the SMB budget the firewalls take the ISP circuits directly.
 */
export function perimeterTiers(d: { design?: PerimeterDesign; useCase: UseCase; budgetTier: BudgetTier; scale: Scale; endpoints: number; firewall: boolean }): RoleCounts {
  if (!PERIMETER_USE_CASES.has(d.useCase) || !d.firewall) return {}
  if (d.budgetTier === 'smb' && d.design !== 'dmz') return {}
  const large = d.endpoints > 0 ? d.endpoints >= COLLAPSED_CORE_MAX_ENDPOINTS : d.scale !== 'small'
  const dmz = d.design === 'dmz' || (!d.design && d.useCase !== 'campus' && large)
  return {
    'internet-edge': 2, 'dmz-switch': 2,
    ...(dmz ? { 'perimeter-fw': 2, 'load-balancer': 2 } : {}),
  }
}

/** Perimeter SKU by vendor preference; vendors without one get Catalyst. */
const SERVICE_SKUS: Record<string, Record<string, string>> = {
  'internet-edge': { Juniper: 'juniper-mx204' },
  'dmz-switch':    { Arista: 'arista-7050sx3', Juniper: 'juniper-ex4650', 'HPE Aruba': 'aruba-cx8325-48y', 'Extreme Networks': 'extreme-5720' },
  'site-switch':   { Arista: 'arista-720xp', Juniper: 'juniper-ex4400', 'HPE Aruba': 'aruba-cx6300', 'Extreme Networks': 'extreme-5420' },
  'oob-switch':    { Arista: 'arista-7010t', Juniper: 'juniper-ex4400', 'HPE Aruba': 'aruba-cx6300', 'Extreme Networks': 'extreme-5420' },
}
const SERVICE_DEFAULT: Record<string, string> = { 'internet-edge': 'c8300-inet', 'dmz-switch': 'cat9300x-24y', 'oob-switch': 'cat9200l-oob', 'site-switch': 'cat9200' }

function serviceSku(role: string, vendorPrefs: string[]): string {
  // The last preference wins, as in resolvePrefs.
  const v = [...vendorPrefs].reverse().find(x => SERVICE_SKUS[role][x])
  return v ? SERVICE_SKUS[role][v] : SERVICE_DEFAULT[role]
}

function perimeterProducts(prefs: Record<string, string>, vendorPrefs: string[]): Record<string, string> {
  return {
    'internet-edge': serviceSku('internet-edge', vendorPrefs), 'dmz-switch': serviceSku('dmz-switch', vendorPrefs),
    'perimeter-fw': prefs.firewall, 'load-balancer': 'f5-r5600',
  }
}

function deviceOf(product: (typeof PRODUCTS)[number], role: string, n: number): BOMDevice {
  return {
    id: `${product.id}-${n}`, hostname: '', role, subLayer: role, model: product.model, vendor: product.vendor,
    count: 1, unitPrice: product.priceUSD, totalPrice: product.priceUSD,
    speed: product.speed, ports: product.ports, uplinks: product.uplinks, uplinkStart: product.uplinkStart,
    uplinkSpeed: product.uplinkSpeed, portIf: product.portIf, uplinkIf: product.uplinkIf,
    rackUnits: product.rackUnits, rackUnitsNote: product.rackUnitsNote, features: product.features,
  }
}

// ── BOM summary ───────────────────────────────────────────────────────────────

export interface BOMSummaryRow {
  model: string
  vendor: string
  subLayer: string
  unitCost: number
  qty: number
  totalCost: number
  speed: string
  ports: number
  uplinks: number
  features: string[]
  detail: string
}

export function buildBOM(state: Pick<AppState, 'useCase' | 'scale' | 'siteCode'> & {
  totalEndpoints?: number
  bandwidthPerServer?: string
  oversubscription?: number
  vendorPrefs?: string[]
  trafficPattern?: string
  firewallModel?: string
  campusTopology?: CampusTopology
  perimeterDesign?: PerimeterDesign
  campusWireless?: CampusWireless
  overlayProtocols?: string[]
  numSites?: number
  cloudProviders?: string[]
  budgetTier?: BudgetTier
}): {
  devices: BOMDevice[]
  summary: Record<string, BOMSummaryRow>
  grandTotal: number
} {
  const devices = buildDeviceList(state)
  const summary: Record<string, BOMSummaryRow> = {}

  for (const dev of devices) {
    if (!summary[dev.model]) {
      const product = PRODUCTS.find(p => p.model === dev.model)
      summary[dev.model] = {
        model: dev.model,
        vendor: dev.vendor,
        subLayer: dev.subLayer,
        unitCost: dev.unitPrice,
        qty: 0,
        totalCost: 0,
        speed: dev.speed,
        ports: dev.ports,
        uplinks: dev.uplinks ?? (product?.uplinks ?? 0),
        features: dev.features,
        detail: product?.detail ?? '',
      }
    }
    summary[dev.model].qty++
    summary[dev.model].totalCost += dev.unitPrice
  }

  const grandTotal = Object.values(summary).reduce((s, r) => s + r.totalCost, 0)
  return { devices, summary, grandTotal }
}

export { SCALE_DEFS }

// ── 3-Year TCO model (G-A13) ───────────────────────────────────────────────────
// Layers a Total-Cost-of-Ownership model on top of the existing BOM (capex).
// Purely additive — does NOT change device-count or capex math. Capex equals
// the same `grandTotal` the BOM already computes (sum of device prices).

/** Configurable TCO rates. Each default documents the assumption behind it. */
export interface TCOOpts {
  /** Blended utility electricity price. Default $0.12/kWh — US commercial avg. */
  energyCostPerKwh: number
  /** Power Usage Effectiveness — facility power ÷ IT power. Default 1.5
   *  (typical enterprise DC cooling/distribution overhead; hyperscale ≈1.1). */
  pue: number
  /** Annual support/maintenance contract as a fraction of hardware capex.
   *  Default 0.15 (15%/yr — SmartNet/TAC/eos-style vendor support). */
  supportRatePerYear: number
  /** Colocation / rack-space rent per rack-unit per month. Default $150/RU/mo. */
  rackCostPerRuMonth: number
  /** Number of years to model. Default 3. */
  years: number
  /** Fallback power draw (W) when a device model is not found in PRODUCTS. */
  defaultPowerW: number
}

export const DEFAULT_TCO_OPTS: TCOOpts = {
  energyCostPerKwh: 0.12,
  pue: 1.5,
  supportRatePerYear: 0.15,
  rackCostPerRuMonth: 150,
  years: 3,
  defaultPowerW: 400,
}

/** Per-role fallback power draw (W) when a model has no powerW in PRODUCTS. */
const ROLE_DEFAULT_POWER_W: Record<string, number> = {
  spine: 800,
  core: 800,
  leaf: 480,
  distribution: 600,
  access: 400,
  'wan-edge': 300,
  'sdwan-controller': 300,
  firewall: 800,
  'perimeter-fw': 800,
  'internet-edge': 300,
  'dmz-switch': 400,
  'load-balancer': 450,
  'oob-switch': 150,
  'site-switch': 400,
  wlc: 400,
  ap: 25,
  'cloud-gw': 0,
  'cloud-transit': 0,
  'oran-cu': 800,
  'oran-du': 600,
  'oran-ru': 350,
  'oran-fronthaul': 480,
  'oran-midhaul': 600,
  'oran-core': 1000,
  'oran-timing': 50,
  'gpu-compute': 6500,
}

/** Role default, used only when the SKU has no datasheet height. */
function rackUnitsFor(subLayer: string): number {
  switch (subLayer) {
    case 'spine':
    case 'core':
    case 'wan-edge':
    case 'sdwan-controller':
      return 2
    case 'firewall':
      return 1
    case 'cloud-gw':
    case 'cloud-transit':
      return 0 // cloud-native — no physical RU
    case 'oran-cu':
    case 'oran-du':
    case 'oran-core':
      return 2 // COTS servers — 2RU
    case 'ap': // ceiling-mounted
    case 'oran-ru':
      return 0 // mast-mounted radio — not racked
    case 'oran-timing':
      return 1 // PTP grandmaster — a 1RU rack appliance
    case 'oran-midhaul':
      return 2
    case 'gpu-compute':
      return 4
    default:
      return 1 // leaf / distribution / access — 1RU ToR/fixed
  }
}

/**
 * Rack units a device occupies (AQ5). The datasheet height from the catalogue
 * wins; the role default applies only where the SKU does not state one — a
 * modular chassis family, a VM, or a hand-built device. TCO and the rack
 * elevation both read this, so the footprint they report cannot disagree.
 */
export function deviceRackUnits(dev: Pick<BOMDevice, 'subLayer'> & { rackUnits?: number }): number {
  return dev.rackUnits ?? rackUnitsFor(dev.subLayer)
}

/** True when a device's height is the role default rather than its datasheet. */
export function rackUnitsAssumed(dev: Pick<BOMDevice, 'subLayer'> & { rackUnits?: number }): boolean {
  return dev.rackUnits === undefined && rackUnitsFor(dev.subLayer) > 0
}

/**
 * Power draw (W) for one device — the single answer to that question (AF2).
 *
 * There were three: this one, an inline `PRODUCTS.find(...)?.powerW ?? 500` in
 * `validateBOM`, and a `ROLE_POWER[subLayer] ?? 400` table inside
 * `RackElevation` that ignored the catalogue entirely. Three lookups, three
 * different fallbacks, three different totals for the same design — and the
 * rack layout, which decides how many cabinets you need, used the least
 * accurate of them.
 */
export function devicePowerW(dev: BOMDevice, defaultPowerW = 500): number {
  const idBase = (dev.id ?? '').replace(/-\d+$/, '')
  const product = PRODUCTS.find(p => p.model === dev.model || (!!idBase && p.id === idBase))
  if (product && typeof product.powerW === 'number') return product.powerW
  return ROLE_DEFAULT_POWER_W[dev.subLayer] ?? defaultPowerW
}

export interface TCOYear {
  year: number
  power: number
  support: number
  rackspace: number
  total: number
}

export interface TCOModel {
  /** Hardware capex — sum of device prices (matches BOM grandTotal). */
  capex: number
  /** Total power cost over the modeled period. */
  power: number
  /** Total support/maintenance cost over the modeled period. */
  support: number
  /** Total rack/colo cost over the modeled period. */
  rackspace: number
  /** Total opex over the modeled period (power + support + rackspace). */
  opex: number
  /** Grand total: capex + opex over the modeled period. */
  total: number
  /** Annual opex (single year) — convenience breakdown. */
  annual: { power: number; support: number; rackspace: number; total: number }
  /** Year-by-year opex breakdown. */
  byYear: TCOYear[]
  /** Derived totals useful for the UI. */
  totalPowerW: number
  totalRackUnits: number
  /** Echo of the resolved rates so the number is defensible. */
  rates: TCOOpts
}

/**
 * Compute a multi-year (default 3-year) TCO breakdown for a device list.
 * Pure & deterministic; capex equals the sum of device prices.
 */
export function computeTCO(devices: BOMDevice[], opts: Partial<TCOOpts> = {}): TCOModel {
  const rates: TCOOpts = { ...DEFAULT_TCO_OPTS, ...opts }
  const years = Math.max(0, rates.years)

  // Capex — sum of device prices (same basis as BOM grandTotal).
  const capex = devices.reduce((s, d) => s + d.totalPrice, 0)

  // Aggregate power draw and rack footprint.
  const totalPowerW = devices.reduce((s, d) => s + devicePowerW(d, rates.defaultPowerW), 0)
  const totalRackUnits = devices.reduce((s, d) => s + deviceRackUnits(d), 0)

  // Annual power: W → kWh/yr (×24×365÷1000), × PUE (cooling overhead), × $/kWh.
  const kWhPerYear = (totalPowerW * 24 * 365) / 1000
  const annualPower = kWhPerYear * rates.pue * rates.energyCostPerKwh

  // Annual support: fixed % of hardware capex.
  const annualSupport = capex * rates.supportRatePerYear

  // Annual rack/colo: RU × $/RU/month × 12.
  const annualRackspace = totalRackUnits * rates.rackCostPerRuMonth * 12

  const annualTotal = annualPower + annualSupport + annualRackspace

  const byYear: TCOYear[] = []
  for (let y = 1; y <= years; y++) {
    byYear.push({
      year: y,
      power: annualPower,
      support: annualSupport,
      rackspace: annualRackspace,
      total: annualTotal,
    })
  }

  const power = annualPower * years
  const support = annualSupport * years
  const rackspace = annualRackspace * years
  const opex = power + support + rackspace

  return {
    capex,
    power,
    support,
    rackspace,
    opex,
    total: capex + opex,
    annual: { power: annualPower, support: annualSupport, rackspace: annualRackspace, total: annualTotal },
    byYear,
    totalPowerW,
    totalRackUnits,
    rates,
  }
}

// ── Cable catalog ─────────────────────────────────────────────────────────────

/**
 * What a link is physically made of.
 *
 * `copper` covers DAC twinax; `aoc` is active optical cable, which has its
 * transceivers moulded on. `mmf` (OM4) and `smf` (OS2) are the two glass
 * types, and they are NOT interchangeable — a single-mode transceiver will
 * not light multimode fibre.
 *
 * This attribute did not exist. `selectCable` chose by distance and
 * `buildOptics` then chose the cheapest optic with enough reach, so a 100 m
 * 100G run got an OM4 MPO trunk paired with QSFP-100G-PSM4 — a single-mode
 * optic. 208 transceivers that cannot link, and $17,680 under-quoted because
 * the correct SR4 costs more than the PSM4 the price sort preferred (AF1).
 */
export type FibreMedium = 'copper' | 'aoc' | 'mmf' | 'smf'

/** Human label for the cable schedule — a contractor orders by this. */
export const MEDIUM_LABEL: Record<FibreMedium, string> = {
  copper: 'Twinax copper',
  aoc:    'AOC (integrated optics)',
  mmf:    'OM4 multimode',
  smf:    'OS2 single-mode',
}

interface CableSpec {
  type: 'DAC' | 'AOC' | 'LC-LC' | 'MPO' | 'Cat6A'
  medium: FibreMedium
  maxDist: number
  speeds: string[]
  unitCost: number
  costPerM: number
}

const CABLE_SPECS: CableSpec[] = [
  { type: 'DAC',   medium: 'copper', maxDist: 1,     speeds: ['1G','10G','25G','40G','100G'], unitCost: 25,  costPerM: 0   },
  { type: 'DAC',   medium: 'copper', maxDist: 3,     speeds: ['1G','10G','25G','40G','100G'], unitCost: 35,  costPerM: 0   },
  { type: 'DAC',   medium: 'copper', maxDist: 5,     speeds: ['1G','10G','25G','40G','100G'], unitCost: 45,  costPerM: 0   },
  { type: 'DAC',   medium: 'copper', maxDist: 3,     speeds: ['40G','100G','400G'],           unitCost: 65,  costPerM: 0   },
  { type: 'AOC',   medium: 'aoc',    maxDist: 10,    speeds: ['10G','25G','40G','100G'],      unitCost: 80,  costPerM: 8   },
  { type: 'AOC',   medium: 'aoc',    maxDist: 30,    speeds: ['10G','25G','40G','100G'],      unitCost: 240, costPerM: 8   },
  // MPO parallel trunks: OM4 to 100 m, then an OS2 trunk so the long runs
  // have a home that PSM4/DR4 optics can actually light.
  { type: 'MPO',   medium: 'mmf',    maxDist: 100,   speeds: ['40G','100G','400G'],           unitCost: 20,  costPerM: 1.2 },
  { type: 'MPO',   medium: 'smf',    maxDist: 500,   speeds: ['40G','100G','400G'],           unitCost: 30,  costPerM: 1.6 },
  // Duplex LC: OM4 for in-building, OS2 for anything beyond it.
  { type: 'LC-LC', medium: 'mmf',    maxDist: 300,   speeds: ['1G','10G','25G','100G'],       unitCost: 15,  costPerM: 0.5 },
  { type: 'LC-LC', medium: 'smf',    maxDist: 10000, speeds: ['1G','10G','25G','40G','100G'], unitCost: 18,  costPerM: 0.6 },
]

/** Structured copper for access points and the controllers' RJ45 redundancy port. */
const CAT6A: CableSpec = { type: 'Cat6A', medium: 'copper', maxDist: 90, speeds: ['1G', '10G'], unitCost: 6, costPerM: 0.6 }

const CABLE_PRIORITY: Record<string, number> = { DAC: 0, AOC: 1, MPO: 2, 'LC-LC': 3 }

function selectCable(distM: number, speed: string): CableSpec {
  const candidates = CABLE_SPECS.filter(c => c.maxDist >= distM && c.speeds.includes(speed))
  if (!candidates.length) return CABLE_SPECS.find(c => c.type === 'LC-LC' && c.medium === 'smf')!
  // Cheapest medium first (copper, then AOC, then glass), and within glass the
  // shortest-reach spec that covers the run — OM4 before OS2.
  return candidates.sort((a, b) =>
    (CABLE_PRIORITY[a.type] - CABLE_PRIORITY[b.type]) || (a.maxDist - b.maxDist))[0]
}

/** Gbps value of a speed label ('400G'→400, '1T'→1000, '10G'→10). */
function speedGbps(speed: string | undefined): number {
  const m = /([\d.]+)\s*(t|g|m)?/i.exec((speed || '').trim())
  if (!m) return 0
  const n = parseFloat(m[1])
  if (!isFinite(n) || n <= 0) return 0
  const u = (m[2] || 'g').toLowerCase()
  return u === 't' ? n * 1000 : u === 'm' ? n / 1000 : n
}

/**
 * Speed of the ports this device actually presents on a given link. A SKU with
 * a dedicated uplink block (93180YC-FX: 48×25G host + 6×100G QSFP28) reports
 * `speed` for its host ports and `uplinkSpeed` for the fabric block, so which
 * one applies depends on which side of the link the device is on.
 */
function portSpeed(dev: BOMDevice | undefined, useUplink: boolean): string {
  if (!dev) return ''
  return useUplink ? (dev.uplinkSpeed ?? dev.speed) : dev.speed
}

/**
 * A link negotiates to the SLOWER of the two ends (Z2): the BOM previously
 * took the `from` device's speed, so a 400G spine facing a 100G leaf billed
 * 400G QSFP-DD optics that physically do not fit the leaf's QSFP28 cages.
 */
function linkSpeed(
  a: BOMDevice | undefined,
  b: BOMDevice | undefined,
  aUplink = false,
  bUplink = false,
): string {
  const spa = portSpeed(a, aUplink), spb = portSpeed(b, bUplink)
  const sa = speedGbps(spa), sb = speedGbps(spb)
  if (!sa) return spb || '100G'
  if (!sb) return spa || '100G'
  return sa <= sb ? spa : spb
}

/**
 * `uplinkSide` names the end that terminates the link on its DEDICATED uplink
 * ports (leaf→spine, access→distribution, distribution→core). That end's
 * `uplinkSpeed` — not its host-port `speed` — sets the link rate.
 */
const LAYER_CONNECTS: Array<{
  from: string; to: string; key: string; uplinkSide?: 'from' | 'to'; unlessLayer?: string
}> = [
  { from: 'spine',        to: 'leaf',         key: 'spine-leaf',  uplinkSide: 'to'   },
  { from: 'leaf',         to: 'gpu-compute',  key: 'spine-leaf'  },
  { from: 'core',         to: 'distribution', key: 'core-dist',   uplinkSide: 'to'   },
  { from: 'distribution', to: 'access',       key: 'dist-access', uplinkSide: 'to'   },
  { from: 'distribution', to: 'wlc',          key: 'campus-services' },
  { from: 'access',       to: 'ap',           key: 'access-ap'   },
  { from: 'wlc',          to: 'wlc',          key: 'wlc-rp'      },
  // A WAN edge reaches the fabric/campus core on its dedicated uplink PIM,
  // not its host ports (AA4) — otherwise the DCI is rated at the access speed.
  { from: 'wan-edge',     to: 'distribution', key: 'wan-edge', uplinkSide: 'from' },
  { from: 'wan-edge',     to: 'spine',        key: 'wan-edge', uplinkSide: 'from' },
  { from: 'firewall',     to: 'core',         key: 'wan-edge'    },
  // Only where there is no core: the firewalls land on one tier, once (AQ14).
  { from: 'firewall',     to: 'distribution', key: 'wan-edge', unlessLayer: 'core' },
  // Z3: the firewall lands on the BORDER LEAVES, not the spines. An eBGP spine
  // is not a VTEP and carries no tenant VRF, so it had nothing to route the
  // firewall's traffic into — the handoff was architecturally impossible.
  { from: 'firewall',     to: 'leaf',         key: 'spine-leaf'  },
  // AA1: WAN and O-RAN adjacencies. LAYER_CONNECTS modelled only the DC and
  // campus tiers, so a WAN design billed ZERO circuits and an O-RAN design
  // billed ZERO fronthaul — the eCPRI fronthaul is the defining link of an
  // O-RAN network, and a 937-device / $11.8M design quoted none of it.
  // Not where the sites have switches: no config uses a router-to-router cable (AQ17).
  { from: 'wan-edge',     to: 'wan-edge',     key: 'wan-edge', unlessLayer: 'site-switch' },
  { from: 'oran-ru',      to: 'oran-fronthaul', key: 'oran-fronthaul' },
  { from: 'oran-fronthaul', to: 'oran-du',    key: 'oran-midhaul'  },
  { from: 'oran-du',      to: 'oran-midhaul', key: 'oran-midhaul'  },
  { from: 'oran-midhaul', to: 'oran-cu',      key: 'oran-backhaul' },
  { from: 'oran-cu',      to: 'oran-core',    key: 'oran-backhaul' },
  { from: 'oran-timing',  to: 'oran-fronthaul', key: 'oran-fronthaul' },
]

/** Which tiers the BOM cables to which — read by the LLD so it draws only links that are billed (AO4). */
export const LAYER_ADJACENCY: ReadonlyArray<{ from: string; to: string }> = LAYER_CONNECTS.map(c => ({ from: c.from, to: c.to }))

/** Default run lengths for the link keys the wizard does not expose. */
const EXTRA_LINK_DISTANCES: Record<string, number> = {
  'campus-services': 20,    // controllers sit with the distribution pair
  'access-ap':      50,     // horizontal copper, 90 m at most
  'wlc-rp':         3,
  'oran-fronthaul': 300,    // RU → cell-site switch, typically <1 km
  'oran-midhaul':   2000,   // cell site → aggregation
  'oran-backhaul':  10000,  // aggregation → regional core
}

/** Leaves that own the north-south firewall handoff — mirrors configgen. */
const BORDER_LEAF_COUNT = 2

export function buildCabling(
  devices: BOMDevice[],
  linkDistances: AppState['linkDistances'],
): import('@/types').CableLink[] {
  // Each data centre is cabled on its own; equal rows are then added up (AQ18).
  const sites = siteGroups(devices)
  if (sites.length > 1) {
    const rows = new Map<string, import('@/types').CableLink>()
    for (const l of sites.flatMap(s => buildCabling(s, linkDistances))) {
      const k = [l.fromLayer, l.toLayer, l.cableType, l.speed, l.lengthM].join('|')
      const r = rows.get(k)
      if (r) { r.quantity += l.quantity; r.totalPrice += l.totalPrice } else rows.set(k, { ...l, id: `cable-${rows.size + 1}`, fromDevice: `${l.fromDevice} per site`, toDevice: `${l.toDevice} per site` })
    }
    return [...rows.values()]
  }

  const byLayer = devices.reduce<Record<string, BOMDevice[]>>((acc, d) => {
    acc[d.subLayer] = [...(acc[d.subLayer] ?? []), d]
    return acc
  }, {})

  const links: import('@/types').CableLink[] = []
  let id = 1

  for (const conn of LAYER_CONNECTS) {
    const froms = byLayer[conn.from] ?? []
    const tos   = byLayer[conn.to]   ?? []
    if (!froms.length || !tos.length) continue
    if (conn.unlessLayer && byLayer[conn.unlessLayer]?.length) continue
    // The interconnect lands on the border leaves and is billed from its port plan (AQ18).
    if (conn.from === 'wan-edge' && froms[0].site !== undefined) continue

    const distM  = linkDistances[conn.key] ?? EXTRA_LINK_DISTANCES[conn.key] ?? 5
    // A link runs at the slower end's speed (Z2) — not the `from` device's.
    const speed  = linkSpeed(
      froms[0], tos[0],
      conn.uplinkSide === 'from', conn.uplinkSide === 'to',
    )
    const cable  = conn.to === 'ap' || conn.key === 'wlc-rp' || (conn.to === 'wlc' && /-L-C$/.test(tos[0].model)) ? CAT6A : selectCable(distM, speed)

    // Spine-leaf: each leaf has leafUplinks cables to spines (capped at
    // actual physical ports). Other tiers: full mesh.
    let qty: number
    if ((conn.from === 'spine' && conn.to === 'leaf') || (conn.from === 'leaf' && conn.to === 'spine')) {
      const leafDevs = conn.from === 'leaf' ? froms : tos
      const uplinksPerLeaf = leafDevs[0]?.uplinks ?? 2
      qty = leafDevs.length * uplinksPerLeaf
    } else if (conn.to === 'gpu-compute' || conn.from === 'gpu-compute') {
      // Host attachment is bounded by BOTH sides (Z2): the leaf downlink
      // supply AND the servers' own NIC ports. The old froms×tos full-mesh
      // billed 640 runs where only 560 leaf ports and 256 NIC ports exist.
      const leafDevs  = conn.from === 'leaf' ? froms : tos
      const hostDevs  = conn.to === 'gpu-compute' ? tos : froms
      // The leaf side is the host block the leaf configs actually configure
      // (AP4) — below the uplinks, minus a border leaf's firewall ports.
      const leafSupply = leafDevs.reduce((s, d) => s + leafHostPortMax(d, devices), 0)
      const nicSupply  = hostDevs.reduce((s, d) => s + Math.max(1, d.ports || 1), 0)
      qty = Math.min(leafSupply, nicSupply)
    } else if (conn.from === 'wan-edge' && conn.to === 'wan-edge') {
      // Site-to-site circuits: one WAN uplink per edge router (each site's
      // pair gives the site a primary and a backup path).
      qty = froms.length
    } else if (conn.from.startsWith('oran-') || conn.to.startsWith('oran-')) {
      // O-RAN is a cascade, not a mesh: every downstream element homes to one
      // upstream element (dual-homed where the upstream tier is redundant).
      const downstream = Math.max(froms.length, tos.length)
      const upstream = Math.min(froms.length, tos.length)
      qty = downstream * Math.min(2, Math.max(1, upstream))
    } else if (conn.to === 'ap') {
      qty = tos.length
    } else if (conn.to === 'wlc') {
      if (conn.from === 'wlc' && tos.length < 2) continue
      // Two-member LACP bundle per controller; one RP cable per pair.
      qty = conn.from === 'wlc' ? 1 : wlcLinks(devices).reduce((n, l) => n + l.pairs.length, 0)
    } else if (conn.from === 'distribution' && conn.to === 'access') {
      // Two uplinks per access switch, to its own pair (AQ13) — not one to
      // every distribution switch, which billed 8 where the config has 2.
      qty = tos.length * Math.min(2, froms.length)
    } else if (conn.from === 'firewall' && conn.to === 'leaf') {
      // Only the border leaves terminate the handoff (Z3), not every leaf.
      qty = froms.length * Math.min(tos.length, BORDER_LEAF_COUNT)
    } else {
      qty = froms.length * tos.length
    }
    const unit   = cable.unitCost + cable.costPerM * distM

    links.push({
      id:           `cable-${id++}`,
      medium:       cable.medium,
      fromLayer:    conn.from,
      toLayer:      conn.to,
      fromDevice:   `${froms.length}x ${conn.from}`,
      toDevice:     `${tos.length}x ${conn.to}`,
      cableType:    cable.type,
      speed,
      lengthM:      distM,
      quantity:     qty,
      pricePerUnit: Math.round(unit),
      totalPrice:   Math.round(unit * qty),
    })
  }

  // ── Perimeter and out-of-band (AQ16) ───────────────────────────────────────
  // Billed from the port plan itself, so the count is what the configs use.
  const layerOf = new Map(devices.map(d => [d.hostname, d.subLayer]))
  const service = new Map<string, number>()
  for (const p of [...perimeterPortMap(devices), ...sitePortMap(devices), ...dciPortMap(devices)]) {
    const k = `${layerOf.get(p.a.device)}|${layerOf.get(p.b.device)}`
    service.set(k, (service.get(k) ?? 0) + 1)
  }
  for (const [k, qty] of service) {
    const [from, to] = k.split('|')
    const site = to === 'site-switch'
    const oob = from === 'oob-switch'
    const distM = oob ? (linkDistances.oob ?? 20) : site ? 3 : (linkDistances.perimeter ?? 3)
    const dci = from === 'wan-edge' && to === 'leaf'
    const speed = oob || site || (dci && byLayer[from][0].speed === '1G') ? '1G' : from === to ? linkSpeed(byLayer[from][0], byLayer[from][0]) : '10G'
    const cable = oob || site ? CAT6A : selectCable(distM, speed)
    const unit = cable.unitCost + cable.costPerM * distM
    links.push({
      id: `cable-${id++}`, medium: cable.medium, fromLayer: from, toLayer: to,
      fromDevice: `${byLayer[from].length}x ${from}`, toDevice: `${byLayer[to].length}x ${to}`,
      cableType: cable.type, speed, lengthM: distM, quantity: qty,
      pricePerUnit: Math.round(unit), totalPrice: Math.round(unit * qty),
    })
  }

  // ── HA peer-links (Z2) ─────────────────────────────────────────────────────
  // vPC / MLAG / campus-distribution pairs each run a 2-member peer-link that
  // the configs emit but the BOM never cabled: 25 leaf pairs = 50 missing runs.
  // AP2: billed only where the config BUILDS a peer-link. Junos and SR Linux
  // multihome with EVPN ESI (no peer-link by design), and several other
  // leaf/distribution generators configure none — yet every leaf and
  // distribution pair was billed two peer-link cables regardless.
  const PEER_LINK_LAYERS = ['leaf', 'distribution', 'core'] as const
  for (const layer of PEER_LINK_LAYERS) {
    const devs = (byLayer[layer] ?? []).filter(d => peerLinkPorts(d).length > 0)
    const pairs = Math.floor(devs.length / 2)
    if (pairs < 1) continue
    const MEMBERS_PER_PEER_LINK = peerLinkPorts(devs[0]).length
    const qty = pairs * MEMBERS_PER_PEER_LINK
    const distM = 3   // intra-rack / adjacent-rack pair
    // Peer-link members land on the leftover dedicated uplink ports (Y2).
    const speed = linkSpeed(devs[0], devs[0], true, true)
    const cable = selectCable(distM, speed)
    const unit = cable.unitCost + cable.costPerM * distM
    links.push({
      id:           `cable-${id++}`,
      medium:       cable.medium,
      fromLayer:    layer,
      toLayer:      layer,
      fromDevice:   `${pairs}x ${layer} pair`,
      toDevice:     `${pairs}x ${layer} peer`,
      cableType:    cable.type,
      speed,
      lengthM:      distM,
      quantity:     qty,
      pricePerUnit: Math.round(unit),
      totalPrice:   Math.round(unit * qty),
    })
  }

  return links
}

// ── Optics catalog ────────────────────────────────────────────────────────────

interface OpticSpec {
  /** The glass this optic needs. SR/SX are multimode; LR/LH/FR/PSM/DR are not. */
  medium:     FibreMedium
  formFactor: string
  speed:      string
  reach:      string
  reachM:     number
  priceUSD:   number
  vendor:     string
  partNumber: string
}

const OPTIC_CATALOG: OpticSpec[] = [
  { medium: 'mmf' , formFactor: 'SFP',     speed: '1G',   reach: '550m',  reachM: 550,   priceUSD: 15,   vendor: 'Generic', partNumber: 'GLC-SX-MMD'       },
  { medium: 'smf' , formFactor: 'SFP',     speed: '1G',   reach: '10km',  reachM: 10000, priceUSD: 30,   vendor: 'Generic', partNumber: 'GLC-LH-SMD'       },
  { medium: 'mmf' , formFactor: 'SFP+',    speed: '10G',  reach: '300m',  reachM: 300,   priceUSD: 25,   vendor: 'Generic', partNumber: 'SFP-10G-SR'       },
  { medium: 'smf' , formFactor: 'SFP+',    speed: '10G',  reach: '10km',  reachM: 10000, priceUSD: 55,   vendor: 'Generic', partNumber: 'SFP-10G-LR'       },
  { medium: 'mmf' , formFactor: 'SFP28',   speed: '25G',  reach: '100m',  reachM: 100,   priceUSD: 45,   vendor: 'Generic', partNumber: 'SFP28-25G-SR'     },
  { medium: 'smf' , formFactor: 'SFP28',   speed: '25G',  reach: '10km',  reachM: 10000, priceUSD: 120,  vendor: 'Generic', partNumber: 'SFP28-25G-LR'     },
  { medium: 'mmf' , formFactor: 'QSFP+',   speed: '40G',  reach: '150m',  reachM: 150,   priceUSD: 60,   vendor: 'Generic', partNumber: 'QSFP-40G-SR4'     },
  { medium: 'smf' , formFactor: 'QSFP+',   speed: '40G',  reach: '10km',  reachM: 10000, priceUSD: 250,  vendor: 'Generic', partNumber: 'QSFP-40G-LR4'     },
  { medium: 'mmf' , formFactor: 'QSFP28',  speed: '100G', reach: '100m',  reachM: 100,   priceUSD: 180,  vendor: 'Generic', partNumber: 'QSFP-100G-SR4'    },
  { medium: 'smf' , formFactor: 'QSFP28',  speed: '100G', reach: '10km',  reachM: 10000, priceUSD: 420,  vendor: 'Generic', partNumber: 'QSFP-100G-LR4'    },
  { medium: 'smf' , formFactor: 'QSFP28',  speed: '100G', reach: '500m',  reachM: 500,   priceUSD: 95,   vendor: 'Generic', partNumber: 'QSFP-100G-PSM4'   },
  { medium: 'mmf' , formFactor: 'QSFP-DD', speed: '400G', reach: '100m',  reachM: 100,   priceUSD: 950,  vendor: 'Generic', partNumber: 'QSFP-DD-400G-SR4' },
  { medium: 'smf' , formFactor: 'QSFP-DD', speed: '400G', reach: '2km',   reachM: 2000,  priceUSD: 1800, vendor: 'Generic', partNumber: 'QSFP-DD-400G-FR4' },
]

export function buildOptics(
  devices: BOMDevice[],
  linkDistances: AppState['linkDistances'],
): import('@/types').OpticsEntry[] {
  const cabling = buildCabling(devices, linkDistances)
  const entries: import('@/types').OpticsEntry[] = []

  for (const link of cabling) {
    // DAC/AOC cables have INTEGRATED transceivers — buying 2 optics per DAC
    // run double-counts the BOM (X7). Optics apply to fiber runs only.
    if (link.cableType === 'DAC' || link.cableType === 'AOC') continue

    // The optic must match the GLASS, not just the reach and the price. A
    // cheapest-first sort over reach alone put single-mode PSM4 on an OM4
    // multimode trunk: 208 transceivers that cannot link (AF1).
    const optic = OPTIC_CATALOG
      .filter(o => o.speed === link.speed
        && o.reachM >= link.lengthM
        && o.medium === link.medium)
      .sort((a, b) => a.priceUSD - b.priceUSD)[0]
    if (!optic) continue

    const qty        = link.quantity * 2
    const totalPrice = optic.priceUSD * qty

    entries.push({
      id:          `optic-${link.id}`,
      medium:      optic.medium,
      linkGroup:   `${link.fromLayer} → ${link.toLayer}`,
      formFactor:  optic.formFactor,
      speed:       optic.speed,
      reach:       optic.reach,
      priceUSD:    optic.priceUSD,
      quantity:    qty,
      totalPrice,
      vendor:      optic.vendor,
      partNumber:  optic.partNumber,
    })
  }

  return entries
}

// ── BOM design validation ───────────────────────────────────────────────────

export interface BOMValidationIssue {
  severity: 'error' | 'warning' | 'info'
  category: 'oversubscription' | 'fan-out' | 'power' | 'redundancy' | 'capacity' | 'budget'
  message: string
}

export function validateBOM(
  devices: BOMDevice[],
  state: {
    useCase?: string
    totalEndpoints?: number
    bandwidthPerServer?: string
    oversubscription?: number
    budgetTier?: BudgetTier
    numSites?: number
  } = {},
): BOMValidationIssue[] {
  const issues: BOMValidationIssue[] = []
  const uc = state.useCase ?? 'dc'
  const endpoints = state.totalEndpoints ?? 0

  // ── O-RAN radio plan ──
  // PCI is a 0..1007 identifier (TS 38.211). Past that the plan must reuse,
  // which is normal in a large deployment but must be a decision, not a
  // surprise: a PCI collision between cells that can see each other is the
  // classic 5G RAN outage and is close to invisible once deployed.
  if (uc === 'oran') {
    const radios = devices.filter(d => d.subLayer === 'oran-ru').length
    if (radios > 1008) {
      issues.push({
        severity: 'warning',
        category: 'capacity',
        message: `${radios} radios exceed the 1008-wide PCI space, so PCIs repeat every 1008 cells. Confirm reusing cells are geographically separated and do not appear in each other's neighbour lists.`,
      })
    }
  }

  // ── Budget tier validation ──
  const tier = state.budgetTier
  if (tier && tier in BUDGET_BANDS) {
    const band = BUDGET_BANDS[tier as Exclude<BudgetTier, ''>]
    const grandTotal = devices.reduce((s, d) => s + d.totalPrice, 0)
    if (grandTotal > band.maxUSD && band.maxUSD !== Infinity) {
      const pct = Math.round((grandTotal / band.maxUSD) * 100)
      issues.push({
        severity: 'error',
        category: 'budget',
        message: `BOM total $${grandTotal.toLocaleString()} exceeds ${band.label} budget ceiling ($${band.maxUSD.toLocaleString()}) by ${pct - 100}%. Consider a higher budget tier or lower-cost device models.`,
      })
    } else if (grandTotal > band.maxUSD * 0.8 && band.maxUSD !== Infinity) {
      issues.push({
        severity: 'warning',
        category: 'budget',
        message: `BOM total $${grandTotal.toLocaleString()} is at ${Math.round((grandTotal / band.maxUSD) * 100)}% of ${band.label} budget ceiling. Approaching budget limit.`,
      })
    }
  }

  // ── Spine-leaf validation (DC, GPU, multisite) ──
  // Sites are identical, so one of them stands for the design (AQ18).
  const sites = siteGroups(devices)
  const fabric = sites[0] ?? []
  const leaves = fabric.filter(d => d.subLayer === 'leaf')
  const spines = fabric.filter(d => d.subLayer === 'spine')

  if (uc === 'multisite' && sites.length > 1) {
    if ((state.numSites ?? 0) > sites.length) {
      issues.push({ severity: 'error', category: 'capacity',
        message: `${state.numSites} data centres requested, but the address plan has room for ${MAX_FABRIC_SITES}. This BOM holds ${sites.length}. For many small locations choose the WAN design instead.` })
    }
    if (dciPortCount(fabric) === 0) {
      issues.push({ severity: 'error', category: 'capacity',
        message: `No interconnect is generated for ${fabric.find(d => d.subLayer === 'wan-edge')?.model ?? 'a design without WAN routers'}, so the sites are not joined. Choose an ASR 1000, Catalyst 8300, ISR or MX router.` })
    } else {
      issues.push({ severity: 'info', category: 'capacity',
        message: 'Servers at different sites reach each other over VXLAN, which adds 50 bytes to every packet, plus the WAN tunnel header. Order circuits with an MTU of at least 1700 bytes, or 9216 for jumbo frames.' })
    }
  }

  if (leaves.length > 0 && spines.length > 0) {
    const leafSample = leaves[0]
    const spineSample = spines[0]
    const leafUplinks = leafSample.uplinks ?? 0
    const leafDownlinks = Math.max(1, leafSample.ports - leafUplinks)
    const bwGbps = parseInt(state.bandwidthPerServer ?? '25') || 25
    const requestedOversub = Math.max(1, state.oversubscription ?? 3)
    const spinePortSpeed = Math.max(1, parseInt(spineSample.speed) || 100)

    const serverCapPerLeaf = leafDownlinks * bwGbps
    const rawUplinksNeeded = Math.ceil(serverCapPerLeaf / requestedOversub / spinePortSpeed)

    if (rawUplinksNeeded > leafUplinks && leafUplinks > 0) {
      const effectiveOversub = serverCapPerLeaf / (leafUplinks * spinePortSpeed)
      issues.push({
        severity: 'warning',
        category: 'oversubscription',
        message: `Requested ${requestedOversub}:1 oversubscription needs ${rawUplinksNeeded} uplinks per leaf, but ${leafSample.model} has ${leafUplinks}. Effective ratio: ${effectiveOversub.toFixed(1)}:1. Consider a leaf with more uplink ports.`,
      })
    }

    if (leaves.length > spineSample.ports) {
      issues.push({
        severity: 'warning',
        category: 'fan-out',
        message: `${leaves.length} leaves exceed ${spineSample.model} port count (${spineSample.ports}). Multi-plane or higher-radix spines needed for full Clos connectivity.`,
      })
    }

    if (spines.length > leafUplinks && leafUplinks > 0) {
      issues.push({
        severity: 'warning',
        category: 'fan-out',
        message: `${spines.length} spines exceed ${leafSample.model} uplink count (${leafUplinks}). Not all leaves can connect to all spines — partial Clos fabric.`,
      })
    }

    // Z2 cap-vs-truncate, re-homed onto the border leaves in Z3: the generator
    // silently drops handoffs past the SKU's port count, so the BOM can bill
    // cables that land on unconfigured ports.
    const fwCount = fabric.filter(d => d.subLayer === 'firewall').length
    if (fwCount > 0 && leaves.length > 0) {
      // Border leaves keep their uplink block; the handoff eats host ports.
      const hostPorts = (leafSample.uplinkStart
        ? leafSample.ports
        : Math.max(1, leafSample.ports - leafUplinks - 2)) - dciPortCount(fabric)
      if (fwCount >= hostPorts) {
        issues.push({
          severity: 'error',
          category: 'fan-out',
          message: `${fwCount} firewall handoffs do not fit the ${leafSample.model} border leaf, which has only ${hostPorts} host-facing port(s) after its fabric uplinks. Cabled links would land on unconfigured ports — use a higher-radix border leaf or fewer firewalls.`,
        })
      }
    }

    if (leaves.length < 2) {
      issues.push({ severity: 'error', category: 'redundancy',
        message: 'Only 1 leaf switch — no host redundancy. Minimum 2 leaves recommended for MLAG/vPC.' })
    }
    if (spines.length < 2) {
      issues.push({ severity: 'error', category: 'redundancy',
        message: 'Only 1 spine switch — single point of failure in the fabric.' })
    }

    const totalDownlinks = sites.length * leaves.length * leafDownlinks
    if (endpoints > 0 && endpoints > totalDownlinks) {
      issues.push({ severity: 'error', category: 'capacity',
        message: `${endpoints} endpoints exceed total leaf downlink capacity (${totalDownlinks} ports). Add more leaf switches or use higher-density models.` })
    }
    if (endpoints > 0 && totalDownlinks > 0 && endpoints / totalDownlinks < 0.2) {
      issues.push({ severity: 'info', category: 'capacity',
        message: `Leaf port utilization is ${Math.round((endpoints / totalDownlinks) * 100)}% — heavily over-provisioned. Consider fewer or smaller leaf switches to reduce cost.` })
    }
  }

  // ── Campus distribution-access validation ──
  const access = devices.filter(d => d.subLayer === 'access')
  const dist = devices.filter(d => d.subLayer === 'distribution')

  if (access.length > 0 && dist.length > 0 && uc === 'campus') {
    const accSample = access[0]
    const accUplinks = accSample.uplinks ?? 0
    const accDownlinks = Math.max(1, accSample.ports - accUplinks)
    const totalAccPorts = access.length * accDownlinks

    if (endpoints > 0 && endpoints > totalAccPorts) {
      issues.push({ severity: 'error', category: 'capacity',
        message: `${endpoints} endpoints exceed total access port capacity (${totalAccPorts} ports). Add more access switches.` })
    }
    if (endpoints > 0 && totalAccPorts > 0 && endpoints / totalAccPorts < 0.2) {
      issues.push({ severity: 'info', category: 'capacity',
        message: `Access port utilization is ${Math.round((endpoints / totalAccPorts) * 100)}% — over-provisioned. Consider fewer access switches.` })
    }
    if (access.length < 2) {
      issues.push({ severity: 'error', category: 'redundancy',
        message: 'Only 1 access switch — no endpoint redundancy.' })
    }
    if (dist.length < 2) {
      issues.push({ severity: 'error', category: 'redundancy',
        message: 'Only 1 distribution switch — single point of failure.' })
    }
    const blocks = campusBlocks(devices)
    const full = blocks.find(b => b.dists.length > 0 && b.access.length > campusDownlinkMax(b.dists[0], devices))
    if (full) {
      issues.push({ severity: 'error', category: 'capacity',
        message: `Distribution block ${full.id} has ${full.access.length} access switches but ${full.dists[0].hostname} has ${campusDownlinkMax(full.dists[0], devices)} downlink ports. Add a distribution pair.` })
    }
    if (blocks.length > 1 && !devices.some(d => d.subLayer === 'core')) {
      issues.push({ severity: 'warning', category: 'capacity',
        message: `${blocks.length} distribution pairs are joined only through the firewalls. Each switch has a routed core uplink configured, but this BOM contains no core switches: add a core for traffic between them.` })
    }
  }

  if (uc === 'campus') {
    // A QSFP28 core has no 1G/10G ports (AQ14): 10G needs an adapter, 1G does not fit.
    const { role, peers } = handoffPeers(devices, 'campus')
    const fw = devices.find(d => d.subLayer === 'firewall')
    if (role === 'core' && fw && speedGbps(peers[0].speed) >= 100 && speedGbps(fw.speed) < 40) {
      issues.push({ severity: speedGbps(fw.speed) < 10 ? 'warning' : 'info', category: 'capacity',
        message: `${fw.model} has ${fw.speed} ports and the core ${peers[0].model} has QSFP28 ports. ${speedGbps(fw.speed) < 10 ? 'Choose a firewall with 10G or faster ports, or a core with SFP ports.' : 'Order a QSFP-to-SFP+ adapter for each firewall link.'}` })
    }
    const wl = wirelessControl(devices)
    if (wl) {
      const n = devices.filter(d => d.subLayer === 'ap').length
      issues.push({ severity: 'info', category: 'capacity',
        message: `${n} access points, one per ${ENDPOINTS_PER_AP} endpoints: a planning figure. A site survey sets the real count and placement. Control: ${wl.label}${wl.mode === 'cloud' ? '; no controller hardware, and the per-AP subscription is not in this BOM' : ''}.` })
    }
  }

  // ── WAN edge validation ──
  const wanEdges = devices.filter(d => d.subLayer === 'wan-edge')
  if (wanEdges.length > 0 && (uc === 'wan' || uc === 'multisite')) {
    if (wanEdges.length < 2) {
      issues.push({ severity: 'error', category: 'redundancy',
        message: 'Only 1 WAN edge router — no WAN redundancy.' })
    }
  }

  // ── Site access (AQ17) ──
  const siteSwitches = devices.filter(d => d.subLayer === 'site-switch').length
  if (siteSwitches > 0) {
    const sites = Math.ceil(wanEdges.length / 2)
    const perSite = Math.ceil(endpoints / sites)
    const ports = 2 * SITE_USER_PORTS
    if (uc === 'wan' && perSite > ports) {
      issues.push({ severity: 'warning', category: 'capacity',
        message: `About ${perSite} endpoints per site, but each site's switch pair has ${ports} user ports. Raise the number of sites, or design the larger sites as a campus behind these routers.` })
    }
    if (sites === 1 && uc === 'wan') {
      issues.push({ severity: 'warning', category: 'capacity',
        message: 'A WAN with one site has nothing to connect to. Set the number of sites in Requirements.' })
    }
    if (!devices.some(d => d.subLayer === 'site-switch' && siteLan(d, devices))) {
      issues.push({ severity: 'warning', category: 'capacity', message: 'These WAN routers have no generated LAN port, so the site switches are not cabled.' })
    }
  }

  // ── Power draw (all use cases) ──
  const totalPowerW = devices.reduce((s, d) => s + devicePowerW(d) * (d.count || 1), 0)
  const gpuPowerW = devices
    .filter(d => d.subLayer === 'gpu-compute')
    .reduce((s, d) => s + devicePowerW(d) * (d.count || 1), 0)
  if (gpuPowerW > 0) {
    // A GPU design is a facilities requirement before it is a parts list.
    issues.push({ severity: 'warning', category: 'power',
      message: `${(totalPowerW / 1000).toFixed(1)} kW total, ${(gpuPowerW / 1000).toFixed(1)} kW of it GPU compute. Compute racks are laid out to a 40 kW high-density budget — confirm the facility provides that per cabinet, with matching cooling. A standard cabinet is 5-10 kW.` })
  } else if (totalPowerW > 40000) {
    issues.push({ severity: 'info', category: 'power',
      message: `Total power draw is ${(totalPowerW / 1000).toFixed(1)} kW, needing at least ${Math.ceil(totalPowerW / 10000)} cabinets at a standard 10 kW each. Verify data center power and cooling capacity.` })
  }

  return issues
}
