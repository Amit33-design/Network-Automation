// ── Use-case / scale enums ────────────────────────────────────────────────────

export type UseCase =
  | 'campus'
  | 'dc'
  | 'gpu'
  | 'wan'
  | 'multisite'
  | 'multicloud'
  | 'aviatrix'
  | 'oran'

export type AppType = 'voice' | 'video' | 'storage' | 'hpc' | 'internet'
export type Scale = 'small' | 'medium' | 'large'
export type Redundancy = 'single' | 'dual'
export type Compliance = 'QoS' | 'PCI' | 'HIPAA' | 'SOC2' | 'FedRAMP' | 'NIST_CSF' | 'ISO27001'
export type VpnType = '' | 'ipsec' | 'ssl' | 'ztna' | 'none'
export type RedundancyModel = 'none' | 'basic' | 'ha' | 'full'
export type TrafficPattern = 'ns' | 'ew' | 'both'
export type BandwidthPerServer = '1G' | '10G' | '25G' | '100G' | '400G'
export type UnderlayProtocol = 'ospf' | 'isis' | 'ebgp' | 'static'
export type OrgSize = '' | 'startup' | 'smb' | 'midmarket' | 'enterprise' | 'hyperscale'
export type BudgetTier = '' | 'smb' | 'mid' | 'enterprise' | 'hyperscale'
export type FirewallModel = '' | 'perimeter' | 'distributed' | 'microseg' | 'none'
/** Campus hierarchy (AQ14): '' lets the design size decide. */
export type CampusTopology = '' | 'three-tier' | 'collapsed'
/** One firewall pair, or a perimeter and an internal pair with a DMZ between them. */
export type PerimeterDesign = '' | 'single' | 'dmz'
/** Campus wireless LAN (AQ15): '' includes it. */
export type CampusWireless = '' | 'none'
export type DcTopology = 'hub-spoke' | 'full-mesh' | 'partial-mesh' | ''

// ── Product catalog ───────────────────────────────────────────────────────────

export interface Product {
  id: string
  model: string
  vendor: string
  subLayer: string
  ports: number
  uplinks: number
  /** See BOMDevice.uplinkStart — first dedicated uplink port, when separate. */
  uplinkStart?: number
  /** Rack units from the datasheet (AQ5). Absent when the catalogue entry is a
   *  chassis family whose height depends on the slot count — see `rackUnitsNote`. */
  rackUnits?: number
  /** Why the height is not known from the SKU, shown wherever it is assumed. */
  rackUnitsNote?: string
  /** Speed of the DEDICATED uplink ports when they differ from `speed` (which
   *  describes the access/host ports) — e.g. 93180YC-FX: 48×25G host, 6×100G
   *  uplinks → speed 25G, uplinkSpeed 100G. Fabric links negotiate on this. */
  uplinkSpeed?: string
  /** IOS-style interface-name prefix for the HOST/access port block, e.g.
   *  'TwentyFiveGigE1/0/' on a C9500-48Y4C. Platform-specific: a command
   *  naming a port type the chassis does not have is rejected outright.
   *  Defaults to the prefix implied by `speed` when absent. */
  portIf?: string
  /** Interface-name prefix for the UPLINK block, e.g. 'HundredGigE1/0/' (in
   *  chassis) or 'TenGigabitEthernet1/1/' (uplink module). Defaults to the
   *  prefix implied by `uplinkSpeed ?? speed`. */
  uplinkIf?: string
  speed: string
  asic: string
  powerW: number
  priceUSD: number
  features: string[]
  useCases: UseCase[]
  detail: string
}

// ── BOM device entry ──────────────────────────────────────────────────────────

export interface BOMDevice {
  id: string
  hostname: string
  /** 0-based data-centre site in a multisite design (AQ18). Absent elsewhere:
   *  the whole device list is then one fabric. */
  site?: number
  role: string
  subLayer: string
  model: string
  vendor: string
  count: number
  unitPrice: number
  totalPrice: number
  speed: string
  ports: number
  uplinks?: number
  /** First physical port of the SKU's DEDICATED uplink range (1-based), when
   *  uplinks are separate higher-speed ports beyond `ports` (e.g. 93180YC-FX:
   *  48×25G + 6×100G → uplinkStart 49). Absent = uplinks share the port block. */
  uplinkStart?: number
  /** Rack units from the datasheet (AQ5). Absent when the catalogue entry is a
   *  chassis family whose height depends on the slot count — see `rackUnitsNote`. */
  rackUnits?: number
  /** Why the height is not known from the SKU, shown wherever it is assumed. */
  rackUnitsNote?: string
  /** Speed of the DEDICATED uplink ports when they differ from `speed` (which
   *  describes the access/host ports) — e.g. 93180YC-FX: 48×25G host, 6×100G
   *  uplinks → speed 25G, uplinkSpeed 100G. Fabric links negotiate on this. */
  uplinkSpeed?: string
  /** IOS-style interface-name prefix for the HOST/access port block, e.g.
   *  'TwentyFiveGigE1/0/' on a C9500-48Y4C. Platform-specific: a command
   *  naming a port type the chassis does not have is rejected outright.
   *  Defaults to the prefix implied by `speed` when absent. */
  portIf?: string
  /** Interface-name prefix for the UPLINK block, e.g. 'HundredGigE1/0/' (in
   *  chassis) or 'TenGigabitEthernet1/1/' (uplink module). Defaults to the
   *  prefix implied by `uplinkSpeed ?? speed`. */
  uplinkIf?: string
  features: string[]
}

// ── Cabling entry ─────────────────────────────────────────────────────────────

export interface CableLink {
  id: string
  /**
   * The glass or copper this run is made of (AF1). Optional so an externally
   * supplied plan without one still type-checks; `buildCabling` always sets it.
   * Without it a contractor cannot order the trunk and the optic selection has
   * nothing to match against.
   */
  medium?: 'copper' | 'aoc' | 'mmf' | 'smf'
  fromLayer: string
  toLayer: string
  fromDevice: string
  toDevice: string
  cableType: string
  speed: string
  lengthM: number
  quantity: number
  pricePerUnit: number
  totalPrice: number
}

// ── Optics entry ──────────────────────────────────────────────────────────────

export interface OpticsEntry {
  /** The glass this optic requires — must equal its link's medium. */
  medium?: 'copper' | 'aoc' | 'mmf' | 'smf'
  id: string
  linkGroup: string
  formFactor: string
  speed: string
  reach: string
  priceUSD: number
  quantity: number
  totalPrice: number
  vendor: string
  partNumber: string
}

// ── Link distances ────────────────────────────────────────────────────────────

export interface LinkDistances {
  'spine-leaf': number
  'dist-access': number
  'core-dist': number
  'wan-edge': number
  [key: string]: number
}

// ── NetBox/Nautobot import (Enterprise upgrade B1) ───────────────────────────
// Normalized device row imported from /api/dcim/devices/, consumed by Step 1
// prefill and the Step 6 ZTP tab (B2).

export interface NetBoxImportedDevice {
  name: string
  vendor: string
  model: string
  role: string
  site: string
  primaryIp: string
}

// ── App-wide state ────────────────────────────────────────────────────────────

export interface AppState {
  useCase: UseCase | ''
  appTypes: AppType[]
  siteName: string
  siteCode: string
  scale: Scale
  redundancy: Redundancy
  linkDistances: LinkDistances
  devices: BOMDevice[]
  cabling: CableLink[]
  optics: OpticsEntry[]
  configs: Record<string, string>
  ztpConfig: Record<string, unknown>
  policies: unknown[]
  preCheckScript: string
  postCheckScript: string
  prometheusAlerts: string
  grafanaDashboard: Record<string, unknown>
  ansiblePlaybook: Record<string, unknown>
  compliance: Compliance[]
  step: number
  // Step 1 — Organisation Details
  orgName: string
  orgSize: OrgSize
  budgetTier: BudgetTier
  vendorPrefs: string[]
  industry: string
  primaryContact: string
  // Custom policy rules (M-55)
  customPolicyRules: string
  // Active deploy sub-tab
  activeDeployTab: string
  // UI theme — light / dark mode
  theme: 'dark' | 'light'
  // Step 2 — Network Requirements
  trafficPattern: TrafficPattern
  totalEndpoints: number
  bandwidthPerServer: BandwidthPerServer
  oversubscription: number
  underlayProtocol: UnderlayProtocol
  overlayProtocols: string[]
  protoFeatures: string[]
  firewallModel: FirewallModel
  campusTopology: CampusTopology
  /** How the internet edge is built (AQ16); '' = decided from the design size. */
  perimeterDesign: PerimeterDesign
  campusWireless: CampusWireless
  redundancyModel: RedundancyModel
  numSites: number
  vpnType: VpnType
  nacOptions: string[]
  additionalNotes: string
  policyBlocks: string[]
  // M-11: Multi-cloud fields
  cloudProviders: string[]
  dcTopology: DcTopology
  coloProvider: string
  dcEdgeVendor: string
  bgpAsn: string
  orgCidr: string
  aviatrixOptions: string[]
  // Demo topology tracking
  demoTopologyId: string
  // NetBox/Nautobot imported inventory (Enterprise upgrade B1)
  netboxDevices: NetBoxImportedDevice[]
  // Persist staleness detection — epoch ms when state was last saved
  _savedAt: number
}

// ── Lab Demo API types ────────────────────────────────────────────────────────

export interface TopologySummary {
  total: number
  routers: number
  switches: number
  firewalls: number
  load_balancers: number
  gpu_firewalls: number
  gpu_servers: number
}

export interface TopologyDevice {
  name: string
  role: string
  platform: string
  management_ip: string
  model: string
  ztp_state: string
  tags: string[]
}

export interface ZTPEvent {
  device_name: string
  state: string
  message: string
  success: boolean
  timestamp: string
}

export interface ZTPResult {
  results: Record<string, string>
  events: ZTPEvent[]
  summary: {
    total_events: number
    online: number
    failed: number
  }
}

export interface CheckResult {
  device: string
  name: string
  status: 'PASS' | 'FAIL' | 'WARN' | 'SKIP'
  message: string
  remediation: string | null
}

export interface ChecksResult {
  phase: string
  results: CheckResult[]
}

export interface DeviceHealth {
  device_name: string
  role: string
  status: 'healthy' | 'degraded' | 'down' | 'unknown'
  metrics: { cpu: number; uptime_seconds: number; [key: string]: number }
  alerts: string[]
}

export interface MonitoringResult {
  health: Record<string, DeviceHealth>
  summary: {
    total: number
    healthy: number
    degraded: number
    down: number
    alerts: Array<{ device: string; alert: string }>
  }
}

// ── Observability (alerts / RCA) ──────────────────────────────────────────────

export interface Alert {
  id: string
  device: string
  severity: 'critical' | 'warning' | 'info'
  summary: string
  detail?: string
  timestamp: string
  resolved: boolean
}

export interface RcaHypothesis {
  rank: number
  rootCause: string
  confidence: number          // 0..1
  evidence: string[]
  blastRadius: string[]
  remediationSteps: string[]
  automationAvailable: boolean
  automationPlaybook?: string | null
}

// ── Troubleshooting Tooling Engine (G-A19) ──────────────────────────────────────

export interface DiagnosticStep { order: number; description: string; command: string; look_for: string }
export interface LikelyCause { cause: string; confidence: number; indicators: string[] }
export interface TroubleshootResult {
  symptom: string; category: string; summary: string
  diagnostic_steps: DiagnosticStep[]; likely_causes: LikelyCause[]; remediation: string[]
}

// ── Intent NLP parser (G-A1) ────────────────────────────────────────────────────

export interface IntentParseResult {
  use_case: UseCase | ''
  app_types: AppType[]
  scale: Scale
  redundancy: Redundancy
  compliance: Compliance[]
  org_name: string
  org_size: OrgSize
  budget_tier: BudgetTier
  vendor_prefs: string[]
  industry: string
  primary_contact: string
  confidence: number
  notes: string
  source: 'ai' | 'heuristic'
}

// ── Config drift detection (G-A4) ──────────────────────────────────────────────

export interface ConfigDriftDevice {
  hostname: string
  has_drift: boolean
  added: string[]
  removed: string[]
  unified_diff: string
  no_baseline: boolean
}

export interface ConfigDriftResponse {
  devices: ConfigDriftDevice[]
  drift_count: number
  device_count: number
}

// ── Config drift remediation (G-A16) ───────────────────────────────────────────

export interface RemediationDeviceInput {
  hostname: string
  platform: string
  added: string[]
  removed: string[]
}

export interface RemediationDevice {
  hostname: string
  platform: string
  commands: string[]
  /**
   * AL1 — false when this NOS's negation cannot be derived from a diff line
   * (EXOS, FortiOS). Optional so a live backend response without it parses.
   */
  supported?: boolean
  /** Why it is unsupported, naming the real mechanism. */
  note?: string
  command_count: number
}

export interface ConfigRemediationResponse {
  devices: RemediationDevice[]
}

// ── Deploy pipeline ───────────────────────────────────────────────────────────

export type DeployStage =
  | 'queued'
  | 'connecting'
  | 'pre_checks'
  | 'pushing_config'
  | 'post_checks'
  | 'done'
  | 'failed'

export interface DeployEvent {
  deployment_id: string
  stage: DeployStage
  device?: string
  message: string
  progress: number
  timestamp: string
}

export interface DesignState {
  useCase: string
  scale: string
  siteCode: string
  devices: BOMDevice[]
}

export interface DeployRequest {
  design_id?: string
  state?: DesignState
  target_devices?: string[]
}

export interface DeployResponse {
  deployment_id: string
  status: string
  started_at: number
}

export interface CheckResponse {
  phase: string
  ok: boolean
  results: CheckResult[]
}

// ── Design / Deployment records ───────────────────────────────────────────────

export interface Design {
  id: string
  name: string
  use_case: string
  state: DesignState
  created_at: string
  updated_at: string
}

export interface Deployment {
  id: string
  design_id: string
  status: string
  started_at: string
  finished_at?: string
  events: DeployEvent[]
}

// ── Demo topology catalog ─────────────────────────────────────────────────────

export interface DemoTopology {
  id: string
  label: string
  icon: string
  useCase: UseCase
  scale: Scale
  description: string
  siteCode: string
  siteName: string
  orgName: string
  trafficPattern: TrafficPattern
  underlayProtocol: UnderlayProtocol
  totalEndpoints: number
  devices: BOMDevice[]
  cabling: CableLink[]
  optics: OpticsEntry[]
}

// ── User activity (J2) ──────────────────────────────────────────────────────

export type ActivityAction = 'created' | 'updated' | 'loaded' | 'deployed' | 'exported' | 'deleted'

export interface UserActivity {
  id: string
  action: ActivityAction
  designName: string
  useCase: string
  timestamp: string
}

// ── Metrics summary (gNMI simulator / Prometheus) ─────────────────────────────

export interface DeviceMetrics {
  cpu_util: number
  mem_util: number
  interface_errors_in: number
  interface_errors_out: number
  bgp_sessions_up: number
  bgp_prefixes_received: number
  pfc_drops: number
  throughput_mbps: number
}

export interface MetricsSummary {
  timestamp: string
  devices: Record<string, DeviceMetrics>
}
