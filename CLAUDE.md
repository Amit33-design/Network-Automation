# NetDesign AI — Claude Instructions

## CRITICAL: Tool Restrictions

This is a **personal open-source project**. The following tools are
**STRICTLY FORBIDDEN** and must NEVER be used:

- `builder-mcp` / `ReadInternalWebsites` / `InternalCodeSearch` / `InternalSearch`
- `aws-api-mcp` / `mcp__aws-api-mcp__*`
- `aws-knowledge-mcp-server-mcp` / `mcp__aws-knowledge-mcp-server-mcp__*`
- Any tool with `amazon`, `aws-internal`, `isengard`, `midway`, `brazil`, or `a2z` in its name

Allowed tools: `Bash`, `Read`, `Write`, `Edit`, `Glob`, `Grep`, `WebSearch`, `WebFetch`, `Agent`, `mcp__github__*`

---

## 0. Project Status — READ THIS FIRST

> 📖 **Code map**: [`CODE_REFERENCE.md`](./CODE_REFERENCE.md) is a
> function-by-function reference for the entire codebase (frontend +
> backend) — read it first in any new session to understand what exists
> and where, before grepping/reading source files from scratch.
>
> 📚 **Technical guide**: [`docs/TECHNICAL_GUIDE.md`](./docs/TECHNICAL_GUIDE.md)
> — current architecture, engine map, frontend/backend parity pattern,
> testing strategy, gotchas/tribal knowledge (§7 there), and extension
> recipes. [`AGENTS.md`](./AGENTS.md) is the condensed operating manual
> for any coding agent (reading order, commands, hard rules).

**Active branch**: `main`
**Stack**: React 19 + TypeScript 6 + Vite 8 + Tailwind CSS v4 + Zustand 5 + TanStack Query v5
**React migration**: ✅ COMPLETE (PR #23 merged 2026-05-26)

### Frontend structure
```
frontend/
  src/
    pages/          ← Step1UseCase – Step6Deploy (6-step wizard)
    lib/            ← bom.ts, configgen.ts, products.ts, utils.ts
    hooks/          ← useAlerts, useRca, useZTP, useChecks, useMonitoring, useTopology
    components/
      ui/           ← Badge, Button, Card, Toast
      wizard/       ← Sidebar.tsx (deep-nav with Deploy sub-items)
      HLDTopologyDiagram.tsx  ← pure-SVG HLD topology with packet-flow scenarios
      BackendToggle.tsx       ← useBackendMode() context: { isLive, baseUrl }
      LandingPage.tsx         ← brand logo hero, feature cards, use-case chips
    store/          ← useAppStore (Zustand 5 + persist)
    api/client.ts   ← typed fetch + WebSocket wrapper
    test/           ← 127 Vitest tests across 8 suites
  public/
    favicon.svg     ← circuit-board "N" SVG icon (no thunder symbol)
    logo-brand.jpg  ← brand image: AI robot + "NetDesign AI" + "INTENT-DRIVEN NETWORK AUTOMATION"
```

### Quick start
```bash
git checkout main && git pull origin main
cd frontend && npm ci && npm test   # 127 tests
npm run build                       # Vite build
npm run dev                         # dev server :5173, proxies /api → :8000
```

### Commit format
`feat:`, `fix:`, `chore:`, `docs:`, `test:` — conventional commits
Always work on `main` (not `master` — that is a separate project)

### Branch & merge policy (REQUIRED)
**Everything must end up on `main`.** All work — features, fixes, docs,
autonomous backlog items — is expected to land on the `main` branch and be
deployed from there (netdesignai.com runs from `main`). The standing
expectation:

1. Develop on a short-lived feature branch (e.g.
   `claude/<topic>`), commit + push as you go.
2. When the work is complete and verified (tests + tsc + build green),
   **open a PR to `main` and merge it** — do not leave finished work
   stranded on a feature branch.
3. If a session is handed a specific feature branch in its task setup,
   still merge that branch into `main` once the work is done (squash or
   merge commit), unless the user explicitly says to hold off.
4. **After merge, delete the feature branch** (both local and remote)
   using `git push origin --delete <branch>`. `main` is the single
   source of truth that gets deployed. Stale feature branches cause
   divergence, duplicate commits, and merge confusion.
5. **Never merge `main` back into a feature branch** — this creates
   criss-cross merge histories. Instead, rebase the feature branch on
   `main` before the PR, or simply work directly on `main` if the
   change is small.

### Git identity (REQUIRED for Vercel deployment)
Every commit must use `noreply@anthropic.com` as the author email.
The session-start hook (`.claude/hooks/session-start.sh`) sets this
automatically in remote sessions. If you see "Unverified" warnings
on GitHub, run:
```bash
git config user.email "noreply@anthropic.com"
git config user.name "Claude"
```

---

## 1. Project Identity

| Key | Value |
|-----|-------|
| Name | NetDesign AI (NDAL) |
| Type | Browser-native, AI-powered, intent-driven network design & automation tool |
| Stack | React 19 + TypeScript + Vite (frontend) · FastAPI + Python 3.11 (backend) · Nornir + Netmiko · Claude API |
| Author | Amit Tiwari — solo build via Claude Code |
| Deployment | Docker Compose (local) · Vercel (frontend) · Railway (backend) |
| Repo | https://github.com/Amit33-design/Network-Automation (branch: `main`) |
| Live | https://netdesignai.com |

---

## 2. Architecture

```
INTENT OBJECT (JSON)  ←  single source of truth
       │
       ├─ Step 1: Use Case selection (7 use cases + org details)
       ├─ Step 2: Network Requirements (traffic, protocols, compliance)
       ├─ Step 3: BOM (TanStack Table, port-math sizing, 40+ SKUs)
       ├─ Step 4: Config generation + HLD Topology diagram
       ├─ Step 5: HLD Review / Design Workbench
       └─ Step 6: Deploy & Validate (9 sub-tabs — see below)

Step 6 sub-tabs (sidebar deep-nav via activeDeployTab store field):
  🚀 deploy   — Deploy Pipeline (policy gate, canary, terminal log, Config Automation)
  📡 ztp      — ZTP Provisioning (state-machine visual, fault injection, demo simulation)
  ✅ checks   — Pre/Post Checks (grouped by device, pre→post diff panel)
  🖧 netconf  — NETCONF (interactive XML editor, per-vendor RPC, mock responses)
  📊 monitor  — Monitoring (health polling, alerts, degraded simulation)
  ⚙️ day2ops  — Day-2 Ops (drift detection, re-push, compliance scan)
  🦟 batfish  — Batfish Validate (dry-run validation placeholder)

Observability panel (alongside wizard):
  🔔 Alerts    — useAlerts (TanStack Query, 30 s refetch)
  🔬 RCA       — useRunRca (TanStack Query useMutation)
  🚀 Deploy   — LiveProgressFeed (WebSocket stream)
```

### Supported platforms (config generation)
`NX-OS` · `IOS-XE` · `Arista EOS` · `Juniper JunOS` · `PAN-OS`

### Supported use cases
`campus` · `dc` · `gpu` · `wan` · `multisite` · `multicloud` · `aviatrix`

### Backend API endpoints (FastAPI)
```
GET  /api/alerts              ← AlertsPanel polling
POST /api/rca/analyze         ← RcaPanel mutation
POST /api/generate-configs    ← Step 3 config generation
POST /api/pre-checks          ← Step 6 checks tab
POST /api/post-checks         ← Step 6 checks tab
POST /api/deploy              ← deploy trigger
WS   /ws/deploy/{id}         ← LiveProgressFeed stream
GET  /api/lab/topology        ← demo devices list
POST /api/lab/ztp             ← ZTP simulation
POST /api/lab/checks          ← checks simulation
POST /api/lab/monitoring      ← health simulation
POST /api/ztp/run             ← ZTP run (falls back to client-side sim when not live)
POST /api/checks/pre          ← pre-checks (falls back to client-side sim when not live)
POST /api/checks/post         ← post-checks (falls back to client-side sim when not live)
```

---

## 3. Demo Mode (no backend required)

The app is fully functional without a backend. The `BackendToggle` component
provides `useBackendMode()` context: `{ isLive: boolean, baseUrl: string }`.

When `!isLive`, Step 6 uses client-side simulation functions:

### ZTP simulation (`simulateZTPResult`)
- State machine per device: `REGISTERED → POWERED_ON → DHCP_ACK → SCRIPT_DOWNLOADED → CONFIG_APPLYING → CALLBACK_RECEIVED → VERIFIED → ONLINE`
- Fault injection: specify `failDevice` + `failAt` stage → device gets FAILED event at that stage
- Returns `ZTPResult` with per-device events + summary

### Checks simulation (`simulateChecksResult`)
- 8–12 checks per device across categories: Connectivity, Protocols, Config, Hardware
- Status distribution: ~85% PASS, 10% WARN, 5% FAIL
- Fault injection: `failDevice` + `failCheck` → targeted FAIL injection
- Pre and post results stored separately for delta diff panel

---

## 4. Zustand Store — Key Fields

`frontend/src/store/useAppStore.ts` — Zustand 5 + persist middleware

```typescript
// Navigation
step: number                  // current wizard step (1–6)
setStep(step: number)
nextStep() / prevStep()

// Step 6 sub-tab deep-navigation
activeDeployTab: string       // default: 'deploy' — synced with Sidebar sub-items
setActiveDeployTab(tab: string)

// Step 1 — site / org
useCase: UseCase | ''
scale: Scale                  // 'small' | 'medium' | 'large'
redundancy: Redundancy        // 'single' | 'dual'
compliance: Compliance[]
orgName, orgSize, budgetTier, vendorPrefs, industry, primaryContact

// Step 2 — requirements
trafficPattern, totalEndpoints, bandwidthPerServer, oversubscription
underlayProtocol, overlayProtocols, protoFeatures
firewallModel, redundancyModel, numSites, vpnType, nacOptions

// Design outputs
devices: BOMDevice[]
cabling: CableLink[]
optics: OpticsEntry[]
configs: Record<string, string>

// Policy
customPolicyRules: string     // custom policy rules for deploy gate (M-55)

// Scripts
preCheckScript, postCheckScript, prometheusAlerts
policyBlocks: string[]

// M-11: Multi-cloud fields
cloudProviders, dcTopology, coloProvider, dcEdgeVendor, bgpAsn, orgCidr, aviatrixOptions
```

---

## 5. Intent Object Schema

```jsonc
{
  "use_case": "dc",              // campus|dc|gpu|wan|multisite|multicloud|aviatrix
  "scale": "medium",             // small|medium|large
  "siteCode": "IAD",
  "siteName": "Ashburn DC",
  "redundancy": "dual",          // single|dual
  "appTypes": ["storage","hpc"],
  "compliance": ["PCI","SOC2"],
  "topology": {
    "traffic_pattern": "ew",
    "endpoint_count": 500,
    "bandwidth_gbps": 25,
    "oversubscription": 3
  },
  "protocols": {
    "underlay": "isis",          // isis (DC/GPU) | ospf (campus/WAN)
    "overlay": "vxlan_evpn",
    "features": ["bfd","ecmp","pfc","ecn"]
  },
  "gpu": {
    "transport": "rocev2",       // rocev2|ib|none
    "pfc_priority": 3,           // RoCEv2 priority (no-drop)
    "ecn_dcqcn": true
  }
}
```

---

## 6. Config Generation Rules (configgen.ts)

These 5 rules are tested by 36 Vitest tests. Never break them.

1. **No duplicate blocks** — `mgmtBlock()` called exactly once per device. No appended section.
2. **Real firewall configs** — Cisco = IOS-XE ZBF (`zone security`, `zone-pair`, `policy-map type inspect`); Palo Alto = PAN-OS set commands.
3. **No hardcoded secrets** — all credentials use `<CHANGE-ME-*>` placeholders.
4. **Single underlay** — IS-IS for DC/GPU spine-leaf; OSPF for WAN/campus. Never both.
5. **GPU QoS** — PFC priority 3 no-drop (RoCEv2), ECN on lossy queues, WRED, RDMA 60% BW, `pfc-watchdog`, DCQCN.

Run `cd frontend && npm test` after any configgen.ts change to verify all 36 pass.

---

## 7. Constraint Rules — Intent Coherence

```javascript
const CONSTRAINTS = [
  {
    id: "R-01", severity: "error",
    check: (i) => i.protocols.underlay === "eigrp" && i.protocols.overlay === "vxlan_evpn",
    msg: "EIGRP cannot underlay VXLAN/EVPN — EVPN requires BGP as control plane.",
    fix: "Change underlay to BGP."
  },
  {
    id: "R-02", severity: "error",
    check: (i) => i.protocols.overlay === "geneve" && i.vendors.includes("cisco"),
    msg: "GENEVE is not supported on Cisco IOS-XE or NX-OS in hardware.",
    fix: "Use VXLAN, or switch to Linux-based SONiC."
  },
  {
    id: "R-03", severity: "error",
    check: (i) => i.protocols.features.includes("flowspec") && i.protocols.underlay !== "bgp",
    msg: "FlowSpec (BGP-FS) requires BGP as underlay.",
    fix: "Change underlay to BGP."
  },
  {
    id: "R-04", severity: "error",
    check: (i) => i.topology.redundancy === "full" && i.protocols.underlay === "static",
    msg: "Static routing cannot provide full redundancy.",
    fix: "Use BGP or OSPF with BFD."
  },
  {
    id: "R-05", severity: "warning",
    check: (i) => i.use_case === "campus" && i.protocols.underlay === "isis",
    msg: "IS-IS is uncommon for campus. CVD/AVD recommend OSPF.",
    fix: "Consider OSPF for campus LAN."
  },
  {
    id: "R-06", severity: "warning",
    check: (i) => i.gpu?.transport === "ib" && !i.vendors?.includes("nvidia"),
    msg: "InfiniBand requires NVIDIA Quantum switches.",
    fix: "Add NVIDIA, or use RoCEv2 for Ethernet-based GPU fabric."
  }
]
```

---

## 8. Port-Math BOM Formulas

```javascript
// lib/bom.ts — always derive quantities from port math, never hardcode
function calculateBOM(intent, leafSku, spineSku) {
  const { endpoint_count, bandwidth_gbps, oversubscription } = intent.topology

  // Leaf count (always even for HA)
  const rawLeaves = Math.ceil(endpoint_count / leafSku.downlink_count)
  const leafCount = rawLeaves % 2 === 0 ? rawLeaves : rawLeaves + 1

  // Uplink validation
  const serverCapacityPerLeaf = leafSku.downlink_count * bandwidth_gbps
  const uplinksNeeded = Math.ceil(serverCapacityPerLeaf / oversubscription / leafSku.uplink_speed_gbps)

  // Spine count (minimum 2)
  const totalLeafUplinks = leafCount * uplinksNeeded
  const spineCount = Math.max(Math.ceil(totalLeafUplinks / spineSku.port_count), 2)

  return { leafCount, spineCount, uplinksPerLeaf: uplinksNeeded }
}
```

---

## 9. Platform-Native Rollback

```python
ROLLBACK_STRATEGIES = {
    "nxos":  { "pre": "checkpoint pre-deploy-{ts}",
               "exec": "rollback running-config checkpoint pre-deploy-{ts} atomic" },
    "iosxe": { "pre": "copy running-config flash:pre-deploy-{ts}.cfg",
               "exec": "configure replace flash:pre-deploy-{ts}.cfg force" },
    "eos":   { "pre": "copy running-config checkpoint://pre-deploy-{ts}",
               "exec": "rollback clean-config checkpoint://pre-deploy-{ts}" },
    "junos": { "deploy_cmd": "commit confirmed 5" },  # auto-rollback if not confirmed
    "sonic": { "pre": "config save /etc/sonic/config_db_pre_{ts}.json",
               "exec": "config load /etc/sonic/config_db_pre_{ts}.json" }
}
```

---

## 10. EVPN Config Reference — NX-OS Complete Leaf Template

```
feature bgp
feature nv overlay
feature vn-segment-vlan-based
nv overlay evpn

vlan {vlan_id}
  vn-segment {l2vni}

interface nve1
  no shutdown
  host-reachability protocol bgp
  source-interface loopback1
  member vni {l2vni}
    ingress-replication protocol bgp
  member vni {l3vni} associate-vrf

vrf context {vrf_name}
  vni {l3vni}
  rd auto
  address-family ipv4 unicast
    route-target both auto evpn

interface Vlan{vlan_id}
  no shutdown
  vrf member {vrf_name}
  ip address {anycast_gw_ip}/{prefix}
  fabric forwarding mode anycast-gateway

router bgp {leaf_asn}
  bestpath as-path multipath-relax
  bestpath compare-routerid
  template peer SPINES
    remote-as {spine_asn}
    timers 3 9
    advertisement-interval 0
    bfd
    send-community extended
    address-family l2vpn evpn
      send-community extended
  neighbor {spine_p2p_ip}
    inherit peer SPINES

evpn
  vni {l2vni} l2
    rd auto
    route-target import auto
    route-target export auto
```

---

## 11. ZTP Architecture

```
State machine per device:
  REGISTERED → POWERED_ON → DHCP_ACK → SCRIPT_DOWNLOADED →
  CONFIG_APPLYING → CALLBACK_RECEIVED → VERIFIED → ONLINE | FAILED

ZTP Provisioning tab features:
  - Device list from BOM store (expanded by count, capped at 4 per model)
  - Fault injection: select fail device + fail stage
  - Per-device state-machine visual: horizontal step strip
    (green=done, yellow=current, red=failed, gray=pending)
  - Events table with timestamps
  - Demo simulation when backend not live (simulateZTPResult)

API endpoints:
  POST /api/ztp/register    ← pre-register device
  POST /api/ztp/callback    ← device calls when ZTP completes
  GET  /api/ztp/state       ← per-device provisioning state
  POST /api/ztp/run         ← run ZTP (client fallback when not live)

Day-0 bootstrap (management plane ONLY):
  mgmt IP + gateway · SSH v2 only · NTP · Syslog → tool IP
  LLDP enabled · hostname · local credentials · callback URL
  NO BGP, NO VLANs, NO VXLAN, NO ACLs

Day-N: full production config pushed after VERIFIED state
```

---

## 12. Pre/Post Checks Architecture

```
Check categories per device (8–12 checks):
  Connectivity : ICMP reachability, management SSH, LLDP neighbors
  Protocols    : BGP session state, OSPF adjacency, interface state
  Config       : Hostname match, running vs startup diff, ACL presence
  Hardware     : CPU/memory thresholds, interface error counters, power/fan status

Display:
  - Grouped by device (expandable rows)
  - Summary pill badges: PASS (green) / WARN (yellow) / FAIL (red) counts
  - Pre→Post delta panel when both phases completed (highlights changed checks)
  - Demo simulation (simulateChecksResult) when backend not live

API endpoints:
  POST /api/checks/pre      ← pre-checks
  POST /api/checks/post     ← post-checks
```

---

## 13. NETCONF Interactive Panel

```
Controls:
  Device selector    ← dropdown from BOM devices
  Operation          ← get-config | edit-config | get | lock | unlock
  Datastore          ← running | candidate | startup
  XML editor pane    ← pre-populated per vendor (JunOS/IOS-XE/EOS/NX-OS) and operation
  Execute (Demo)     ← shows mock NETCONF response (<ok/> or realistic config XML)
  Download Script    ← downloads full NETCONF Python script

Vendor XML patterns:
  JunOS   — <get-configuration> with <format>text</format>
  IOS-XE  — ietf-interfaces YANG model
  EOS     — <get-config> with arista-specific namespaces
  Generic — RFC 6241 standard RPC
```

---

## 14. Config Automation Section (Deploy Pipeline tab)

Three sub-tabs inside the "Config Automation" section at the bottom of the Deploy Pipeline:

### Ansible Tower / AWX
- Tower URL input (default: `http://tower.corp.local`)
- Job Template selector: Deploy Network Config | ZTP Bootstrap | Pre-check Baseline | Post-check Validation | Config Rollback
- Extra vars editor: JSON pre-populated from intent (`site_code`, `use_case`, `devices`)
- Launch Job button (demo: fake job ID + status progression)
- Download Ansible Inventory (INI format from BOM devices)
- Download Playbook (existing netmiko scripts)

### Terraform
- Provider selector: Cisco NSO | Netbox | Nautobot | Ansible | Generic
- Shows `main.tf`, `variables.tf`, `terraform.tfvars` snippets for selected provider
- Download all three files
- "Terraform Plan (Demo)" shows realistic plan output

### Manual / Script
- Script type: Push Configs | Pre-check | Post-check | Rollback
- Shows existing Python netmiko scripts prominently
- Copy + Download buttons

---

## 15. Policy & Approval Gate (Deploy Pipeline tab)

```
Panel appears before "Start Deployment" button:
  ✅ Change window: Business hours (Mon–Fri 06:00–22:00)
  ✅ Peer review: Required (0 of 1 approver confirmed)
  ⚠️  Blast radius: N devices (>3 triggers approval gate)
  ✅ Rollback plan: Checkpoint backup strategy selected

  [ ] I confirm this change has been reviewed  ← checkbox
                                  [Approve & Lock] ← button

Start Deployment button is DISABLED until policyApproved = true.
Reset button clears policyApproved and policyConfirmed.
Custom rules drawn from useAppStore().customPolicyRules (M-55).
```

---

## 16. HLD Topology Diagram (`HLDTopologyDiagram.tsx`)

```
Pure SVG — no react-flow, no d3, no cytoscape.

Features:
  - Multi-layer topology (core/spine/leaf/access/firewall/wan-edge)
  - Packet-flow scenarios (clickable flows highlight active path)
  - "Primary Path Only" toggle (shows/hides non-flow devices when flow active)
  - Device-inspect panel on click (shows hostname, role, IP, protocols)
  - Cloud provider node overlays for multicloud use case
  - Animated ambient particles on links

SVG sizing fix (responsive):
  - No fixed width/height attrs on <svg>
  - style={{ width: '100%', height: 'auto', display: 'block' }}
  - viewBox set from computed topo dimensions

Non-flow nodes: always fully visible (no dimming/opacity reduction).
```

---

## 17. Sidebar Deep-Navigation

`frontend/src/components/wizard/Sidebar.tsx` — "Deploy & Validate" section
expands into 7 sub-items when step === 6 (or user expands):

```typescript
const DEPLOY_SUB_ITEMS = [
  { tab: 'deploy',   icon: '🚀', label: 'Deploy Pipeline'  },
  { tab: 'ztp',      icon: '📡', label: 'ZTP Provisioning' },
  { tab: 'checks',   icon: '✅', label: 'Pre/Post Checks'  },
  { tab: 'netconf',  icon: '🖧', label: 'NETCONF'          },
  { tab: 'monitor',  icon: '📊', label: 'Monitoring'       },
  { tab: 'day2ops',  icon: '⚙️', label: 'Day-2 Ops'       },
  { tab: 'batfish',  icon: '🦟', label: 'Batfish Validate' },
]
```

Click handler: `setStep(6); setActiveDeployTab(sub.tab); onClose?.()`
Active style: `step === 6 && activeDeployTab === sub.tab`
Indentation: `pl-8` to nest under group header

---

## 18. BGP Timer Presets

```javascript
const BGP_TIMER_PRESETS = {
  dc_aggressive:  { keepalive: 3,  hold: 9,   adv_interval: 0,  note: "Use with BFD" },
  wan_standard:   { keepalive: 10, hold: 30,  adv_interval: 5 },
  conservative:   { keepalive: 60, hold: 180, adv_interval: 30, note: "Default — avoid in DC" }
}
// Warn if use_case=dc and timers=conservative
```

---

## 19. Monitoring Stack

```yaml
# Add to docker-compose.local.yml
victoriametrics:
  image: victoriametrics/victoria-metrics:latest
  ports: ["8428:8428"]
grafana:
  image: grafana/grafana:latest
  ports: ["3000:3000"]
snmp-exporter:
  image: prom/snmp-exporter:latest
  ports: ["9116:9116"]
```

Alert groups: BGP sessions/prefixes, interface errors/utilization, CPU/memory,
device reachability, RoCEv2 CNP rate (GPU), PFC watchdog events (GPU).

---

## 20. Known Gaps (open items)

All items below are **open** (not yet implemented in the React wizard).
Use gap IDs in commit messages and conversations.

| ID | Gap | Priority |
|----|-----|----------|
| G-A1 | ✅ 2026-06-11 Intent NLP parser — free-text → Step 1 form fields (Claude API) | P1 |
| G-A2 | ✅ 2026-05-29 Professional HLD diagram — all layers interlinked, packet-flow scenarios, device-inspect panel | P1 |
| G-A3 | ✅ 2026-05-29 Batfish/pyATS dry-run validation placeholder tab (Batfish Validate in Step 6) | P1 |
| G-A4 | ✅ 2026-06-12 Config drift detection (running vs intended config text diff) — `POST /api/drift/config` (`backend/config_drift.py`) + Day-2 Ops "Config Drift Detection" UI; v1 slice — inline remediation tracked separately as G-A16 | P1 |
| G-A5 | ✅ 2026-05-29 Canary deployment (1 device first, confirm gate) — canary mode in Deploy Pipeline | P1 |
| G-A6 | ✅ 2026-06-12 ZTP file server (nginx + TFTP in docker-compose) — `ztp-files` (nginx, HTTP :8069) + `ztp-tftp` (`atmoz/tftpd`, UDP :69) services on a shared `ztp_files` volume; `backend/ztp/file_export.py` writes Day-0 configs/scripts, `POST /ztp/export-files` regenerates the tree, `generate_dhcp_config(..., tftp=True)` emits TFTP-relative filenames | P1 |
| G-A7 | ✅ 2026-06-13 Embedded monitoring stack (VictoriaMetrics + Grafana auto-provision) — `victoriametrics` service (long-term TSDB, `--retentionPeriod=12`, `vmdata` volume) in `docker-compose.yml` (always-on) + `docker-compose.dist.yml` (observability profile); Prometheus `remote_write`→VM in both `backend/prometheus/prometheus.yml` & `ops/prometheus.yml`; VM auto-provisioned as a 2nd Grafana datasource (`backend/grafana/.../datasources/prometheus.yml` + new `ops/grafana/datasources/datasources.yaml`); snmp-exporter split out as G-A18 | P1 |
| G-A8 | ✅ 2026-06-13 gNMI / streaming telemetry — **already implemented**: `backend/telemetry/gnmi_collector.py` (`TelemetryCollector`/`DeviceTarget`, OpenConfig subscriptions → `prometheus_client` metrics) wired into the app lifespan (`main.py` startup `.start()` / shutdown `.stop()`); collector configs generated by `lib/telemetry-gen.ts` (gnmic.yml, telegraf-gnmi.conf — C1). Stale "SNMP polling only" description | P2 |
| G-A9 | ✅ 2026-06-18 IOS-XR platform support (SP/WAN — SR-MPLS, L3VPN) — `iosxrPeConfig()` in `configgen.ts` emits true IOS-XR syntax (GigabitEthernet0/0/0/0, Loopback0, `!` separators, `route-policy`, IS-IS+SR `prefix-sid index` + TI-LFA, `vrf` L3VPN import/export RTs, `router bgp ... address-family vpnv4 unicast` RR + PE-CE eBGP, gNMI telemetry); `isIosXrPlatform()` dispatch (features `IOS-XR` or model ASR 9xxx/NCS/CRS/IOS-XRv); ASR 9904 + NCS 540 SKUs in `products.ts`; single underlay IS-IS+SR (no OSPF); 9 new tests | P2 |
| G-A10 | ✅ 2026-06-18 Private 5G / O-RAN use case (eCPRI, PTP timing) — new `oran` UseCase end-to-end: 7 O-RAN products (O-CU/O-DU/O-RU/fronthaul-sw/midhaul-rtr/5GC-UPF/PTP-GM) in `products.ts`; SCALE_DEFS + PREFERRED_PRODUCTS + ROLE_CODE + power/rack maps in `bom.ts`; 7 config generators in `configgen.ts` (`oranConfig` dispatch via `isOranSubLayer`): O-CU (F1/E1/NG SCTP), O-DU (eCPRI 7.2x split, n78 TDD, FAPI/L1), O-RU (64T64R mMIMO, beamforming, ZTP), fronthaul switch (PTP transparent-clock, eCPRI C7 QoS, PFC), midhaul router (PTP boundary-clock, IS-IS+SR, SyncE, telemetry), 5GC UPF (N3/N6/N9/N4, DPDK, 5QI), PTP grandmaster (GNSS, G.8275.1, SyncE PRC); HLD (`buildORANTopology`) + LLD (`buildORANLLD`) diagram builders; Step 1 use-case tile; 34 tests | P2 |
| G-A11 | ✅ 2026-06-18 Storage networking use case (NVMe-oF, FCoE, iSCSI) — `nxosStorageBlock(appTypes)` + `aristaStorageBlock(appTypes)` in `configgen.ts`: NX-OS FCoE (VSAN 100, vfc1, FIP snooping) + iSCSI VLAN 201 + NVMe-oF VLAN 202 + storage QoS (PFC pri 6, ACL-ISCSI port 3260, PM-STORAGE-QUEUING) + jumbo MTU; Arista same minus FCoE; wired into `nxosLeafConfig`/`aristaLeafConfig` via `appTypes` param; 19 tests | P2 |
| G-A12 | ✅ 2026-06-18 SD-WAN design (vEdge/vSmart/vBond architecture) — `sdwanEdgeConfig()` cEdge/vEdge config (system/site-id/org, VPN 0 transport dual-WAN IPSec tunnels, VPN 512 mgmt, VPN 1+2 service, OMP, zone-based FW, app-aware routing with SLA classes, DPI QoS); `sdwanControllerConfig()` for vManage/vSmart/vBond (OMP RR send-path-limit/ecmp-limit, vBond local orchestration, vManage NMS+VPN 512); `isSdWanEdge()` dispatch; BOM: `overlayProtocols` param on `buildDeviceList`/`buildBOM` injects vManage(1)+vSmart(2 HA)+vBond(2 HA) + swaps edges to Catalyst 8300 cEdge; 4 new SKUs (vManage, vSmart, vBond, Cat 8300); 28 tests | P2 |
| G-A13 | ✅ 2026-06-18 TCO / 3-year cost model in BOM — `computeTCO(devices, opts?)` in `bom.ts` (`TCOModel`/`TCOOpts`/`DEFAULT_TCO_OPTS`): capex (Σ device price) + 3-yr opex = power (ΣpowerW→kWh/yr × PUE 1.5 × $0.12/kWh, per-model lookup from PRODUCTS) + support (15%/yr × capex) + rack/colo (RU by subLayer × $150/RU/mo); per-category + byYear breakdown, all rates configurable. Step 4 Summary tab "3-Year Total Cost of Ownership" card w/ assumptions small-print; 11 tests | P2 |
| G-A14 | ✅ 2026-06-18 Rack layout and cable schedule in BOM — `RackElevation.tsx` pure-SVG 42U rack elevation with role-ordered device placement, power bar, color-coded by subLayer; `computeRackLayout()` assigns devices to racks with auto-overflow; `buildCableSchedule()` generates per-port cable runs; cable schedule + rack assignment tables; integrated as "Rack & Cabling" tab in Step 4; 11 tests | P2 |
| G-A15 | ✅ 2026-06-13 Intent NLP: free-text → structured wizard fields via Claude API — **duplicate of G-A1** (implemented 2026-06-11: `parseIntent`/`IntentParseResult` + `POST /api/intent/parse`) | P1 |
| G-A16 | ✅ 2026-06-13 Config drift detection: running vs intended diff with inline remediation — `POST /api/drift/remediate` (`config_drift.generate_remediation`/`build_remediation`, platform-aware Cisco `no`/Junos `set`+`delete`, restore-then-prune) + Day-2 Ops "Inline remediation" UI (per-device command blocks, copy/download); generation-only, no auto-push | P1 |
| G-A17 | ✅ 2026-06-18 SNMP exporter for monitoring stack — `genSNMPExporterConfig()` generates `snmp.yml` with SNMPv3 auth + 5 modules (IF-MIB, HOST-RESOURCES, ENTITY-SENSOR, BGP4, TCP/UDP); `genSNMPPrometheusJob()` generates Prometheus scrape jobs with relabel config routing through snmp-exporter:9116; `snmp-exporter` docker-compose service (prometheuscommunity/snmp-exporter:v0.26.0); download buttons in Step 6 Monitoring tab; 9 tests | P2 |
| G-A18 | ✅ 2026-06-17 LLD (Low-Level Design) diagrams for all 7 use cases — `LLDTopologyDiagram.tsx` pure-SVG component with per-device IP addresses, interface mappings, VLANs, config snippets, port-to-port link labels, physical cabling matrix; 7 builders (DC, Campus, GPU, WAN, Multisite, Multicloud, Aviatrix); integrated as "Low Level Design" tab in Step 4 Network Design | P1 |
| G-A19 | ✅ 2026-06-18 Troubleshooting Tooling Engine — symptom-driven diagnostic playbooks for 8 categories (bgp_down, ospf_adjacency, interface_flap, high_latency, packet_loss, high_cpu, vxlan_evpn, pfc_rocev2 + generic fallback); platform-specific show commands (NX-OS/IOS-XE/EOS/JunOS), ranked likely causes w/ confidence, remediation steps. `backend/troubleshoot.py` + `POST /api/troubleshoot` (57 pytest) + new "🩺 Troubleshoot" Step 6 sub-tab w/ demo-mode `simulateTroubleshoot()` + `useTroubleshoot` hook | P1 |

---

## 21. Implementation Rules

1. Run `cd frontend && npm test` after every change to `lib/configgen.ts` — 36 tests cover all config rules.
2. New backend types go in `frontend/src/types/index.ts`.
3. All server state uses TanStack Query (`useQuery` / `useMutation`) — no `useEffect + fetch`.
4. New UI components go in `frontend/src/components/ui/` (Badge, Button, Card, Toast pattern).
5. Never hardcode device counts — use `buildDeviceList()` in `lib/bom.ts`.
6. Secrets always use `<CHANGE-ME-*>` — never hardcode credentials in generated configs.
7. IS-IS for DC/GPU underlay; OSPF for WAN/campus. Never emit both in one config.
8. Demo mode: when `!isLive` (from `useBackendMode()`), use client-side simulation instead of API calls.
9. No new npm packages for UI — pure React + Tailwind only (no react-flow, d3, cytoscape, etc.).
10. `activeDeployTab` in Zustand store (not local state) enables sidebar-to-Step6 deep-linking.

---

## 22. Enterprise Upgrade Tracker (2026-06-11 →)

Working backlog for the "enterprise-grade" pass requested 2026-06-11
(config-gen topology-awareness, NetBox-driven ZTP, monitoring, HLD/design
polish). Any session picking this up should scan the status column, pick
the next `[ ]` item, implement + test + commit + push to
`claude/network-automation-enterprise-lifybd`, then flip the row to `[x]`
with the commit hash. Keep this table in sync — it is the single source of
truth for resuming this work after a context reset.

Status legend: `[ ]` pending · `[~]` in progress · `[x]` done (commit hash)

### A. Config generation — topology-aware (`frontend/src/lib/configgen.ts`)

| # | Item | Status | Notes |
|---|------|--------|-------|
| A1 | NX-OS leaf vPC domain: pair-based (`Math.floor(idx/2)+1`) instead of per-device; derive peer hostname + role priority | [x] | `nxosLeafConfig()`, `leafPairInfo()` helper |
| A2 | Arista leaf MLAG config (currently absent) | [x] | `aristaLeafConfig()`, uses `leafPairInfo()` helper |
| A3 | Cisco campus distribution/access: dedicated config generator (HSRP/FHRP, STP priority hierarchy, IGMP snooping, voice/data VLANs) — replace `iosxeWanConfig` dispatch for `distribution`/`access` | [x] | new `iosxeCampusConfig()`; `generateConfig`/`generateAllConfigs` now take `appTypes` |
| A4 | Arista gNMI / eAPI telemetry block (currently none) | [x] (`2643316`) | `aristaTelemetryBlock()` used by `aristaSpineConfig`/`aristaLeafConfig` |
| A5 | Topology-driven uplink counts (consume `buildDeviceList()` port-math instead of static comments) | [x] (`5b163df`) | `closFabricLinks()`/`renderNxosFabricLinks()`/`renderAristaFabricLinks()`; `generateConfig`/`generateAllConfigs` now take `allDevices` |
| A6 | IPv6 dual-stack underlay (stretch) | [x] (`d3165bb`) | NX-OS + Arista IS-IS spine-leaf (loopbacks + fabric P2P links), gated by `protoFeatures.includes('IPv6 Dual-Stack')`; OSPFv3 campus/WAN is a possible follow-up |
| A7 | Multisite EVPN DCI route-targets (stretch) | [x] (`35035f1`) | `DCI_RT_ASN=65100`; NX-OS + Arista leaf emit stretched `65100:<vni>` RTs alongside site-local RTs when `useCase==='multisite'`; also added missing EVPN MAC-VRF blocks + fixed NVE VNI roles |

Run `cd frontend && npm test` after each change in this section (36+ existing
config-gen tests must keep passing; add new tests alongside).

### B. ZTP + NetBox enterprise integration

| # | Item | Status | Notes |
|---|------|--------|-------|
| B1 | NetBox/Nautobot inventory import panel (Step 1) — port `src/js/netbox.js` to React/TS | [x] (`5ef5d88`) | `lib/netbox.ts` + `NetBoxImportPanel.tsx` in Step 1; imported devices in new `netboxDevices` store field for B2 |
| B2 | Wire ZTP device list (Step 6 ZTP tab) to optional NetBox-imported inventory | [x] (`e64b529`) | Device Source toggle in ZTP tab; `simDevices` consumes `netboxDevices` (also drives checks/monitoring demo lists) |
| B3 | Backend: ZTP→NetBox status sync + DHCP reservations via `backend/integrations/netbox.py` (stretch) | [x] (`c049627`) | `sync_ztp_status()` + `create_dhcp_reservation()`; wired into `/ztp/register`, `/ztp/register/bulk`, `/ztp/checkin` (fire-and-forget, gated by `ZTP_NETBOX_ORG` env) |

### C. Monitoring improvements

| # | Item | Status | Notes |
|---|------|--------|-------|
| C1 | Telemetry config generation: Prometheus alert rules, Grafana dashboard JSON, gNMI collector config, SNMP/syslog/NetFlow — port from `src/js/telemetry.js` | [x] | `frontend/src/lib/telemetry-gen.ts` + Step6Deploy Monitoring tab "Observability Downloads" buttons (gnmic.yml, telegraf-gnmi.conf, prometheus-alerts.yml, grafana-dashboard.json); SNMP/syslog/NetFlow already covered by M-51/M-52 |
| C2 | HLD topology health overlay — color nodes by `useMonitoring()` status, click drill-down | [x] (`826c75c`) | `HLDTopologyDiagram.tsx` — self-contained `simulateNodeHealth()`, "🩺 Health Overlay" toggle, status badges + "Live Health" drill-down panel |
| C3 | Anomaly detection (z-score baselines) (stretch) | [x] (`67f161b`) | `backend/telemetry/anomaly.py` — `AnomalyDetector` rolling z-score; `GET /api/anomalies` in `main.py` |
| C4 | Unify the HLD health overlay onto the shared monitoring engine (T-series) — `simulateNodeHealth()` had its own duplicated health thresholds/alert-text (cpu>85→down, cpu>65→degraded…), drifting from `lib/monitoring.ts`. It now builds a `DeviceMetrics` from its deterministic generation and delegates status+alerts to `evaluateDevice(...)`, so the design-time overlay and the Step 6 Monitoring tab agree on health semantics. Added an `expectsBgp` param to `evaluateDevice` (overrides the name/role routing heuristic — an `edge-fw` name would otherwise false-match the "edge" hint); the overlay passes `HEALTH_BGP_LAYERS.has(layer)` explicitly. 2 new tests | [x] | `HLDTopologyDiagram.tsx` `simulateNodeHealth` + `lib/monitoring.ts` `evaluateDevice(expectsBgp?)`; `monitoring.test.ts` (+2); 1111 tests |

### D. Enterprise HLD / design polish

| # | Item | Status | Notes |
|---|------|--------|-------|
| D1 | HLD diagram + design summary reflect computed topology (MLAG pairs, FHRP VIPs, DCI links) once A1–A3 land | [x] (`e3492a7`) | `pairInfo()` + node annotations/peer-links in `HLDTopologyDiagram.tsx`; `genComputedTopology()` + summary card in `Step4NetworkDesign.tsx`; exported `haPairInfo`/`DCI_RT_ASN` from `configgen.ts` |
| D2 | LLD diagram vendor-awareness — the LLD builders (`buildCampusLLD`, `buildWANLLD`) received the BOM `devices` array but ignored it (`_devices`) and hardcoded Cisco SKUs (C9500/C9300/ASR), so picking Juniper/Arista/Nokia showed wrong hardware in the Low-Level Design (inconsistent with the HLD, which already derives from BOM per E3). Add shared `bomRole(devices, subLayer, fallback)` helper; campus core/distribution/access/wan-edge + WAN PE routers now derive vendor/model/hostname from the BOM (fallback to the Cisco defaults only when the BOM lacks that role); 5 new tests | [x] | `LLDTopologyDiagram.tsx`; new `test/LLDTopologyDiagram.test.tsx` (5) |
| D3 | HLD diagram vendor-awareness for firewall / WAN-edge / core — the HLD already derived spine/leaf/dist/access from the BOM (E3/D1) but still hardcoded the **firewall** (PA-5450/PA-3430), **wan-edge** (ASR-1002-HX/ASR-1001X/ASR-9001), and campus **core** (C9500-32QC) nodes, so picking Fortinet/Juniper/etc. showed a Palo Alto firewall + Cisco routers in the most-viewed diagram. `buildDCTopology`/`buildCampusTopology`/`buildWANTopology` now derive firewall + wan-edge (+ campus core) vendor/model from the BOM (Cisco/Palo-Alto SKUs are fallback only); 4 new tests | [x] | `HLDTopologyDiagram.tsx`; `test/HLDTopologyDiagram.test.tsx` (16→20) |
| D4 | LLD vendor-awareness for the remaining use cases (multisite / multicloud / aviatrix) — these LLD builders still ignored `devices` (`_devices`) and hardcoded Cisco N9K/ASR. `buildMultisiteLLD` now derives spine/leaf + DCI-gateway vendor/model from the BOM (keeps site-specific hostnames; DCI follows wan-edge → spine vendor fallback); `buildMulticloudLLD` derives the on-prem DC spine; `buildAviatrixLLD` derives the on-prem DC-edge routers from BOM wan-edge. Cloud-native nodes (AWS/Azure/GCP/Aviatrix) stay provider-native. Completes diagram vendor-correctness across all 8 use cases (HLD + LLD); 4 new tests | [x] | `LLDTopologyDiagram.tsx`; `test/LLDTopologyDiagram.test.tsx` (5→9) |

### E. Dead-code / consistency cleanup (sourced 2026-06-18 — §20+§22 A–D exhausted)

| # | Item | Status | Notes |
|---|------|--------|-------|
| E1 | Remove LEGACY/UNUSED wizard pages + nav superseded by Step6Deploy sub-tabs / Sidebar (`Step4ZTP.tsx`, `Step5Checks.tsx`, `Step6Monitor.tsx`, `WizardNav.tsx`) — only referenced by `e2e-features.test.ts`; fix that test to assert the real live page set | [x] (`f86ace8`) | files deleted; `e2e-features.test.ts` "App structure" now lists the 6 live pages (Step1UseCase, Step2Requirements, Step2Design, Step4NetworkDesign, Step3Config, Step6Deploy) + drops WizardNav; CODE_REFERENCE.md LEGACY sections removed; live hooks (`useRunZTP`/`useRunChecks`/`usePollMonitoring`) retained (still used by Step6Deploy) |
| E2 | Fix stale "Next: ZTP →" button label on the Config Gen page (Step3Config, wizard step 5) — actual next step is Step 6 Deploy & Validate | [x] | now "Next: Deploy & Validate →" (matches Sidebar label); CODE_REFERENCE.md note updated |
| E3 | Fix label/vendor correctness bugs at large scale (reported on a 2048-GPU design): (a) `rackLabel` hostname generator overflowed past `Z` into ASCII symbols (`[ \ ] ^ _`) for >26 leaf pairs; (b) `computeRackLayout` rack labels had the same overflow; (c) GPU HLD/LLD builders hardcoded NVIDIA spine/leaf instead of the BOM vendor/model | [x] | new exported `alphaLabel()` bijective base-26 (A–Z, AA, AB…) in `bom.ts`, used by `rackLabel` + `RackElevation.computeRackLayout`; `buildGPUTopology`/`buildGPULLD` now derive spine/leaf vendor+model+hostname from the BOM (fallback to NVIDIA only when absent); `haPairInfo` unaffected (still keys off trailing `01`/`02`); 6 regression tests in `bom.test.ts` |

### F. NetBox / Nautobot parity — IPAM (sourced 2026-06-18)

| # | Item | Status | Notes |
|---|------|--------|-------|
| F1 | IPAM source-of-truth export — push the computed IP/VLAN/prefix plan to NetBox/Nautobot as bulk-import CSVs | [x] | new `lib/ipam.ts` (single source of truth): moved `genIPBlocks`/`genIPRows`/`genVLANs`/`genVNIs` out of `Step4NetworkDesign.tsx` + added `toNetBoxPrefixCsv`/`toNetBoxVlanCsv`/`toNetBoxIpAddressCsv`/`buildNetBoxIpamExport` (NetBox 3.x/4.x ipam.prefix/vlan/ipaddress headers, CIDR validation, de-dup, RFC-4180 quoting); 3 export buttons in Step 4 "IP Plan" tab; 13 tests in `test/ipam.test.ts` |
| F2 | DCIM cable-plant export — devices + IPAM synced to NetBox but the physical layer (interfaces + cables) did not. New `lib/netbox-dcim.ts`: `expandCablePlan(devices, cabling)` (pure mirror of `RackElevation.buildCableSchedule` — expands the aggregate `CableLink` plan into concrete leaf×spine runs with UNIQUE sequential per-device interface names `Ethernet1/N`), `toNetBoxDeviceCsv`/`toNetBoxInterfaceCsv`/`toNetBoxCableCsv` (NetBox 4.x `dcim.device`/`dcim.interface`/`dcim.cable` headers, `side_a/side_b` interface endpoints), `netboxInterfaceType(speed)` (400G→qsfpdd, 100G→qsfp28, 25G→sfp28…) + `netboxCableType(cableType)` (DAC→dac-passive, AOC, SMF/MMF, Cat6) enum mappers, `buildNetBoxDcimExport`. 3 export buttons in Step 4 "IP Plan" tab; 9 tests in `test/netbox-dcim.test.ts` | [x] | `lib/netbox-dcim.ts` + `Step4NetworkDesign.tsx`; 1134 tests, tsc + build green |
| F3 | DCIM rack + device-position export — completes the physical-layer story: F2 exported devices/interfaces/cables but not racks or device placement. `lib/netbox-dcim.ts` gains `RackExport`/`RackExportSlot` structural types (assignable from `RackElevation.computeRackLayout` output without importing a component), `netboxRackPosition(slot, totalU)` (converts the top-counted 1-based `startU` to NetBox's bottom-counted lowest-occupied-U `position`), `toNetBoxRackCsv` (`dcim.rack`: `name,site,status,u_height`), and `toNetBoxDeviceCsv`/`buildNetBoxDcimExport` gain an optional `racks` param — device CSV adds `rack,position,face` columns (empty for unplaced devices; original header unchanged without racks). "↓ Racks CSV" button + rack count in the Step 4 IP Plan DCIM card; 5 new tests | [x] | `lib/netbox-dcim.ts` + `Step4NetworkDesign.tsx`; `netbox-dcim.test.ts` 9→14; 1148 tests, tsc + build green |

### G. Rack model — ToR + GPU compute (sourced 2026-06-18)

| # | Item | Status | Notes |
|---|------|--------|-------|
| G1 | ToR + GPU compute server rack model — derive compute servers from endpoint count (2048 GPUs → 256 servers), ToR-based rack placement (leaf MLAG pair + N servers per rack), spines in dedicated network rack(s) | [x] | new `gpu-server-4u` product (4U, 8×H100, 6.5kW, $150k); `GPUS_PER_SERVER=8` constant; GPU compute injection in `buildDeviceList`; sequential hostnames (`GPU-001`); `computeToRLayout` in `RackElevation.tsx` (10 servers/rack); SVG capped at 12 racks; 13 new tests |

### H. Design export/import & documentation (sourced 2026-06-18)

| # | Item | Status | Notes |
|---|------|--------|-------|
| H1 | Design export (JSON + Markdown report) and import — full intent+BOM+configs serialization, round-trip validation, Markdown design report with TCO | [x] | new `lib/design-export.ts` (`serializeDesign`/`validateDesignImport`/`applyDesignImport`/`buildDesignMarkdown`/`downloadDesignJSON`/`downloadDesignMarkdown`); 3 export/import buttons in Step 4 Summary tab; 18 tests in `test/design-export.test.ts` |
| H2 | Compliance Scanner — framework-aware design validation (PCI/HIPAA/SOC2/FedRAMP/ISO27001/NIST CSF) with per-control pass/fail/warn, score, and exportable report | [x] | new `lib/compliance-scan.ts` (`runComplianceScan`/`exportComplianceReport`, 6 frameworks × 5-8 controls each checking design state + generated configs); replaced static Day-2 Ops "Compliance Audit" with live scanner UI (score badge, grouped controls, export report button); 22 tests in `test/compliance-scan.test.ts` |
| H3 | Capacity Planning — compound growth projection with utilization thresholds and expansion recommendations | [x] | new `lib/capacity-planning.ts` (`computeCapacityPlan`); Step 4 Summary tab "Capacity Planning" card with growth-rate selector and projection table; 15 tests in `test/capacity-planning.test.ts` |
| H4 | BOM design validation — detect oversubscription degradation, fan-out limits, capacity issues, power draw | [x] | `validateBOM()` in `bom.ts`; "Design Validation" card in Step 4 between stats and tabs; 9 tests in `test/bom.test.ts` |
| H5 | Endpoint-driven port-math for ALL use cases — device counts derived from totalEndpoints, bandwidthPerServer, oversubscription, numSites for all 8 use cases (DC, GPU, campus, WAN, multisite, multicloud, aviatrix, O-RAN) | [x] | Refactored `buildDeviceList` port-math: extracted `computeSpineLeaf()` helper; added WAN (router count from endpoints), multisite (spine-leaf + WAN edges from numSites), O-RAN (RU→DU→CU→fronthaul→midhaul cascading ratios), multicloud/aviatrix (transit per site, GW per 500 endpoints); `validateBOM` expanded for campus/WAN validation; `numSites` param added to `buildDeviceList`/`buildBOM`; 15 new tests across all use cases |
| H6 | Capacity planning bandwidth/oversubscription dimension — H3 modeled *port count only*, so a fabric could show "OK" while its effective oversubscription drifted far past the design target (offered load grows with endpoints; uplink capacity is fixed). `computeCapacityPlan` gains a 5th `CapacityOpts` param (`{bandwidthPerServer: '25G'\|number, oversubTarget}` — backward compatible): per-year `offeredGbps` (endpoints × bw), `effectiveOversub` (offered ÷ totalLeafUplinks × spine fabric speed), `oversubStatus` ok/warn(>target)/critical(>1.5×target), plan-level `hasBandwidthModel`/`oversubTarget`/`oversubExceededYear`/`uplinkCapacityGbps` + drift recommendations; new exported `parseSpeedGbps()` ('400G'→400, '1T'→1000). Step 4 Capacity card passes store `bandwidthPerServer`+`oversubscription` and shows "Offered Load" + "Oversub (target N:1)" columns (color-coded) when active; 9 new tests | [x] | `lib/capacity-planning.ts` + `Step4NetworkDesign.tsx`; `capacity-planning.test.ts` 15→24; 1143 tests, tsc + build green |

### I. End-to-end test harness & trust (sourced 2026-06-19)

> **Why this group exists**: the port-math bugs (spine count, uplinks,
> cabling, per-use-case sizing) shipped for *months* despite daily review
> because the unit tests never exercised the integrated path with real
> endpoint counts and only asserted weak bounds (`>= 2`). The fix is a
> full-journey harness with EXACT, cross-checked invariants.

| # | Item | Status | Notes |
|---|------|--------|-------|
| I1 | E2E "user journey" regression harness — simulates the real wizard flow (intent → BOM → configs → cabling → optics → racks → validation) for **all 8 use cases × scales × port speeds × oversub × site counts × vendors** (~190 scenarios) and asserts exact physical invariants: fabric capacity ≥ endpoints, spine-leaf cable qty = leaves×uplinks, TCO capex = grandTotal, every network device has a non-empty config, single underlay (no IS-IS+OSPF), fabric has BGP, GPU has PFC, hostnames alnum at extreme scale, device-count monotonic in endpoints, spine-count monotonic in bandwidth, no hardcoded secrets | [x] | `test/e2e-journey.test.ts`; this is the standing regression net — **add a scenario here for any new use case / sizing rule**. Runs in CI (`frontend-test` job) on every push/PR. |
| I2 | SessionStart hook so Claude Code web sessions auto-install frontend deps and can run the suite immediately | [x] | `.claude/hooks/session-start.sh` + `.claude/settings.json` (synchronous, remote-only via `$CLAUDE_CODE_REMOTE`, idempotent `npm install`) |
| I3 | Expand the e2e vendor matrix + wire it to the config-validator — `VENDOR_SETS` grew from 4 (Cisco/Arista/NVIDIA/Juniper) to 7 (+ Nokia, Dell EMC, Extreme), and the vendor-matrix scenarios now run `validateConfigs()` and assert zero hard FAILs per vendor + `assertConfigCorrectness`. This immediately caught a real validator false-negative: `RE_BGP` required `router bgp` + a literal digit, but NVIDIA Cumulus/Dell emit `router bgp <CHANGE-ME-asn>` (placeholder) and Extreme uses `configure bgp AS-number` → false V-03 "no BGP" FAIL. Broadened `RE_BGP` (`router bgp\b` + `configure bgp\b`); added a V-03 placeholder-ASN unit test | [x] | `test/e2e-journey.test.ts` (VENDOR_SETS + validator assertion); `lib/config-validator.ts` `RE_BGP`; `test/config-validator.test.ts` (+1); 1001 tests total |
| I4 | Wire the enterprise ZTP plan (R-series) into the e2e harness — `assertZTPPlanInvariants` runs `buildZTPPlan(devices, configs)` in the universal matrix + vendor matrix (all ~190 scenarios) and asserts: one plan entry per BOM device; every device fully identified (platform/method/DHCP vendor-class/boot file); Day-0 is a real mgmt-plane bootstrap (contains hostname, no `ChangeMe!`/`NetDesignZTP1!`, no `router bgp` production leak); **Day-N pairing matches reality** (`hasDayN` ⇔ a config exists for that BOM id; `withDayN` summary agrees); and `generateDhcpConfig` emits an option-60 class for every vendor present. All 193 scenarios pass — locks in R1–R4 across every use case × scale × vendor | [x] | `test/e2e-journey.test.ts` `assertZTPPlanInvariants`; 1109 tests |
| I5 | Wire the DCIM export (F2/F3) + capacity plan (H6) into the e2e harness — `assertDcimExportInvariants` (universal + vendor matrices): every BOM device in the device CSV, cable-CSV rows = expanded plan count, every cable endpoint's interface exists in the interface CSV, rack positions in-bounds + no U double-booking (via `netboxRackPosition`), device rows reference only real racks. `assertCapacityPlanInvariants` (universal + speed×oversub matrices): year-0 endpoints mirror the design input, growth monotonic, bandwidth model engages on every fabric, and **capacity-view agreement** — when year-0 effective oversub exceeds the design target (leaf SKU uplink limit), `validateBOM` MUST have raised the `oversubscription` warning (a silent breach = the H6 plan and H4 validator drifted apart; the first strict draft of this invariant flagged 28 such known-degradation scenarios, all correctly warned). All 193 scenarios pass | [x] | `test/e2e-journey.test.ts` `assertDcimExportInvariants`/`assertCapacityPlanInvariants`; 1148 tests |

### J. User accounts & per-user experience (sourced 2026-06-19)

> User-requested: a NetBox-like login / per-user design experience. Approach
> chosen: **frontend login wired to the existing backend auth** (`backend/
> auth.py` already has JWT/OIDC/TOTP/RBAC) with graceful demo-mode fallback
> to local profiles. Scope: per-user My Designs, preferences, activity, and
> role-based UI gating.

| # | Item | Status | Notes |
|---|------|--------|-------|
| J1 | Auth foundation + login UI + per-user My Designs + role gating | [x] | `store/useAuthStore.ts` (backend login via `/api/auth/token`+`/totp-verify`, demo local profiles, `can()` mirroring backend `ROLE_PERMISSIONS`, per-user `prefsByUser`, `authScopeKey()`); `LoginModal.tsx` (account + demo-profile tabs, MFA step); Sidebar account block (user badge, role chip, sign in/out) + role-gated Enterprise/policy items (gating only applies when signed in — guests keep full access); `MyDesigns` storage key namespaced per user; `client.ts` `login()`/`verifyTotp()`; 14 tests `auth-store.test.ts` |
| J2 | Per-user activity dashboard + preferences applied on login + profile switcher + typed API-client functions for server-side prefs/activity/designs. **Correction (AE1, 2026-08-22): the server-side half never shipped.** `fetchUserPrefs`/`saveUserPrefs`/`fetchUserActivity`/`postUserActivity` and the whole `/api/designs` CRUD were added to `client.ts` and never called — `MyDesigns` is `localStorage` only and `useApplyPrefsOnLogin` reads the local Zustand store. Everything client-side below is real; "backend-persisted designs" and "full preferences sync" were not delivered and are now tracked as **AE2** | [x] | `activitiesByUser` in auth store (per-user, capped 50, persisted); `logActivity()` action tracks create/load/delete/deploy/export; `getActivities()` selector; `useApplyPrefsOnLogin` hook (theme, vendorPrefs, lastUseCase synced on login); MyDesigns: tabs (Saved/Recent Activity), activity timeline with action icons + relative timestamps; Sidebar: profile switcher dropdown (avatar click reveals other saved profiles); `client.ts`: `fetchUserPrefs`/`saveUserPrefs`/`fetchUserActivity`/`postUserActivity` for backend sync when live; 7 new tests in `auth-store.test.ts` (21 total) |

### K. Closed-loop automation (sourced 2026-06-22 — §20 + §22 A–J exhausted)

> Per §23 "Sourcing new work" priority 3: drift detection → auto-remediation,
> auto-rollback on post-check regression. Builds on existing pre/post checks
> (§12), drift remediation (G-A4/G-A16), and the documented platform-native
> rollback strategies (§9 ROLLBACK_STRATEGIES — currently Python-only, not
> exposed in the frontend).

| # | Item | Status | Notes |
|---|------|--------|-------|
| K1 | Auto-rollback on post-check regression — detect checks that regressed PASS→FAIL/WARN between pre and post phases, classify severity, and generate platform-native rollback commands (§9 strategies) per affected device; surface as a "Rollback Advisor" in Step 6 | [x] | new `lib/rollback.ts` (`ROLLBACK_STRATEGIES` ported from §9, `vendorToPlatform`, `detectRegressions` PASS→FAIL=critical/WARN→FAIL=major/PASS→WARN=minor, `generateRollbackPlan`, `rollbackCommandsFor`, `rollbackTimestamp`, `rollbackPlanToText`); "🛟 Rollback Advisor" card in Step 6 Checks tab (after Pre→Post Delta) — recommendation banner, per-device regression list + platform-native restore commands, download runbook; 25 tests in `test/rollback.test.ts` |
| K2 | Closed-loop orchestration view — a single Day-2 Ops panel that runs the full loop end-to-end: drift detect → generate remediation → (demo) re-push → re-check → show converged/diverged status. Ties together existing `simulateConfigDrift`/`simulateRemediation` (G-A4/G-A16) + checks into one stepped workflow with a loop-status timeline | [x] | new `lib/closed-loop.ts` (`runClosedLoop(drift, remediation, opts)` → 5-stage pipeline detect/plan/apply/verify/done + per-device convergence; `closedLoopToText` report); "🔁 Closed-Loop Remediation" card in Step 6 Day-2 Ops tab — Run Loop button, divergence-demo checkbox, stage timeline, per-device CONVERGED/DIVERGED, download report; composes existing demo simulators; 12 tests in `test/closed-loop.test.ts` |
| K3 | Scheduled/periodic compliance + drift scans — a "watchers" config (interval, scope, action) that the UI can define and export as a cron/systemd-timer + script bundle; demo-mode shows a simulated scan history timeline | [x] | `lib/scheduled-scans.ts` (WatcherConfig, exportCronTab, exportSystemdTimer, exportScanScript, simulateScanHistory); "📅 Scheduled Scans" card in Day-2 Ops; 27 tests in `test/scheduled-scans.test.ts` |

### L. Dead-code cleanup + observability wiring (sourced 2026-06-23)

| # | Item | Status | Notes |
|---|------|--------|-------|
| L1 | Remove unused UI primitives (`ui/index.ts` barrel, `ui/Input.tsx`, `ui/Select.tsx`, `ui/Dialog.tsx`, `ui/Skeleton.tsx`, `ui/Tabs.tsx`) and wire orphaned observability panels (`AlertsPanel`, `RcaPanel`, `LiveProgressFeed`) into Step 6 Deploy tab as a collapsible observability sidebar | [x] | 6 dead UI files removed; observability panels wired into Deploy tab as collapsible panel with tabbed Alerts/RCA/Feed views |

### M. Accessibility + validation quality (sourced 2026-06-23)

| # | Item | Status | Notes |
|---|------|--------|-------|
| M1 | Accessibility pass — add ARIA attributes, roles, labels, and keyboard navigation to Step 6 tabs, HLD/LLD SVG diagrams, interactive controls, and all Card/Button/Badge UI primitives | [x] | ARIA tablist/tab/tabpanel + keyboard nav on Step 6 tabs; `role="img"` + `aria-label` + `<title>` on HLD/LLD/Rack SVGs; `nav` landmarks + `aria-current` + `aria-expanded` on Sidebar; `role="status"` on Badge; observability panel `aria-expanded`/`aria-controls` |
| M2 | Batfish validation engine — replace the fake 5-step setTimeout animation with real client-side config validation (parse generated configs against intent constraints, check reachability invariants, protocol consistency, ACL coverage) | [x] | `lib/config-validator.ts` — 13 checks (V-01…V-13): single underlay, duplicate router-IDs, BGP presence/peer reachability, EVPN consistency, hostname/management/loopback, no hardcoded secrets, undefined ACL refs, GPU QoS, BFD; `ValidationResult` w/ summary counts; `validationReportText` export; wired into Step 6 Batfish tab with real results + download report; 24 tests |
| M3 | Vendor-aware validator syntax detection — the M2 validator's regexes were Cisco/Arista-CLI-only and produced FALSE failures on the Q1 Nokia/Juniper configs (Nokia DC fabric `bgp {`/`autonomous-system` → false V-03 FAIL; Nokia `ntp {`/`logging {` → false V-07 WARN; Juniper `host-name` → false V-06 WARN). Add `RE_BGP`/`RE_ISIS`/`RE_OSPF`/`RE_HOSTNAME`/`RE_MGMT`/`RE_ROUTING_DEVICE` detectors recognizing Junos `set` syntax + Nokia SR Linux YANG blocks; extend `extractLoopbacks()` for Junos `lo0` + Nokia `system0` | [x] | `lib/config-validator.ts`; 7 new tests using real generated Nokia/Juniper/Arista configs (24→31); also fixed stale CODE_REFERENCE.md legacy-file references (E1 files were deleted but still documented) |
| M4 | Vendor-aware compliance scanner (H2) syntax detection — the same Cisco-only-regex bug as M3, in `lib/compliance-scan.ts`: SSH-v2 check `ssh.*version 2` missed Juniper `protocol-version v2` (the `v` breaks `version\s*2`) and Nokia `ssh-server` → false PCI-2.3 + FDRP-AC-17 FAIL; syslog check `logging (host|remote)` missed Nokia `logging {`/`remote-server` → false PCI-6.1 FAIL; NTP check `ntp server` missed Nokia `ntp {` → false PCI-10.1 FAIL. These distorted the compliance **score** for non-Cisco designs. Add `RE_SSH_V2`/`RE_SYSLOG`/`RE_NTP` detectors | [x] | `lib/compliance-scan.ts`; 7 new tests using real generated Nokia/Juniper configs (22→29) |
| M5 | Jumbo-MTU correctness on VXLAN fabrics + new validator check — audit found Nokia/NVIDIA/Extreme spine-leaf (and the non-GPU Dell OS10 path) emitted **no jumbo MTU**, so a VXLAN underlay defaulted to 1500 and silently dropped/fragmented the 50B-larger encapsulated frames. (1) Add jumbo MTU to those fabrics — Nokia `interface ethernet-1/1 mtu 9232`, NVIDIA Cumulus `swp1-N mtu 9216`, Extreme `enable jumbo-frame ports all`/`jumbo-frame-size 9216`, Dell `interface range ethernet … mtu 9216`. (2) New validator check **V-14** (Fabric): flags VXLAN/NVE devices lacking a jumbo (≥9000) underlay MTU, vendor-aware (`mtu`/`jumbo-frame-size 9xxx`), only in fabric use-cases. 3 new tests (incl. all-vendor pass + a warn case); validator now 14 checks | [x] | `configgen.ts` (4 vendors) + `config-validator.ts` `checkJumboMtu`; configgen 109, config-validator 31→34 |
| M6 | V-12 loopback false-WARN on NVIDIA Cumulus — V-12 flagged "missing loopback interface" for any routing device whose loopback `extractLoopbacks()` couldn't parse a numeric IP from. NVIDIA Cumulus declares its loopback as `iface lo` with a `<CHANGE-ME-loopback-ip>` placeholder, so a routing device that *does* have a loopback was false-warned. Add `RE_LOOPBACK_IFACE` (recognizes `interface Loopback`, Junos `interfaces lo0`, Nokia `interface system0`, Cumulus `iface lo`/`auto lo`) and treat a device as having a loopback if either a numeric IP was extracted OR a loopback interface is declared; 1 new test | [x] | `lib/config-validator.ts` `checkLoopbackPresence`; `config-validator.test.ts` (+1, 35) |
| M7 | Two multi-vendor gaps surfaced by a full validator audit (ran the validator over all 7 vendors × dc/gpu, inspected every WARN): (1) **Dell OS10 had no loopback interface** at all — used `<CHANGE-ME-loopback-ip>` for the BGP router-id but never declared `interface loopback 0` → real config gap + V-12 warn; added the loopback interface. (2) **Extreme EXOS** sets its identity via `configure snmp sysName` (no `hostname` keyword in classic EXOS) → false V-06 warn; `RE_HOSTNAME` now recognizes `sysName`. 2 new tests | [x] | `configgen.ts` (Dell loopback) + `config-validator.ts` (`RE_HOSTNAME` += `sysName`); config-validator.test.ts 35→37 |
| M8 | BFD for fast failover across all DC fabrics — V-13 was warning for Cisco/Juniper/Nokia/Extreme (only Arista/Dell/NVIDIA emitted BFD). Add it to the fabric BGP: NX-OS `feature bfd` + `bfd` in the SPINE-RR/LEAF-RR-CLIENT peer templates; Juniper `bfd-liveness-detection minimum-interval 300 multiplier 3` on the LEAVES/SPINE-RR groups; Nokia `failure-detection { enable-bfd true fast-failover true }`; Extreme `configure bgp neighbor all bfd on`. Also hardened the e2e harness: the vendor matrix now asserts the **config-controlled checks** (V-01/03/06/07/12/13/14) are WARN-free for every vendor (V-04 placeholder-peer warn excluded by design) — locks in M3–M8 | [x] | `configgen.ts` (4 vendors) + `e2e-journey.test.ts` controlled-WARN gate; 1004 tests |
| M9 | V-04 false-positive on commented-out example neighbors — `extractBgpNeighborIPs` regex-scanned the whole config, so the NX-OS spine's documentation line `! neighbor 10.255.2.1 inherit peer LEAF-RR-CLIENT` was parsed as a live BGP peer → "peer not reachable" WARN (no device owns that example IP). Add `isCommentLine()` (skips `!`/`#`/`//` lines) and parse neighbors line-by-line. V-04 is now clean for all 7 vendors and was promoted into the e2e harness's controlled-WARN gate (now V-01/03/04/06/07/12/13/14). 2 new tests | [x] | `config-validator.ts` `extractBgpNeighborIPs`/`isCommentLine`; `config-validator.test.ts` (+2); `e2e-journey.test.ts` gate; 1006 tests |

### N. Lab topology export + interop (sourced 2026-06-23)

> Network engineers need to test designs in virtual labs before production
> deployment. Exporting the BOM-derived topology as lab-tool-native formats
> (containerlab, CML, GNS3) lets users spin up a faithful replica of their
> design with one command. This is a major differentiator vs. NetBox/Nautobot.

| # | Item | Status | Notes |
|---|------|--------|-------|
| N1 | Containerlab topology export — generate `containerlab.yml` from BOM devices + cabling with vendor-correct container images (ceos, crpd, nxos, srl), links derived from cable schedule, startup-config bind mounts from generated configs; download button in Step 4 | [x] | `lib/containerlab.ts` — `buildContainerlabTopology`/`topologyToYAML`/`generateStartupConfigs`/`containerlabReadme`; vendor→image mapping (Cisco NX-OS/IOS-XE/IOS-XR, Arista cEOS, Juniper cRPD, Nokia SRL, NVIDIA CVX, PAN-OS); multi-count device expansion; link generation from cabling; "Containerlab (.yml)" button in Step 4 Summary tab; 19 tests |
| N2 | SVG diagram download — export HLD and LLD topology diagrams as standalone SVG files for inclusion in design documents | [x] | HLD already had SVG export; added LLD SVG export (`handleExportLLDSVG` + `lldRef`) with "⬇ SVG" button in LLD tab header |

### O. Troubleshooting engine — TAC KB expansion (sourced 2026-06-23)

> Expand the troubleshooting engine from 8 symptom categories to 20
> TAC-knowledge-base-level playbooks, grouped by category. Each playbook
> provides platform-specific diagnostic commands (NX-OS/IOS-XE/EOS/JunOS),
> ranked likely causes with confidence scores, and step-by-step remediation.

| # | Item | Status | Notes |
|---|------|--------|-------|
| O1 | TAC KB troubleshooting expansion — 12 new symptom playbooks (stp_loop, dhcp_failure, mtu_blackhole, aaa_auth_failure, hsrp_vrrp, mac_flap, vpc_mlag, ntp_sync, hardware_failure, memory_exhaustion, routing_loop, isis_adjacency) with category-grouped `<optgroup>` dropdown UI | [x] | `TROUBLESHOOT_SYMPTOMS` expanded to 20 entries with `group` field; `TROUBLESHOOT_PLAYBOOKS` expanded to 20 full playbooks; UI dropdown uses `<optgroup>` by group (Routing, Overlay, Physical/L2, Performance, Device Health, Services, Redundancy, GPU Fabric) |
| O2 | Spine-Leaf Fabric troubleshooting workflow (from the "SPINE-LEAF FABRIC TROUBLESHOOTING — Cisco + Juniper" reference) — audited the 10 fabric steps vs the engine: physical links (interface_flap), underlay routing (bgp_down/ospf/isis), MTU (mtu_blackhole), overlay/EVPN (vxlan_evpn), end-to-end (packet_loss/high_latency) were covered; the **4 fabric-specific steps were missing**, now added as playbooks with the exact Cisco(nxos/iosxe/eos)+Juniper commands: **loopback_reachability** (step 3 — loopback advertised/reachable, source-iface), **ecmp_inconsistency** (step 4 — equal-cost next-hops, FIB install, exact-route polarization, LAG hash), **border_leaf** (step 6 — external/DCI peering, import/export, advertised-routes, route-map), **services_leaf** (step 7 — service iface, VLAN↔VRF, in-VRF route, symmetric path). New "Spine-Leaf Fabric" `<optgroup>` | [x] | `Step6Deploy.tsx` `TROUBLESHOOT_SYMPTOMS` 20→24 + 4 playbooks; tsc + build green; 1074 tests |
| O3 (backend) | Backend `/api/troubleshoot` parity for the 4 spine-leaf fabric playbooks — `backend/troubleshoot.py` `PLAYBOOKS` 8→12 (loopback_reachability, ecmp_inconsistency, border_leaf, services_leaf) mirroring the frontend O2 playbooks (same Cisco/Juniper commands, causes, remediation) so the API returns the fabric workflow too | [x] | `backend/troubleshoot.py`; 57 troubleshoot pytest pass |

### P. Product catalog expansion & budget-aware BOM (sourced 2026-06-24)

> Expand the hardware product catalog with realistic, price-tiered models
> per vendor (entry/mid/premium), and wire `budgetTier` into BOM generation
> so SMB/mid-market designs don't produce million-dollar BOMs. Budget bands
> validate that the generated BOM stays within the user's budget ceiling.

| # | Item | Status | Notes |
|---|------|--------|-------|
| P1 | Expanded product catalog + budget-aware BOM — 30+ new SKUs across all major vendors (Nokia SRL, Arista 7020R/7060X/720XP, Juniper QFX5130/EX4400/EX4650/SRX/MX204, Palo Alto PA-460/PA-3260, Cisco Nexus 3232C/93108TC/ISR4331/FTD1150/Cat9300, Dell S5232F/N3248TE, HPE Aruba CX6200, Fortinet FG100F/FG600F); `budgetTier` wired into `buildDeviceList`/`buildBOM`/`validateBOM` via `BUDGET_TIER_PREFS`/`BUDGET_VENDOR_OVERRIDES`/`BUDGET_BANDS`; budget validation (error when BOM > ceiling, warning at 80%); 13 new tests | [x] | products.ts: 45→75+ SKUs; bom.ts: `BUDGET_BANDS` (smb<$100K, mid<$500K, enterprise<$2M, hyperscale=∞), `BUDGET_TIER_PREFS` (Cisco tier overrides), `BUDGET_VENDOR_OVERRIDES` (per-vendor tier overrides for 8 vendors); Step4/Step2 pass `budgetTier` to BOM calls |

### Q. Vendor config generator expansion (sourced 2026-06-24)

> Ensure every vendor that has products in the catalog also has proper
> config generation — no silent fallback to `genericConfig` for roles
> the vendor covers. Adds platform-authentic config generators for
> Nokia SR Linux, Juniper campus/WAN/firewall, and Arista campus.

| # | Item | Status | Notes |
|---|------|--------|-------|
| Q1 | Vendor-specific config generators + dispatch wiring — `nokiaSrLinuxConfig` (YANG-style: system, ISIS, BGP/EVPN, mac-vrf, VXLAN), `juniperCampusConfig` (EX dist: VLANs, VRRP, OSPF, RSTP; access: trunk, RSTP portfast), `juniperSrxConfig` (SRX: security zones TRUST/UNTRUST/DMZ, policies, IPS, NAT, HA cluster), `juniperWanConfig` (MX: OSPF, BGP, MPLS/LDP, BFD), `aristaCampusConfig` (EOS dist: VLANs, virtual-router, OSPF; access: switchport, RSTP); dispatch in `generateConfig()` updated; 15 new tests | [x] | configgen.ts: 5 new generators + dispatch routes; configgen.test.ts: 78→93 tests |
| Q2 | Fortinet FortiSwitch campus config generator — the Q1/P1 catalog has FortiSwitch T1024E (distribution) + 148F-POE (access) and `VENDOR_PRODUCT_MAP.Fortinet.campus` assigns them, but `generateConfig()` only handled `Fortinet && firewall` → FortiSwitch campus devices fell through to the `genericConfig` TODO stub. Add `fortinetCampusConfig(dev, idx, appTypes)` (FortiSwitchOS 7.x `config … end`: system/admin/DNS/syslog/NTP/SNMPv3, VLAN db, MSTP, dist L3 SVIs+VRRP+OSPF/BFD, access L2 PoE+/802.1X/BPDU-guard, voice VLAN gated on `appTypes`, storm-control, LLDP); dispatch wired for distribution/access; 5 new tests | [x] | configgen.ts: `fortinetCampusConfig` + dispatch; configgen.test.ts: 93→98 tests |
| Q3 | Juniper spine vs leaf differentiation — `generateConfig()` routed BOTH Juniper spine and leaf to `juniperLeafConfig`, so a Juniper spine got a leaf config (header "DC Leaf", lo0 in the `10.255.2.x` leaf range, leaf ASN `65001+idx`, BGP peering UP to spines, EVPN VTEP). Add `juniperSpineConfig` (role "DC Spine", lo0 `10.255.1.x`, `autonomous-system 65000`, `bgp group LEAVES` eBGP peering DOWN to leaves, IS-IS underlay, NOT a VTEP — no `vtep-source-interface`/`vrf-target`); split dispatch into spine→`juniperSpineConfig`, leaf→`juniperLeafConfig`; 2 new tests | [x] | configgen.ts: `juniperSpineConfig` + dispatch split; configgen.test.ts: 98→100 tests |
| Q4 | Multisite DCI route-target parity for Juniper + Nokia — only Cisco/Arista leaves emitted the stretched `DCI_RT_ASN` (65100):`<vni>` route-targets when `isMultisite` (A7); the dispatch never passed `isMultisite` to the Juniper/Nokia leaves, so multisite designs on those vendors had no inter-site VNI leaking. Thread `useCase === 'multisite'` to `juniperLeafConfig`/`nokiaSrLinuxConfig`; Juniper leaf emits `vni-options vni 10010 vrf-target target:65100:10010` (+ L3 `routing-instances EVPN-L3 vrf-target target:65100:50000`); Nokia mac-vrf `bgp-vpn bgp-instance 1 route-target export-rt/import-rt target:65100:10010`; both gated on multisite (DC designs unchanged); 3 new tests | [x] | configgen.ts: `juniperLeafConfig`/`nokiaSrLinuxConfig` `isMultisite` param + dispatch; configgen.test.ts: 100→103 tests |
| Q5 | IPv6 dual-stack underlay parity for Juniper + Nokia — the `IPv6 Dual-Stack` protoFeature (selectable in Step 2) was only honored by Cisco NX-OS + Arista EOS (A6); Juniper/Nokia silently ignored it. Thread `protoFeatures` to `juniperSpineConfig`/`juniperLeafConfig`/`nokiaSrLinuxConfig`; Juniper adds `family inet6 address` on lo0 + fabric ports and `set protocols isis topologies ipv6-unicast`; Nokia adds `system0` ipv6 address + IS-IS `ipv6-unicast { admin-state enable }`; gated on the feature (v4-only designs unchanged); 3 new tests | [x] | configgen.ts: `protoFeatures` param on the 3 generators + dispatch; configgen.test.ts: 103→106 tests |
| Q6 | GPU RoCEv2 lossless parity for Juniper — Juniper is a selectable GPU-fabric vendor (`juniper-qfx5130`/`qfx5120` in `VENDOR_PRODUCT_MAP.gpu`), but `juniperSpineConfig`/`juniperLeafConfig` emitted no PFC/ECN/RDMA, so a Juniper GPU fabric was non-deployable and failed validator V-09 (GPU QoS). Add `juniperRoceBlock()` (Junos CoS: RDMA no-loss forwarding-class queue-3, DSCP-26 classifier, `congestion-notification-profile … pfc`, ECN WRED drop-profile, 60%-BW scheduler with `explicit-congestion-notification`) wired into both Juniper spine+leaf when `needsRoce`; thread `needsRoce` through dispatch. 3 configgen tests + 1 validator integration test (Juniper GPU now passes V-09) | [x] | configgen.ts: `juniperRoceBlock` + dispatch; configgen.test.ts 106→109; config-validator.test.ts 31→32 |
| Q7 | Storage lossless (NVMe-oF/iSCSI) appType parity for Juniper + Nokia — Cisco/Arista leaves emit `nxosStorageBlock`/`aristaStorageBlock` (PFC priority-6 no-drop storage class) when the `storage` app type is set, but Juniper/Nokia leaves ignored `appTypes`. Thread `appTypes` to `juniperLeafConfig`/`nokiaSrLinuxConfig`; add `juniperStorageBlock()` (Junos CoS STORAGE FC queue-5 no-loss, DSCP-48 classifier, `congestion-notification-profile … pfc`) gated on `storage && !needsRoce` (RoCE block already defines a STORAGE class — avoids double-definition); Nokia leaf adds a `qos` PFC priority-6 block. 3 new tests | [x] | configgen.ts: `juniperStorageBlock` + `appTypes` on the 2 leaves + dispatch; configgen.test.ts 109→112 |

### R. Enterprise ZTP — any-vendor identify-and-provision (sourced 2026-06-29)

> User-requested: make ZTP work as a standard enterprise tool — work for ANY
> vendor, identify which hardware + device role, and push the right config.
> Audit found the backend ZTP covered only 4 platforms (nxos/ios-xe/eos/junos),
> had **hardcoded credentials** (`ChangeMe!`/`NetDesignZTP1!`) and hardcoded
> NTP/syslog IPs in the Day-0 templates, no DHCP option-60 vendor classification,
> and no device identification (vendor/model/role) — it required manual
> pre-registration. The frontend ZTP sim was fully vendor-agnostic (name+role).

| # | Item | Status | Notes |
|---|------|--------|-------|
| R1 | ZTP engine (`lib/ztp.ts`) — vendor identification + per-vendor mechanism + Day-0 + provisioning plan. `ZTP_VENDOR_PROFILES` (11 platforms: nxos/ios-xe/iosxr/eos/junos/srl/cumulus/dellos10/fortios/arubaoscx/exos/panos) each with ZTP method (POAP/PnP/ZTP/eZTP/FortiZTP/Aruba-ZTP/ZTP+/Panorama-ZTP), DHCP option-60 vendor-class, boot protocol, redirect mechanism. `ztpPlatform(dev)` (Cisco model-aware: Nexus→nxos POAP, Catalyst/ISR→ios-xe PnP, ASR9k/NCS→iosxr ZTP), `ztpRole`, `identifyDevice`. `generateDay0Config` — vendor-correct **management-plane-only** bootstrap for all 12 platforms (mgmt IP/SSH/NTP/syslog/callback, `<CHANGE-ME-*>` secrets — fixes the backend hardcoded-credential bug; NO production config per §11). `generateDhcpConfig` — ISC dhcpd.conf with one option-60 class per vendor (true multi-vendor auto-classification) + IOS-XE option-43 PnP redirect. `buildZTPPlan(devices, configs)` — identifies every device, generates Day-0, and pairs it with its Day-N production config by BOM id ("push the right config"); summary byVendor/byMethod/byRole. `ztpPlanToCsv`. 39 tests in `test/ztp.test.ts` | [x] | new `lib/ztp.ts` + `test/ztp.test.ts` (39) |
| R2 | Wire the ZTP engine into the Step 6 ZTP tab — "🏭 Enterprise ZTP Plan" card: per-device identification table (hostname/vendor/model/role/platform/ZTP-method/DHCP opt-60/Day-N-ready), method+role summary chips, expandable per-device Day-0 viewer + download, and downloads for the multi-vendor option-60 DHCP config and the provisioning-manifest CSV. Computed via `buildZTPPlan(storeDevices, storeConfigs)` | [x] | `Step6Deploy.tsx` (`ztpPlan` memo + card); tsc + build green; 1045 tests |
| R3 (backend) | Backend ZTP security + multi-vendor DHCP — **critical fix**: the 4 day0.j2 templates baked literal passwords (`ChangeMe!`/`NetDesignZTP1!`) and hardcoded NTP/syslog IPs (10.100.0.1/100). Parameterized via the `_render_day0` ctx (`admin_password`/`netdesign_password`/`ntp_server`/`syslog_server` default to `<CHANGE-ME-*>`, overridable through `dev.extra`); all 4 templates updated. `dhcp_gen.py`: `_VENDOR_CLASS` (option-60 per platform) + per-class blocks in `generate_dhcp_config` (mixed-vendor auto-classification; IOS-XE option-43 only in HTTP mode); `_TFTP_MAP` extended to iosxr/junos/srl/cumulus/dellos10. New `test_ztp_day0_secrets.py` (16) asserts no hardcoded creds + placeholders + `extra` override; 65 backend ZTP tests pass | [x] | `backend/ztp/server.py`, `templates/{nxos,eos,ios_xe,junos}/day0.j2`, `dhcp_gen.py`; backend pytest 65 |
| R4 (backend) | Backend Day-0 templates for the 8 remaining platforms — added `templates/{iosxr,srl,cumulus,dellos10,fortios,arubaoscx,exos,panos}/day0.j2` (management-plane-only, parameterized `<CHANGE-ME-*>` secrets + ntp/syslog, mirrors the tested frontend `generateDay0Config`). Backend ZTP now renders a correct Day-0 for **all 12 platforms** (was 4). `test_ztp_day0_secrets.py` extended to all 12 (no hardcoded creds / admin placeholder / ntp+syslog parameterized / hostname+mgmt+ssh render); 113 backend ZTP tests pass | [x] | `backend/ztp/templates/<8 platforms>/day0.j2`; `test_ztp_day0_secrets.py` (16→64 cases); backend pytest 113 |

---

### S. Day-N incremental config change tool (sourced 2026-06-29)

> User-requested: after ZTP builds a device, a tool to push **subsequent**
> targeted config changes to already-live devices (a BGP policy, a firewall
> policy, an ACL, a VLAN, a static route …). Audit confirmed this "incremental
> policy push" was the one **missing** Day-2 capability — `policies.ts` renders
> full-config placeholder snippets (no rollback, not parameterized), and
> drift remediation is reactive-only. The new tool is proactive, parameterized,
> per-vendor, and reversible.

| # | Item | Status | Notes |
|---|------|--------|-------|
| S1 | Day-N change engine (`lib/config-update.ts`) — `CHANGE_CATALOG` of parameterized change ops (bgp-neighbor, bgp-route-policy[prefix-list+route-map], firewall-rule[ACL/zone], vlan, static-route), each with per-CLI-family forward + **rollback** generation. `cliFamily(vendor)` (ios/junos/nokia/fortios/panos). `buildChangeSet(op, params, devices)` scopes to selected live devices, marks each supported by role+family, summary byFamily; `changeSetToScript`/`changeSetRollbackScript` push + rollback runbooks; `validateChangeParams`. firewall-rule covers ios/junos ACL + **fortios/panos NGFW** policy. 19 tests in `test/config-update.test.ts` | [x] | new `lib/config-update.ts` + `test/config-update.test.ts` (19) |
| S2 | Wire into Day-2 Ops tab — "🔧 Push Incremental Change (Day-N)" card: change-type picker + dynamic param form, multi-select target devices (from BOM, select-all/clear), "Generate change + rollback" → side-by-side delta vs rollback panes, download push script + rollback runbook, per-device supported count + required-field validation | [x] | `Step6Deploy.tsx` (change-op state + card); tsc + build green; 1064 tests |
| S3 | Expand `CHANGE_CATALOG` with the two highest-frequency Day-2 changes not yet covered — **mgmt-server** (add an NTP/syslog/SNMP host; ios `ntp server`/`logging host`/`snmp-server host`, junos `set system ...`, nokia `set / system ...`, each with no/delete rollback) and **interface-config** (description + admin up/down + optional access VLAN; ios `interface … / no shutdown / switchport access vlan`, junos `set interfaces … disable`/members — rollback inverts what was set). UI picks them up automatically from the catalog. 5 new tests | [x] | `config-update.ts` (`mgmtServer`/`interfaceConfig`); `config-update.test.ts` 19→24; 1069 tests |
| S4 | Pre-flight safety analysis for the Day-N change — `analyzeChangeSet(cs)` returns `ChangeWarning[]` (info/warn/danger) before the operator pushes: skipped (unsupported) devices, unfilled `<CHANGE-ME>` placeholders in the generated commands, **irreversible** changes (supported device with no rollback), and two genuinely-risky patterns — admin-down on a fabric (spine/leaf/core) interface, and a broad `deny any → any` firewall rule. Surfaced as a severity-colored warning banner in the Day-2 Ops change card before the delta/rollback preview. 5 new tests | [x] | `config-update.ts` (`analyzeChangeSet`/`ChangeWarning`) + `Step6Deploy.tsx` banner; `config-update.test.ts` 24→29; 1074 tests, build green |
| S5 (backend) | Backend parity for the Day-N change tool — `backend/change_update.py` mirrors the frontend engine (same 7 ops × ios/junos/nokia/fortios/panos forward+rollback, `build_change_set`, `analyze_change_set`, `validate_change_params`, `CHANGE_CATALOG`); new `GET /api/change/catalog` + `POST /api/change/preview` (generation only, like /api/drift/remediate — returns per-device delta+rollback + pre-flight warnings + summary). 16 pytest in `test_change_update.py` | [x] | `backend/change_update.py` + `main.py` endpoints; backend pytest 16 (108 with ztp suites) |

### T. Monitoring engine — computed alerting + fleet health (sourced 2026-06-29)

> A full audit of the monitoring engine found it "feature-rich but data-
> limited": the demo Monitoring tab sampled per-device metrics each tick but
> only drew gauges — it never *analyzed* them into alerts/health. Real
> alerting only existed in live mode (`/api/alerts`, telemetry-gated) or as
> hardcoded lab alerts. Top quick win: client-side threshold alerting + health
> that works in demo mode (the app's emphasis), with tunable thresholds.

| # | Item | Status | Notes |
|---|------|--------|-------|
| T1 | Monitoring analysis/alerting engine (`lib/monitoring.ts`) — turns a `MetricsSummary` into a NOC view: `METRIC_THRESHOLDS` (cpu/mem/iface-errors/pfc, warn+critical, tunable), `evaluateDevice(name, role, m, thresholds?)` → per-device health (healthy/degraded/down) + severity-ranked `MonAlert[]` (routing device with 0 BGP sessions → down/control-plane-isolated; cpu≥99 → down), `evaluateFleet(summary, {roles, thresholds})` → fleet rollup + sorted alert list, `alertsToText` NOC feed export. Pure + 12 tests | [x] | new `lib/monitoring.ts` + `test/monitoring.test.ts` (12) |
| T2 | Wire into the Monitoring tab — "🔔 Active Alerts & Fleet Health" card computes `evaluateFleet(metrics, {roles})` from the live/demo metrics each tick: health chips (healthy/degraded/down + critical/warning counts), severity-colored alert feed (sorted critical-first), and an "Export alert feed" download. Works in demo mode (previously alert-less) | [x] | `Step6Deploy.tsx` monitor tab; tsc + build green; 1086 tests |
| T3 | Capacity trending / forecast — `forecastMetric(history, limit)` in `lib/monitoring.ts` does a least-squares linear regression over a metric's per-tick history → `{slope, trend: rising/falling/flat, etaTicks}` (ticks-to-limit when rising). Monitor tab accumulates per-device CPU history (`cpuHistRef`, last 12 ticks) and shows an "↗ CPU ~Nt to 90%" capacity-trend badge on device cards trending toward critical. Addresses the audit's "no capacity trending" gap. 4 new tests | [x] | `lib/monitoring.ts` `forecastMetric` + `Step6Deploy.tsx` badge; `monitoring.test.ts` 12→16; 1090 tests |
| T4 | Alert correlation / grouping — `correlateAlerts(fleet)` collapses the flat alert list into `CorrelatedEvent[]` with a root-cause hint, addressing the audit's "no root-cause detection / no causality" gap: (1) **fleet-wide** — the same metric breached on ≥3 devices → one event (e.g. "Fleet-wide: BGP sessions down on 6 devices" → hint "check route-reflectors/spines or shared underlay"); (2) **device-level** — a device with ≥2 issues → one event (CPU+mem → "resource exhaustion"; bgp among them → "control plane down"); (3) **single** passthrough. Sorted critical-first then fleet→device→single. Monitor tab "🔔 Active Alerts" card gets a **◉ Correlate** toggle (default on) showing grouped events + "N events from M alerts" + scope chips + hints. 5 new tests | [x] | `lib/monitoring.ts` `correlateAlerts`/`CorrelatedEvent` + `Step6Deploy.tsx` toggle; `monitoring.test.ts` 16→21; 1095 tests |
| T5 | SLA / availability tracking — addresses the audit's "no SLA/uptime tracking" gap. `recordAvailability(acc, fleet)` folds each per-tick fleet evaluation into a per-device up/total accumulator (up = healthy or degraded; only `down` subtracts); `availabilityReport(acc)` → per-device availability % (worst-first) + fleet mean + sample count. Monitor tab accumulates into `availRef` once per metrics sample and shows a color-coded **"SLA {fleetPct}%"** chip (green ≥99.9 / yellow ≥99 / red below) with a worst-device tooltip. 3 new tests | [x] | `lib/monitoring.ts` `recordAvailability`/`availabilityReport` + `Step6Deploy.tsx` SLA chip; `monitoring.test.ts` 21→24; 1098 tests |
| T6 | Alert history + acknowledge (session-scoped) — addresses the audit's top quick win ("no alert history / no ack"). `updateAlertHistory(prev, alerts, nowIso)` is a pure reducer tracking each alert's lifecycle keyed by device\|metric (firstSeen→lastSeen, `count`, `clearedAt` when it stops firing, re-fire resets lifecycle); `ackAlert(history, key)` marks acknowledged; `alertHistoryList` sorts active-first then severity/recency. Monitor tab folds history in the per-sample effect (`alertHistRef`) and adds a collapsible **"Alert history (session)"** with ACTIVE/cleared status, observe count, and per-alert **ack** buttons (+ unacked count). 5 new tests | [x] | `lib/monitoring.ts` `updateAlertHistory`/`ackAlert`/`alertHistoryList` + `Step6Deploy.tsx` history section; `monitoring.test.ts` 24→29; 1103 tests |
| T7 | Per-interface drill-down — the device model only carried AGGREGATE interface errors, so the NOC couldn't see WHICH port was the problem (audit gap "no per-interface drill-down"). `simulateInterfaces(device, role, tick, aggHint, portCount=8)` deterministically models each device's ports (role-aware naming/speed: access `Gi1/0/N`@1G, leaf `Eth1/N`@100G, spine@400G; sticky ~8-tick oper-down; utilization split from device throughput) and **pins the device's aggregate error counters onto one stable culprit port** so the drill-down agrees with the card. `analyzeInterfaces(ifaces)` → per-port issues (DOWN critical, CRC 50/200 warn/crit, util 85/95 capacity/congested, discards, generic errors) + up/down summary, critical-first. Device cards get a "▸ ports" toggle → compact per-port table (In%/Out%/Errs/CRC/Status, row-colored) + top-3 issue lines. 6 new tests | [x] | `lib/monitoring.ts` `simulateInterfaces`/`analyzeInterfaces` + `Step6Deploy.tsx` drill-down; `monitoring.test.ts` 29→35; 1109 tests |

---

### U. RCA engine — demo-mode parity + rich output + un-shadow (sourced 2026-07-05)

> Audit found the RCA feature had two coupled defects. (1) **Route
> shadowing**: `backend/routers/lab.py` registers a static 3-hypothesis stub
> at `/api/rca/analyze` *before* the real correlation engine (`backend/rca/
> engine.py`, `@app.post` at `main.py:1083`) — Starlette matches in
> registration order, so the stub wins and the real `RCAEngine` (blast-radius,
> multi-step remediation, automation playbooks) is dead code. (2) **No demo
> mode**: unlike every other Step 6 feature (§3 — the app is fully functional
> without a backend), `RcaPanel` short-circuited to "configure a backend URL"
> when `!isLive`, and the frontend `RcaHypothesis` type only modeled the
> stub's flat `{rank,cause,remediation}` shape — the engine's rich output was
> discarded even in live mode.

| # | Item | Status | Notes |
|---|------|--------|-------|
| U1 | Client-side RCA engine + rich output — new `lib/rca.ts` (`analyzeRca(input)` mirroring the backend's 5 hypothesis checkers: BGP session loss, PFC/RDMA deadlock, EVPN/VXLAN overlay, underlay/IGP, recent-change; keyword + design-state driven, deterministic blast-radius from role adjacency, dedup+rank, generic fallback) + `normalizeRcaResponse()` mapping BOTH the real engine (snake_case) and the legacy stub shape → the canonical rich `RcaHypothesis`. Rich `RcaHypothesis` type (`rootCause/confidence/evidence/blastRadius/remediationSteps/automationAvailable/automationPlaybook`); `client.runRca` normalizes; `useRunRca` falls back to `analyzeRca` in demo mode; `RcaPanel` renders blast-radius chips + remediation steps + automation playbook affordance and works in demo mode. Tests in `test/rca.test.ts` | [x] | `lib/rca.ts` + `types/index.ts` + `api/client.ts` + `hooks/useRca.ts` + `components/RcaPanel.tsx`; `test/rca.test.ts` (14); 1125 tests, tsc + build green |
| U2 | Un-shadow the real engine — rename the `lab.py` stub route to `/api/lab/rca` so `/api/rca/analyze` resolves to the real `RCAEngine` (`main.py:1083`); backend suite stays green | [x] | `backend/routers/lab.py` (`@router.post("/api/lab/rca")`); backend lab/rca pytest 21 pass (pre-existing unrelated `test_config_gen.py` failures untouched) |

---

### V. Backend config-gen repair — green suite (sourced 2026-07-06)

> The backend pytest suite had 21 standing failures on `main`, masking real
> regressions. 8 were environment (`cryptography` missing `_cffi_backend` in
> the web container → all JWT/auth tests panic). 13 were `test_config_gen.py`
> drift — and investigating exposed a REAL production bug: `_build_device_
> context` stopped supplying variables the Jinja2 templates reference
> (StrictUndefined), so `/api/generate-configs` returned "! CONFIG GENERATION
> ERROR" comments instead of configs for NX-OS leaf, IOS-XE access, and
> IOS-XE distribution.

| # | Item | Status | Notes |
|---|------|--------|-------|
| V1 | Repair the backend config-gen context + tests → whole suite green — `_build_device_context` now supplies `spine_ips` (IP-plan spine loopbacks by role, else the `10.0.i.i` scheme — leaf RR sessions point at the loopbacks spines actually get), `voice_vlan` (from VLAN list by name), `dot1x_enabled` (security list), `dai_enabled`/`dhcp_snooping` (campus default), `mgmt_mask`, plus the documented contract flags `bgp_evpn`, `vxlan_vni_base`, `pfc_queues`, and `roce_enabled` now true for GPU use cases per §6.5 (qos_policy already OR'd `uc=="gpu"`). Tests updated where behavior intentionally changed (hostname `DC-SPINE-01` w/o org prefix; empty `selectedProducts` → default-sizing fallback; dash not underscore in hostname filters). Session-start hook installs `cffi` to fix the auth-test env panic. Backend suite 321 passed/21 failed → **342 passed/0 failed**. Follow-up noted: `ios_xe/firewall.j2` doesn't exist → `fw` devices get a stub comment | [x] | `backend/config_gen.py` + `backend/tests/test_config_gen.py` (27 pass) + `.claude/hooks/session-start.sh` |
| V2 | Perimeter firewall base template + hardcoded-credential purge — (1) new `templates/ios_xe/firewall.j2` (V1's follow-up): base FW device config (hostname/domain/AAA/SSH, OOB MGMT VRF, loopback, OUTSIDE/INSIDE/DMZ data-plane interfaces w/ `<CHANGE-ME-*>` addressing, default route, logging/NTP, VTY ACL) — zones/zone-pairs/NAT stay in the policy generator; (2) `include_firewall_policy` now defaults ON for `layer == "fw"` (a dedicated fw without its policy was just a router — FW devices now get the full ZBF appended, 1.5k-line config); (3) **credential purge**: 19 hardcoded `ChangeMe!`/`$6$ChangeMe` literals across 7 device templates (ios_xe access/core/distribution/wan_router admin secrets, BGP password, IPsec PSKs, SNMPv3 keys; junos root hashes, IS-IS auth, SNMPv3) + 17 `*-CHANGEME` non-canonical placeholders in `policies/security_hardening.py`/`control_plane.py` → all normalized to canonical `<CHANGE-ME-*>` per §6.3. 4 new tests incl. a rendered-config no-hardcoded-credentials sweep across dc/campus/gpu | [x] | `templates/ios_xe/firewall.j2` (new) + 7 templates + 2 policies + `config_gen.py`; backend pytest 342→346 |

---

### W. Design diff / change review (sourced 2026-07-07)

> §23 sourcing priority 4 (richer change review). H1 serializes a full design
> (`DesignExport`: intent + requirements + BOM + configs) and imports it, but
> there is no way to **compare two designs** — e.g. a saved baseline vs. the
> current working design — before re-deploying. Enterprise change review needs
> a field-level diff (what intent/requirements changed), a BOM delta
> (added/removed/changed devices, cost delta), and a per-device config diff
> (unified hunks) so an operator can see exactly what a redeploy will change.

| # | Item | Status | Notes |
|---|------|--------|-------|
| W1 | Design diff engine — new `lib/design-diff.ts` (`diffDesigns(a, b)` over two `DesignExport`s → `{intentChanges, requirementChanges, bomDelta, configDelta, summary}`): field-level intent/requirements changes (added/removed/changed w/ before→after), BOM delta by device id (added/removed/changed + capex delta), per-device **LCS-based unified config diff** (added/removed/modified files w/ line-level hunks, long unchanged runs elided w/ context), `diffToMarkdown` report. Wired into Step 4 Summary tab "Compare Designs (Change Review)" card (upload a baseline JSON → summary chips + intent/requirement tables + BOM delta + colored config hunks + download .md report). Pure + 10 tests | [x] | `lib/design-diff.ts` + `test/design-diff.test.ts` (10) + `Step4NetworkDesign.tsx`; 1158 tests, tsc + build green |

---

### X. Production-grade config hardening (sourced 2026-07-10)

> User directive: "keep improving until it produces production-grade BOM,
> network design and config." A pre-deployment audit — generated real DC
> (Cisco/Arista/Juniper), GPU and campus designs and had senior network
> architects review them — found the configs **NOT deployable as generated**.
> This group tracks each finding to closure. Method: `frontend/src/test/_dump`
> harness (temporary) dumps BOM+configs for realistic scenarios; review each
> vendor's output against real syntax; fix generator + add regression tests.
>
> **Audit findings (severity from the review):**
> - **CRIT** NX-OS/Arista/Juniper overlay BGP has ZERO real neighbors — every
>   peer line was a commented `<CHANGE-ME-spineN-loopback>` stub → fabric dead.
> - **CRIT** ASN model incoherent — spine iBGP-RR (`route-reflector-client`,
>   same-AS) but leaves use unique ASNs (eBGP) → OPEN mismatch, no session.
> - **CRIT** NX-OS IOS-isms: `aaa new-model`, `username … privilege 15`,
>   tacacs without `feature tacacs+` → NX-OS parser rejects.
> - **CRIT** Arista leaf IS-IS NET malformed (14 hex digits); Juniper has no
>   `family iso`/NET at all → underlay never starts.
> - **CRIT** Juniper eBGP-over-loopback missing `local-address lo0.0` +
>   `multihop`; leaf jumbo MTU on the wrong interfaces; no `vlans`/VNI map.
> - **MAJOR** NX-OS leaf had no anycast-gateway SVI (no default gateway);
>   Arista VLAN 10 referenced but never created + no shared MLAG VTEP;
>   vPC/MLAG peer-links commented out (never initialize).
> - **MAJOR** firewall device mislabeled (Firepower 4145 emitting IOS-XE ZBF).
> - **VALIDATOR BUG** V-10 misparsed `access-group name <ACL>` → false
>   "undefined ACL named 'name'". BOM: optics list omits host-facing DACs and
>   firewall-uplink optics; GPU spine count balloons (40 spines for 512 GPUs).

| # | Item | Status | Notes |
|---|------|--------|-------|
| X1 | NX-OS control plane made deployable — (1) **real eBGP EVPN neighbors**: `nxosSpineConfig` emits one `neighbor <leaf-lo0>\n inherit peer LEAF-PEER\n remote-as <leaf-asn>` per leaf derived from `allDevices` (leaf lo0 `10.255.2.(i+1)`, ASN `65001+i`); `nxosLeafConfig` emits one `neighbor <spine-lo0>\n inherit peer SPINE-PEER` per spine (`10.255.1.(i+1)`, template `remote-as 65000`) — no more commented `<CHANGE-ME-spine*>` stubs; (2) **coherent eBGP**: dropped `route-reflector-client` (iBGP-only) from the spine, kept `retain route-target all`; (3) **IOS-ism purge**: removed `aaa new-model`, `username admin privilege 15 … password 5` → `username admin password <CHANGE-ME> role network-admin`, added `feature tacacs+`; (4) **anycast gateway**: leaf now emits `fabric forwarding anycast-gateway-mac` + `interface Vlan10` (anycast-gateway, `<CHANGE-ME-tenant-anycast-gw>`) + L3VNI `Vlan900 ip forward`. 6 new configgen tests (fabric wiring, AAA, anycast); rewrote 2 tests that had asserted the `aaa new-model` bug | [x] | `configgen.ts` `nxosSpineConfig`/`nxosLeafConfig`; `configgen.test.ts` (110→116) |
| X2 | Validator V-10 access-group parse fix — `checkAcl` misparsed `match access-group name <ACL>` (captured the literal `name`) → false "undefined ACL" warn on every firewall; now skips the optional `name` keyword + trailing `in`/`out` direction, and recognizes NX-OS `ip access-list NAME` (no standard/extended) as a definition. 3 new tests | [x] | `config-validator.ts`; `config-validator.test.ts` (40→43) |
| X3 | Arista EOS fabric deployability — (1) **real eBGP neighbors** from `allDevices`: spine emits flat EOS `neighbor <leaf-lo0> peer group LEAF-PEER` + `remote-as <leaf-asn>` per leaf; leaf emits `neighbor <spine-lo0> peer group SPINE-PEER` per spine (no more `<CHANGE-ME-spine*>` stubs); (2) dropped `route-reflector-client` + the invalid indented `peer-group NAME` block → flat EOS `neighbor NAME peer group` form; (3) **fixed malformed IS-IS NET** — `0101.0255.000${idx+101}` overflowed to 13/14 hex digits (EOS rejected it → underlay dead); now `padStart(4)` 12-hex system-id on spine + leaf; (4) created the referenced global `vlan 10 name SERVERS` (Vxlan1 mapped it but it was never defined). 3 new tests. Remaining (shared MLAG VTEP `ip address virtual`, MLAG peer-link members) rolled into X5 | [x] | `configgen.ts` `aristaSpineConfig`/`aristaLeafConfig`; `configgen.test.ts` (116→119) |
| X4 | Juniper JunOS fabric deployability — (1) **`family iso` NET** on lo0 (`49.0001.<12hex>.00`) + on every IS-IS transit unit (et-0/0/0-1 spine, et-0/0/48-49 leaf) — IS-IS was completely dead without it; (2) eBGP-over-loopback now has `local-address lo0.0` + `multihop ttl 3` on both groups (sessions couldn't establish without them); (3) **real neighbors** from `allDevices` — spine `group LEAVES neighbor <leaf-lo0> peer-as <leaf-asn>` per leaf, leaf `group SPINE-RR neighbor <spine-lo0> peer-as 65000` per spine (was `<CHANGE-ME-*>` stubs; threaded `allDevices` into both generators + dispatch); (4) `set vlans V10 vlan-id 10 / vxlan vni 10010` (overlay advertised nothing without it); (5) `set switch-options route-distinguisher <lo0>:1`; (6) **jumbo MTU moved to the real uplinks** et-0/0/48-49 (was on unused et-0/0/0-1 → VXLAN frames dropped); (7) converted bare `!` separator lines to `#` (invalid in Junos) via a `.replace(/^!$/gm,'#')` post-pass. 4 new tests | [x] | `configgen.ts` `juniperSpineConfig`/`juniperLeafConfig` + dispatch; `configgen.test.ts` (119→123) |
| X5 | **GPU/DC spine-tier sizing made physically honest** — the audit's two BOM findings fixed together: (1) `computeSpineLeaf` used `rawUplinksNeeded` (a BANDWIDTH quantity) directly as the spine SWITCH count → 512 GPUs @400G/1:1 produced **56 spines / $15.4M**; now `uplinksPerLeaf = clamp(rawUplinksNeeded, 2, leafSku.uplinks)` (redundancy floor 2, capped by physical ports) and `spineCount = max(uplinksPerLeaf, ceil(leafCount×uplinksPerLeaf / spinePorts), 2)`; (2) the old `ceil(leafCount/spinePorts)` fan-out **under-built the spine tier** — dc/2048ep/25G quoted 200 spine-leaf cables on 4×36=144 spine ports; the port-supply term fixes it (now 6 spines / 216 ports). Also fixed the unrealistic GPU-leaf SKU specs: NX-9332C + 7050CX3 (32×100G boxes) had `uplinks: 2` → now 8 (24 down / 8 up production split). 512-GPU NVIDIA BOM: 56→**8 spines**, $15.4M→**$10.7M**, and `validateBOM` correctly warns the 1:1 target degrades on an 8-uplink leaf (capacity views agree per I5). New e2e invariant **8a′**: spine tier must supply ≥ leafCount×uplinks ports + leaf uplinks ≤ leaf SKU ports (all 193 scenarios). ~20 `bom.test.ts` assertions recomputed with corrected math comments | [x] | `bom.ts` `computeSpineLeaf` + `products.ts` (9332c/7050cx3 uplinks 2→8) + `bom.test.ts` + `e2e-journey.test.ts`; 1172 tests, tsc + build green |
| X6 | Firewall device platform correctness — the BOM's Cisco firewalls (FTD 4145/1150) emitted IOS-XE ZBF CLI that Firepower hardware cannot run. New `ciscoFtdFirewallConfig()`: section 1 is the REAL FTD CLI bootstrap (`configure network hostname/ipv4 manual/dns`, `configure ssh-access-list`, `configure manager add <fmc-ip> <reg-key>` — the only CLI a real FTD accepts); section 2 is a declarative **FMC policy manifest** (interfaces+zones, static routing, access-control policy w/ IPS+file inspection + default-block, NAT (PAT + static DMZ), platform settings NTP/syslog/SSH, SNMPv3 health) since FTD policy is FMC-managed, never flat CLI. Exported `isFtdModel()` (`ftd|firepower|fpr`) dispatches Cisco firewalls by model — router-class boxes (ISR/Catalyst) keep genuine IOS-XE ZBF; dropped the old "this is really IOS-XE" apology note from the ZBF header. 3 new tests | [x] | `configgen.ts` `ciscoFtdFirewallConfig`/`isFtdModel` + dispatch; `configgen.test.ts` (123→126); 1175 tests, tsc + build green |
| X7 | vPC / MLAG data-plane completeness + optics BOM correctness — (a) **NX-OS**: real vPC peer-link (`interface port-channel<pairId>` + `vpc peer-link` + 2 member interfaces at the ports just below the fabric uplinks — was all comments, so vPC never initialized) + **anycast VTEP VIP**: loopback1 gains a pair-shared `10.254.1.<pairId>/32 secondary` advertised in BGP (vPC pairs previously appeared as 2 separate VTEPs); (b) **Arista**: real MLAG peer-link members (Ethernet just below uplinks, `channel-group <pairId>00 mode active`), **deterministic /31 MLAG peering** on Vlan4094 (`10.253.<pairId>.0/.1`, primary/secondary — was `<CHANGE-ME-*-mlag-peer-ip>` placeholders), and **shared anycast VTEP** — both pair members now use ONE Loopback1 IP `10.254.0.<pairId>` (audit A-M4: unique VTEPs black-hole multihomed traffic); (c) **optics BOM**: `buildOptics` no longer buys 2 transceivers for DAC/AOC runs (integrated — was double-counting) and the catalog gains 40G (QSFP-40G-SR4/LR4) + 1G (GLC-SX/LH) optics, so 40G firewall-uplink fiber runs are no longer silently dropped from the BOM. 3 configgen + 3 bom tests; 2 stale tests updated (placeholder assertion, uplink counting) | [x] | `configgen.ts` (nxos/arista leaf) + `bom.ts` (`buildOptics`, `OPTIC_CATALOG`); 1181 tests, tsc + build green |

---

### Y. Production-grade hardening, 2nd-pass audit (sourced 2026-07-11)

> Second architect review of the post-group-X output (same dump-and-review
> method; scenarios in `frontend/src/test/_dump.test.ts` pattern, dumps under
> scratchpad/audit2). **All group-X fixes held**; these are the next tier.
> Key theme: **fix-parity** — each first-audit fix landed on some vendors only.
>
> **Remaining findings (by area, severity from review):**
> - **NX-OS DC**: DC-4 spine configures Ethernet1/37-50 on a 36-port 9336C
>   (port overflow) + leaves wire uplinks only to spines 1-4 but BGP-peer all
>   6 (spines 5-6 dark) — link *distribution* must round-robin across all
>   spines & respect spine port count; DC-6 93180YC-FX uplinks emitted on 25G
>   server ports Eth1/45-48 instead of the 100G ports Eth1/49-54 (uplink ports
>   should use the SKU's real uplink port range); DC-7 no server-facing vPC
>   member ports (day-N note at minimum); MINORs: `version 10.3(x)` artifact,
>   `$(date -u …)` unrendered banner, dead CONNECTED-TO-ISIS tag-100 map,
>   unused spine features, missing advertise-pip/virtual-rmac.
> - **Campus IOS-XE**: C-1 mgmt plane sourced from `Vlan99` SVI that is never
>   created (both dist+access unmanageable — add `interface Vlan99` w/ mgmt
>   IP); C-3 access MEC (both uplinks in one LACP Po) toward two standalone
>   C9500s requires StackWise Virtual on the dist pair (or split uplinks+STP);
>   C-4 access uplink trunk missing `ip dhcp snooping trust` (all client DHCP
>   dropped); C-5 OSPF area auth enabled with no md5 keys on any interface;
>   C-6 no dot1x at all despite A3 scope; C-7 verify STP 4096/8192 split;
>   dist still has no downlink trunks to access / uplink-to-core.
> - **Arista**: A-M1 no tenant gateway (no Vlan10 SVI `ip address virtual`,
>   no L3VNI/VRF — NX-OS got this in X1, Arista parity missing); A-M2 MLAG
>   pair should share one ASN + iBGP across Vlan4094; A-M3 firewall↔fabric
>   integration absent (24 cables land on unconfigured spine ports); MINORs:
>   `dns server` → `ip name-server`, snmp user syntax, MLAG pair-id derived
>   from global idx (fragile), no host-port config.
> - **Juniper**: J-C1 fabric interfaces have `family iso` but NO `family
>   inet` address → underlay carries no IPv4 (BGP can never establish);
>   J-C2 spine configures only et-0/0/0-1 for 26 leaves / leaf only 2 uplink
>   ports for 4 spines (topology-driven port counts missing — Arista/NX-OS
>   have `closFabricLinks`, Juniper doesn't); J-C3 leaf missing global
>   `set routing-options autonomous-system`; J-M1 spine local-as == global AS
>   (remove); J-M2 SRX still emits bare `!` lines (X4 post-pass not applied);
>   J-M3 SRX zones bind nonexistent ge- interfaces + cluster has no fab/reth;
>   J-M4 no ESI-LAG / IRB gateway; MINOR: isis auth-key without
>   authentication-type md5.
> - **NVIDIA Cumulus**: N-C1 RoCE/PFC/ECN is ALL COMMENTS (traffic.conf
>   lines commented; only a software fq_codel qdisc on swp1) — GPU fabric is
>   lossy, violates §6.5; N-C2 `router bgp <CHANGE-ME-asn>` + placeholder
>   loopbacks (all other vendors auto-assign; identical placeholder on both
>   roles → same-ASN eBGP = zero sessions); N-C3 spine `neighbor swp1-swp64
>   interface peer-group` is invalid FRR range syntax; N-C4 leaf peers only
>   swp63-64 (2 spines) vs BOM's 8; N-M1 bare `route-reflector-client` line
>   on eBGP; N-M2 deprecated NCLU `net add` cmds on Cumulus 5.x (NVUE);
>   N-M3 `auto swp1-64` invalid ifupdown2 range + broken mgmt VRF stanza;
>   N-M4 EVPN with zero VNIs. Generator likely needs a full NVUE rewrite.
> - **FTD manifest**: byte-identical across DC and campus (no design-specific
>   INSIDE-NETS/subnets); fabric-side firewall handoff ports unconfigured on
>   leaf/dist (ties to A-M3).

| # | Item | Status | Notes |
|---|------|--------|-------|
| Y1 | Overlay-establishment parity criticals — (1) **NX-OS**: `ebgp-multihop 2` on BOTH peer templates (loopback eBGP never established — same class as X4's Juniper fix); spine **NH-UNCHANGED** route-map out on the EVPN AF (`set ip next-hop unchanged` — spine is not a VTEP; without it leaves tunnel to the spine loopback and blackhole); **explicit fabric-wide RTs `65000:<vni>`** replacing `route-target auto` (auto derives ASN:VNI — with unique per-leaf eBGP ASNs no leaf imports any other leaf); eBGP ECMP (`maximum-paths 64` not `ibgp`, `bestpath as-path multipath-relax` — needed for the vPC VIP advertised from 2 ASNs); LOOPBACKS prefix-list now covers the VTEP 10.254/16 range. (2) **Arista**: `ip routing` (+`ip routing vrf MGMT`) — EOS is L2-only by default, fabric didn't forward; `vrf instance MGMT` created + `Management1` joined to it (route/eAPI referenced a nonexistent VRF); leaf gains its missing `interface Management1` block entirely; `ebgp-multihop 3` on both peer groups; leaf `maximum-paths 64 ecmp 64` (was 4 on a 6-spine fabric). (3) **Campus**: dist gains `interface Loopback0` (10.255.3.x router-id, in OSPF — clears the V-12 warn) and a REAL peer-link Port-channel + 2 TenGig members (was commented, C-2 class). 7 new tests; 2 auto-RT tests rewritten (they asserted the DC-2 bug) | [x] | `configgen.ts` (nxos spine/leaf, arista spine/leaf, iosxeCampusConfig); `configgen.test.ts` 129→136; 1189 tests, tsc + build green |
| Y2 | NX-OS/Arista wiring honesty — (1) **staggered round-robin**: `closFabricLinks` now lands leaf uplink `i` on spine `(leafIdx+i) % spineCount` instead of the old `i % spineCount` that started every leaf at spine 1 → with `uplinks < spineCount` the remaining spines were **dark** (DC-4: spines 5-6 had zero links yet were still BGP-peered → Idle forever) while spines 1-4 over-subscribed; now all 6 spines get ~equal downlinks (33/34/34/34/33/32 for 50 leaves × 4) and total downlinks == total uplinks; (2) **spine port cap**: a spine truncates its link list at `dev.ports` (was emitting Ethernet1/37-50 on a 36-port 9336C); (3) **dedicated uplink ports**: new `Product.uplinkStart`/`BOMDevice.uplinkStart` (93180YC-FX = 49) threaded through `buildDeviceList`; `renderNxosFabricLinks`/`renderAristaFabricLinks` put fabric uplinks on Eth1/49+ (the 100G ports) not the 25G server ports Eth1/45-48 (DC-6 — 25G↔100G won't link), and vPC/MLAG peer-link members move to the leftover dedicated ports. 4 configgen tests + permanent e2e invariant 8a″ (no dark spine, no port>SKU, leaf uplinks in-range, all Cisco/Arista scenarios) | [x] | `configgen.ts` `closFabricLinks`/`renderNxos/AristaFabricLinks` + `products.ts`/`types` `uplinkStart` + `bom.ts`; `configgen.test.ts` 136→140 + `e2e-journey.test.ts`; 1192 tests, tsc + build green |
| Y3 | Campus deployability (C-1..C-6) — (1) **C-1**: `interface Vlan99` mgmt SVI on BOTH dist (`10.255.99.<idx+1>/24`) and access (+ `ip default-gateway`) — the whole mgmt plane (TACACS/NTP/syslog/SSH) sourced from an SVI that never existed; (2) **C-2**: dist gains real access-facing `DOWNLINK-TO-ACCESS` trunk range (Ten1/0/1-42) + a routed `UPLINK-TO-CORE` interface on its first uplink port (concrete, replaces `<CHANGE-ME-uplink-to-core>` refs in track/OSPF); (3) **C-3**: access MEC replaced with **split uplinks** (UPLINK-1→A01, UPLINK-2→A02, no port-channel — cross-chassis LACP to two standalone C9500s would suspend a member; RPVST+HSRP handle failover); (4) **C-4**: `ip dhcp snooping trust` on both access uplink trunks (client DHCP was 100% dropped); (5) **C-5**: `ip ospf message-digest-key 1 md5` on the core uplink to match the area auth; (6) **C-6**: 802.1X — global `dot1x system-auth-control` + radius server + `aaa authentication dot1x`, per-port `authentication port-control auto`/`dot1x pae authenticator`/`mab` fallback; + `switchport trunk native vlan 99` on campus trunks (native-VLAN minor). 5 new tests; 1 rewritten (it asserted the C-3 MEC bug) | [x] | `configgen.ts` `iosxeCampusConfig`; `configgen.test.ts` 140→145; 1197 tests, tsc + build green |
| Y4 | Arista tenant gateway + MLAG ASN model — (1) **A-M1 tenant gateway parity with NX-OS X1**: leaf now emits `vrf instance TENANT-A` + `ip routing vrf TENANT-A`, `ip virtual-router mac-address`, `interface Vlan10` w/ `ip address virtual <CHANGE-ME-tenant-anycast-gw>/24`, `vxlan vrf TENANT-A vni 50000` on Vxlan1, and a BGP `vrf TENANT-A` block (rd `<routerId>:50000`, RTs `65000:50000`, redistribute connected) — servers in VLAN 10 previously had no first-hop and no inter-VNI routing; multisite adds stretched `65100:50000` DCI RTs (A7 parity); (2) **A-M2 MLAG pair single-ASN + peer-link iBGP**: leaf ASN is now pair-based (`65000 + pairId` — both MLAG members share one ASN; spine's per-leaf `remote-as` updated to match `65000 + floor(i/2)+1`) and the pair runs iBGP across the Vlan4094 /31 (`neighbor MLAG-PEER remote-as <pairAsn>` + `next-hop-self`) so a member that loses all uplinks still has routes via its peer; (3) EOS minors: `dns server` → `ip name-server`, SNMPv3 fixed to `snmp-server group NETDESIGN-RO v3 priv` + `user NETDESIGN-USER NETDESIGN-RO v3` (was malformed `priv-v3` group). 4 new tests; 1 X3 assertion updated (per-leaf → pair ASN) | [x] | `configgen.ts` `aristaLeafConfig`/`aristaSpineConfig`; `configgen.test.ts` 145→149; 1201 tests, tsc + build green |
| Y5 | Juniper underlay IPv4 + topology-driven ports + SRX cluster — (1) **J-C1**: new `renderJuniperFabricLinks()` (reuses `closFabricLinks`): every fabric interface now gets `family inet <10.99.x.y/31>` + `family iso` + jumbo MTU + its IS-IS statement — before, links carried only `family iso`, so IS-IS formed ISO adjacencies but the underlay had NO IPv4 and BGP-over-loopback could never establish; (2) **J-C2**: spine downlink count is topology-driven (one et-0/0/N per assigned leaf link with staggered round-robin + matching /31s both ends — was hardcoded et-0/0/0-1 for 26 leaves), leaf uplinks land at et-0/0/<ports>+ (0-based, after the access ports); (3) **J-C3/J-M1**: leaf gains global `set routing-options autonomous-system <asn>` (Junos won't run BGP without it) and the redundant `local-as` dropped on both roles; (4) isis `authentication-type md5` added next to the auth-key (silently unapplied otherwise); (5) **J-M2/J-M3 SRX**: `!`→`#` post-pass applied; real cluster data-plane — xe- members → reth0/1/2 (UNTRUST/TRUST/DMZ) w/ family inet, fab0/fab1 links, zones bind reth units instead of nonexistent ge-0/0/x. 5 new tests; X4 fixture updated to real QFX port specs | [x] | `configgen.ts` `renderJuniperFabricLinks` + juniper spine/leaf/srx; `configgen.test.ts` 149→154; 1206 tests, tsc + build green |
| Y6 | NVIDIA Cumulus rewritten to NVUE (5.x) — `nvidiaSpectrumConfig` is now a pure `nv set` config (NCLU was removed in 5.x; the old `/etc/network/interfaces` used invalid `iface swp1-64` range stanzas + a contradictory `iface mgmt` dhcp/static/vrf block): (1) **N-C1**: `nv set qos roce enable on` + `mode lossless` — REAL Spectrum lossless (PFC pri-3, ECN/WRED, buffer carving in one profile); the old output had PFC/ECN as comments only → the GPU fabric shipped LOSSY (§6.5 violation); (2) **N-C2**: auto identity like every other vendor — spine ASN 65000 / lo `10.255.1.<i+1>`, leaf `65001+idx` / `10.255.2.<i+1>` (was `<CHANGE-ME-asn>` on BOTH roles → same-ASN eBGP = zero sessions); (3) **N-C3/N-C4**: per-port BGP-unnumbered neighbors (`neighbor swpN remote-as external` + unnumbered + BFD + 3/9 timers) — leaf peers ALL its uplink ports (top `uplinks` swps), spine one per assigned link via `closFabricLinks` (no more invalid `neighbor swp1-swp64` FRR range); (4) **N-M1/M4**: dropped `route-reflector-client`-on-eBGP and the empty EVPN AF (pure eBGP L3 per RFC 7938); (5) **N-M3**: `eth0` in the mgmt VRF via NVUE. Validator: `extractLoopbacks` now parses the NVUE loopback (`nv set interface lo ip address X/32`) so V-02/V-12 see real IPs. 5 new tests | [x] | `configgen.ts` `nvidiaSpectrumConfig` + dispatch (`allDevices`) + `config-validator.ts` `extractLoopbacks`; `configgen.test.ts` 154→159; 1211 tests, tsc + build green |
| Y7 | Firewall↔fabric integration (A-M3 + FTD manifest) — the BOM cabled every FW to every spine (DC) / dist (campus) but **neither end configured those ports**, so 24 cables landed on unconfigured interfaces and the FW was an island. New shared `fwHandoffPlan(dev, allDevices, role)`: one routed **/31 per firewall** — fabric side `10.98.<peerIdx+1>.<fwIdx*2>`, FW side `.1` — ports allocated after the fabric links (spine) / core uplink (dist) and dropped rather than overflowed past the SKU. Emitted by NX-OS spine, Arista spine, and IOS-XE distribution. `ciscoFtdFirewallConfig` now takes `useCase` + `allDevices` and is **design-specific** (was byte-identical across every design): per-spine/dist INSIDE interfaces with the matching `/31`, ECMP static routes back to the fabric, and use-case INSIDE-NETS (DC/GPU/multisite → tenant `10.10.0.0/16` + fabric loopbacks `10.255.0.0/16`; campus → VLAN 10 `10.10.10.0/24` + mgmt `10.255.99.0/24`). Both ends verified address-coherent. 4 new tests | [x] | `configgen.ts` `fwHandoffPlan` + nxos/arista spine + `iosxeCampusConfig` + `ciscoFtdFirewallConfig`; `configgen.test.ts` 159→163; 1215 tests, tsc + build green |

---

### Z. Production-grade hardening, 3rd-pass audit (sourced 2026-07-19)

> Third architect review (two independent reviewers: Cisco/campus + multi-vendor)
> of the post-group-Y output; dumps under `scratchpad/audit3`. All Y fixes held.
> **Both reviewers independently identified the same two structural themes**, which
> is the most useful output of this audit:
> 1. **fix-parity** — a Y-series fix landed on 1–2 vendors of 5 (the Y1 NX-OS
>    EVPN next-hop fix was never ported to Arista/Juniper → both blackholed).
> 2. **BOM↔config disagreement** — the config truncates/ignores what the BOM bills.
>
> Both are mechanically testable; the recommended shape is a **per-vendor
> invariant matrix** ("every vendor with an eBGP EVPN spine asserts a
> next-hop-unchanged token"; "cable qty ≤ available ports and == Σ configured
> interfaces"). Z1 introduced the first such matrix.
>
> **Verified-correct by both reviewers** (so the prior 14 PRs hold): NX-OS real
> per-leaf eBGP + multihop + NH-UNCHANGED + explicit RTs + anycast GW/L3VNI/NVE
> mutually consistent + PIP/VIP loopback1 + real vPC peer-link + uplinks on 100G
> ports + no dark spine + valid NETs; Arista shared VTEP w/ unique RDs + MLAG
> /31s + tenant VRF; Juniper `family iso`+`family inet` both ends + topology-driven
> ports + global AS + SRX reth/fab; Cumulus NVUE identity + per-port unnumbered
> neighbors + mgmt VRF (**the only vendor that gets the mgmt VRF fully right**).
> **Address plan verified non-overlapping** across 10.98/10.99/10.253/10.254/
> 10.255.x/10.10 at all tested scales, and I separately verified zero port
> collisions and zero duplicate /31s across all 4 designs.

| # | Item | Status | Notes |
|---|------|--------|-------|
| Z1 | Fabric-forwarding criticals — (1) **XC-1 fix-parity, the highest-value finding**: the Y1 NX-OS EVPN next-hop fix existed on NX-OS only; Arista and Juniper spines had NO next-hop treatment, so an eBGP spine (not a VTEP) rewrote every EVPN next-hop to its own loopback → **100% overlay blackhole on 2 of 3 vendors**. Added `neighbor LEAF-PEER next-hop-unchanged` (EOS) + `multihop no-nexthop-change` (Junos); (2) **C-1**: NX-OS had `feature nv overlay` but never the global `nv overlay evpn` (§10) — the l2vpn evpn AF, the `evpn` MAC-VRF block and `host-reachability protocol bgp` were all inert on 56 devices; (3) **M-1**: leaves BGP-peered ALL spines while the staggered planner wires a subset, so with `uplinks < spineCount` each leaf carried permanently-Idle sessions to spines >2 hops away (`ebgp-multihop 2` can never reach them) — now derived from `closFabricLinks`, one session per *distinct linked* spine, on all 3 EVPN vendors; (4) **XC-3**: NO vendor configured a single host/server port — VLAN 10, the anycast GW and the NVE served nothing that could physically attach. Added server-access ports (NX-OS `switchport access vlan 10` + edge/BPDU-guard + `vpc orphan-port suspend`, EOS equivalent, Junos `family ethernet-switching`, Cumulus routed /31 host ports for rail-optimized GPU); (5) **A3-2**: EOS trunk-group semantics filtered VLAN 10 OFF the MLAG peer-link (only group-carrying VLANs traverse it) → added `trunk group MLAG_PEER` to vlan 10; (6) **J3-2/J3-6/J3-7**: Juniper was the last vendor with no tenant gateway — added `irb.10` + `virtual-gateway-address` + `TENANT-A` VRF w/ `ip-prefix-routes`, plus `forwarding-table export LOAD-BALANCE` (Junos programs ONE FIB next-hop without it — a 4-spine fabric forwarded on one spine) and `isis level 1 disable` (L1 was left enabled + unauthenticated). New **cross-vendor parity matrix** in the tests: every EVPN vendor asserts its own next-hop token, peers-only-linked-spines, and host ports. 13 new tests | [x] | `configgen.ts` (nxos/arista/juniper spine+leaf, cumulus); `configgen.test.ts` 163→176; 1228 tests, tsc + build green |
| Z2 | **BOM↔config physical honesty** (both reviewers, independently the #2 theme) — (a) **link speed now `min(both ends)`**: cabling took the `from` device's speed, so a 400G spine facing a 100G leaf billed `QSFP-DD-400G-SR4` modules that do not fit the leaf's QSFP28 cages (the reverted-fix check flagged **56 of 193** e2e scenarios). New `speedGbps`/`portSpeed`/`linkSpeed` in `bom.ts` + `uplinkSide` on `LAYER_CONNECTS`: the end that terminates on its DEDICATED uplink block (leaf→spine, access→dist, dist→core) presents `uplinkSpeed`, not its host-port `speed` — new `Product.uplinkSpeed`/`BOMDevice.uplinkSpeed` set on the 16 SKUs whose uplink block differs (93180YC-FX 25G host/100G uplink, QFX5120, SN4600C, EX4400, 720XP, …); without it `min()` would have rated a 93180YC-FX fabric link at its 25G server-port speed. (b) **fabric rate mismatch is now configured**: `fabricRateMismatch()` in `configgen.ts` pins the faster end to the billed rate on all 3 EVPN vendors — NX-OS `speed 100000`, EOS `speed forced 100gfull`, Junos `set interfaces et-0/0/N speed 100g`; most catalog spines are 400G against 100G leaf uplinks, so those ports previously never linked. (c) **HA peer-links are cabled**: `buildCabling` emits a 2-member peer-link per leaf (vPC/MLAG) and per distribution pair — the configs have emitted them since X7/Y1 but the BOM billed none. (d) **phantom host links removed**: `leaf→gpu-compute` was a froms×tos full mesh (640 runs); now `min(leaf downlink supply, server NIC supply)`. (e) **cap-vs-truncate is a `validateBOM` error**: a spine whose free ports after the fabric links cannot seat every firewall handoff now errors instead of silently dropping the extras. New permanent e2e invariant **8a‴** (all 193 scenarios): no cable billed faster than its slower end, and every optic matches its own link's rate. 7 bom + 7 configgen tests | [x] | `bom.ts` `linkSpeed`/`buildCabling`/`validateBOM` + `products.ts`/`types` `uplinkSpeed` + `configgen.ts` `fabricRateMismatch` + `e2e-journey.test.ts`; 1242 tests, tsc + build green |
| Z3 | **North-south handoff re-homed onto border leaves** (XC-2) — the firewall was cabled to the **spines**, which cannot work in any design: an eBGP spine is not a VTEP and carries no tenant VRF, so it had nothing to route the firewall's traffic *into*; the handoff /31s were in no IGP; and no default was ever originated, so north-south traffic was impossible everywhere. New exported `borderLeaves(allDevices)` / `isBorderLeaf(dev, allDevices)` — the **last leaf pair** (already a vPC/MLAG pair, so the handoff is redundant) owns the handoff; `fwHandoffPlan(…, 'border-leaf')` allocates its ports from the top of the host block and `leafHostPortMax()` shrinks the server-access range by the same amount, so the two can never collide. Emitted on all three tenant-VRF vendors: **NX-OS** (`vrf member TENANT-A` on the handoff, `vrf context TENANT-A / ip route 0.0.0.0/0 <fw>`, and a new `vrf TENANT-A` block under `router bgp` with `advertise l2vpn evpn` — which also closes Z5's M-3 — plus `default-information originate always` on the border leaf); **EOS** (`vrf TENANT-A` interface, `ip route vrf TENANT-A`, `redistribute static` + `network 0.0.0.0/0` in the BGP VRF); **Junos** (`routing-instances TENANT-A interface xe-…`, VRF static default, `ORIGINATE-DEFAULT` policy exported into `ip-prefix-routes`). **Campus**: the distribution handoff /31s now sit in OSPF area 0 with a `network` statement and `default-information originate` (they were in no IGP, so nothing else could reach the perimeter). BOM: `LAYER_CONNECTS` cables `firewall→leaf` (qty = firewalls × 2 border leaves) instead of `firewall→spine`; the Z2 port-budget error re-homed onto the border-leaf host-port budget; the FTD manifest derives its INSIDE side from the border leaves. New permanent e2e invariant **8a⁗**: no firewall may be cabled to a spine, no spine may configure a handoff, only leaf/distribution may own one, and the tenant-VRF vendors must actually configure it. 14 configgen + 1 bom test | [x] | `configgen.ts` `borderLeaves`/`isBorderLeaf`/`leafHostPortMax`/`nextIp` + nxos/arista/juniper leaf + `iosxeCampusConfig` + `ciscoFtdFirewallConfig`; `bom.ts` `LAYER_CONNECTS`/`validateBOM`; 1258 tests, tsc + build green |
| Z3b | **Border-leaf firewall handoff parity for every remaining fabric vendor** — the Z3 e2e invariant (8a⁗) proved Nokia SR Linux, NVIDIA Cumulus, Dell OS10 and Extreme EXOS leaves configured **no** handoff at all, so their designs billed firewall cables that terminated on nothing and had no north-south path. Nokia / Dell / Extreme were closed as part of Z8 (tenant VRF + routed /31 + VRF default toward the firewall). **NVIDIA Cumulus** is closed here on its own terms: it is a pure eBGP L3 fabric (Y6, RFC 7938) with no tenant VRF, so the handoff is a routed /31 in the **default** VRF with `nv set vrf default router static 0.0.0.0/0 via <fw>` plus `redistribute static enable on` so the rest of the fabric actually learns the default. Its host-port range now derives from the shared `leafHostPortMax()` rather than its own arithmetic, so the compute range and the handoff ports can never drift apart. The e2e set is renamed `HANDOFF_VENDORS` and covers **all 7** fabric vendors — the gap cannot silently reopen for a new one. 3 new tests | [x] | `configgen.ts` `nvidiaSpectrumConfig`; `e2e-journey.test.ts` `HANDOFF_VENDORS`; 1303 tests, tsc + build green |
| Z4 | **Campus physical-layer correctness** — the C9500-48Y4C is **48×25G SFP28 (`TwentyFiveGigE1/0/x`) + 4×100G (`HundredGigE1/0/49-52`)** and has NO `TenGigabitEthernet` at all, yet every distribution data-plane command named one: all trunks, the core uplink, the FW handoff, the peer-link AND the HSRP tracked object were **rejected by the platform** (C-5). New `Product.portIf`/`uplinkIf` (+ `BOMDevice`) with `iosIfPrefix(speed)` / `hostIf(dev,n)` / `uplinkIf(dev,n)` helpers in `configgen.ts`; campus SKUs now carry real interface naming and uplink blocks — C9500 (`TwentyFiveGigE1/0/` + `HundredGigE1/0/`, `uplinkStart 49`), C9200-48P (`GigabitEthernet1/0/` + **C9200-NM-4X** `TenGigabitEthernet1/1/`, `uplinkStart 1`), C9300L (`GigabitEthernet1/1/`), C9300-48UXM (`TenGigabitEthernet1/1/`) — giving campus the `uplinkStart` parity Y2 gave the DC. Distribution now puts the peer-link on `HundredGigE1/0/49-50` and the core uplink on `1/0/51`, downlink trunks on the 25G block, and the FW handoff on the **top** of the 25G block (same discipline as the Z3 border leaf, so it can never collide with the trunk range). Access keeps all 48 in-chassis ports (C-6 — uplinks are a module, not front-panel copper). **C-7**: `ip default-gateway 10.255.99.254` was owned by nobody → Vlan99 now runs HSRP group 99 owning `.254`; `10.255.99.0/24` was in no OSPF `network` statement → added, so RADIUS/TACACS/syslog/NTP are reachable at all; and `port-control auto` had no critical-auth fallback → added `authentication event server dead action authorize vlan 10` so a RADIUS outage no longer fails every access port closed. New permanent e2e invariant **8a⁙**: no config may name a port type outside its SKU's declared prefixes (breaking one prefix trips it in 17 scenarios). 5 new configgen tests; 3 campus tests rewritten onto real SKU port naming | [x] | `types`/`products.ts` `portIf`/`uplinkIf` + `configgen.ts` `iosIfPrefix`/`hostIf`/`uplinkIf`/`iosxeCampusConfig`/`fwHandoffPlan`; 1263 tests, tsc + build green |
| Z5 | **Identity is tier-scoped + NX-OS vPC completeness** (first slice) — **M-7/A3-7** was the fabric-fatal one both reviewers flagged: `pairId`, the loopback, the VTEP and the ASN all derived from the **GLOBAL** device index, so an ODD number of preceding devices (three spines, say) split an HA pair across two pairIds — mismatched vPC domain, anycast VTEP, peer-link and ASN, silently. New exported `roleIndex(dev, allDevices, fallback)`; every generator and every peer-list now indexes **within its own tier**, so the first leaf is `10.255.2.1` / ASN 65001 no matter how many spines precede it (the regression test proves 3 and 5 spines used to split the pair: `expected '2' to be '3'`). **M-2**: `advertise-pip` + `advertise virtual-rmac` on the EVPN AF — mandatory with a PIP+VIP vPC VTEP *and* an L3VNI, or the peer imports type-5 routes with the VIP next-hop and symmetric-IRB traffic dies on the wrong-MAC check. **M-6**: NX-OS leaf ASN is now **pair-based** (`65000 + pairId`, parity with the Arista Y4 fix — the shared anycast VTEP must have one origin AS) plus a real backup routed path: `vlan 3999` / `interface Vlan3999` /31 over the peer-link with an iBGP session, so a member that loses every uplink reaches the fabric via its peer instead of black-holing. **M-5**: `policy-map type network-qos PM-JUMBO` under `system qos` — the routed fabric ports set MTU per-interface, but the **switched** paths (vPC peer-link, server access ports) inherited 1500 and dropped VXLAN-encapsulated frames. **M-3** was already closed by Z3 (the `vrf TENANT-A` BGP block). 9 new tests | [x] | `configgen.ts` `roleIndex`/`haPairInfo`/`nxosSpineConfig`/`nxosLeafConfig`/`nxosStdQoS` + all peer lists; `configgen.test.ts` 208→217; 1282 tests, tsc + build green |
| Z5b | **Per-vendor mgmt-plane and liveness remainders** — **A3-3 (Arista)**: every mgmt service (`tacacs-server host`, `ntp server`, `logging host`, `snmp-server`) sat in the DEFAULT VRF while `Management1` is in `vrf MGMT`, so none of them had a route to the OOB network — TACACS, NTP, syslog and SNMP were all silently non-functional. All are now VRF-pinned (`tacacs-server host … vrf MGMT`, `ntp server vrf MGMT …`, `logging vrf MGMT host …`, `snmp-server vrf MGMT`, `ip tacacs vrf MGMT source-interface`). **A3-4**: the Arista LEAF mgmt plane was a strict subset of the spine's — no syslog and no SNMP at all, so half the fleet was invisible to the NOC; brought to parity. **A3-5**: both loopbacks carry `isis enable UNDERLAY`, yet BGP also re-originated them (`network <lo>/32`), making every overlay next-hop resolve through a BGP route — a recursive next-hop EOS will not install; the `network` statements are gone. **M-4 (NX-OS)**: a plain `bfd` under a peer template with `ebgp-multihop 2` only arms SINGLE-hop BFD, so the loopback-sourced sessions had no BFD at all and fell back to the 9 s hold timer — now `bfd multihop` plus a global `bfd multihop interval 250 min_rx 250 multiplier 3`. **J3-4 (Juniper)**: the OOB default lived in `inet.0`, i.e. a DATA-PLANE default route pointing out the management port, so any unresolved production traffic was sent to the OOB network — now `set system management-instance` + the default inside `routing-instances mgmt_junos` (4 generators). **N3-3/N3-5 (Cumulus)**: the header told the operator to run `nv config replace`, which expects a YAML snapshot, on an artifact that is a script of `nv set` lines; and Cumulus alone used DHCP on eth0 while every other vendor gets a static OOB address (breaking the NMS/syslog/ZTP-callback records the rest of the pipeline generates). 6 new tests. **A3-6** also landed: the 7800R3 is a MODULAR chassis whose ports are `Ethernet<slot>/<port>`, but every Arista generator emitted a flat `EthernetN` that does not exist on it — new `aristaIf(dev, n)` + `portIf: 'Ethernet3/'` on the SKU routes all five emission sites (fabric links, FW handoff, host ports, both MLAG peer-link members) through it; the e2e 8a″ port regex widened to parse the last numeric component so modular and fixed boxes are both checked. 3 more tests. **J3-3/J3-8/N3-4 also landed**: Juniper EVPN multihomes a server with an **ESI-LAG**, not a peer-link — both members of a pair now advertise the SAME `esi` + `lacp system-id` (derived from `pairId`, so different pairs cannot collide) with `all-active`, otherwise the server sees two independent links and half its traffic is dropped. The **SRX node-1 FPC offset** was a blanket `xe-7/0/x` for every model; Junos renumbers node 1 by adding the platform's TOTAL FPC count, so it is model-specific — now a `SRX_NODE1_FPC` table, and a model we cannot state with confidence (e.g. SRX4600) gets `xe-<CHANGE-ME-node1-fpc>/0/x` rather than a plausible-but-wrong slot. The Cumulus GPU config gains the **host-side RoCE manifest** (`mlnx_qos --trust dscp` / `--pfc 0,0,0,1,0,0,0,0`, `cma_roce_tos`, ECN): lossless is a contract, and the switch half is inert unless every attached NIC marks the same priority. 3 more tests | [x] | `configgen.ts` arista spine/leaf + nxos templates + juniper mgmt + `nvidiaSpectrumConfig`; `configgen.test.ts` 238→250; 1315 tests, tsc + build green |
| Z6 | **Comment lines are never configuration** — V-08 warned "18 devices have NVE/VXLAN but no EVPN" on a `gpu-nvidia` design with no VXLAN anywhere; all 18 hits were the comment `# … (jumbo MTU for RoCE/VXLAN payloads)`. Rather than patch one detector, generalized the M9 `isCommentLine()` fix: new `stripComments`/`stripCommentsAll`, and **every content check** now runs against the comment-stripped config (V-11 keeps the raw text — it asks whether generation produced anything at all). The audit was worth doing: reverting the strip trips the new tests on **four** checks, not one — V-01 (a commented-out `router ospf` counted as a second underlay), V-05 (a `! username admin password Cisco123 <- do NOT do this` warning counted as a hardcoded secret), V-08 and V-10 (an ACL named only in a comment counted as an undefined reference). Stripping then exposed two REAL defects the comments had been masking: (a) the **FTD** bootstrap had no live NTP at all — its NTP/syslog/SNMP lived entirely in the commented FMC manifest — so V-07 was passing on comment text; added the genuine `configure ntp servers` CLI line. (b) **V-09 was Cisco/Arista-keyword-only** (same class as M3/M4): NVIDIA Cumulus expresses the whole lossless contract in ONE NVUE profile (`nv set qos roce enable on` + `mode lossless` = PFC + ECN/WRED + buffer carving), so a correctly-lossless GPU fabric FAILED "PFC/ECN/RDMA not configured on any device" — detector is now NVUE-aware. 5 new tests | [x] | `config-validator.ts` `stripComments`/`stripCommentsAll`/`checkGPUQoS` + `configgen.ts` FTD NTP; `config-validator.test.ts` 43→48; 1268 tests, tsc + build green |
| Z7 | **Address-scheme scale ceilings** (same class as the `alphaLabel` overflow fixed in E3) — every scheme built addresses by interpolating into a single octet, so past **16 spines** (`10.99.<leaf>.<16·spine+n>`), **254 leaves** (`10.255.2.<idx+1>`, `10.254.0.<pairId>`, `10.253.<pairId>.x`) or **254 campus switches** the generator SILENTLY emitted invalid IPs like `10.99.1.256`. All of it now goes through real 32-bit arithmetic: new `ipToInt`/`intToIp`/`ipAdd`. Fabric P2P links use a **flat /31 index** inside `10.99.0.0/16` (32 768 links) derived identically on both ends from (leafIdx, spineIdx, linkNum); the firewall handoff uses a shared `fwHandoffIp(peerIdx, fwIdx, fwCount)` so the fabric side and the FTD manifest can never drift; MLAG /31s are a flat index in `10.253.0.0/16`. Roles that address out of a single /24 (spine/leaf/campus loopbacks, VTEP, vPC VIP, campus mgmt SVI) go through `roleIp(primary, slot, idx)`: the first 254 devices keep their documented /24 so **existing designs are byte-identical**, and device 255 onward continues in a reserved scale-overflow supernet `10.100.0.0/14` instead of overflowing an octet. 5 new tests including 32-spine and 600-leaf fabrics and a 300-switch campus asserting **no octet > 255 anywhere**, plus both-ends-agree and no-duplicate-/31 checks at scale — reverting the fix trips them with `10.99.1.256`. Note: the tests exclude IS-IS NETs (`49.0001.0102.5500.0001.00`) via lookarounds, since those are not IPv4 | [x] | `configgen.ts` `ipToInt`/`intToIp`/`ipAdd`/`roleIp`/`RoleSlot`/`fwHandoffIp` + `closFabricLinks` + every address site; `configgen.test.ts` 203→208; 1273 tests, tsc + build green |
| Z8 | **Fabric deployability parity for Nokia / Dell / Extreme** (sourced 2026-07-27, found while scoping Z3b) — three selectable DC vendors were still in the **pre-X1 state**: the same "dead BGP overlay" defect the first audit fixed for Cisco/Arista/Juniper and Y6 fixed for NVIDIA. **Dell OS10** emitted `router bgp <CHANGE-ME-asn>` and `ip address <CHANGE-ME-loopback-ip>` on **both** roles (so even a diligent operator filling them in gets identical ASNs → eBGP impossible) plus `neighbor <CHANGE-ME-spine1-ip>` placeholder peers; **Extreme EXOS** the same (`configure bgp AS-number <CHANGE-ME-asn>`, `<CHANGE-ME-leaf-range>`); **Nokia SR Linux** had real identity but an EMPTY spine peer-group carrying an iBGP `route-reflector { client true }` on an eBGP session, and `<CHANGE-ME-spine1-lo0>` leaf peers. None of the three formed a single session. All three now get the standard treatment: auto identity (spine ASN 65000 / lo `10.255.1.x`; leaf **pair**-ASN `65000+pairId` / lo `10.255.2.x`, tier-scoped per Z5), topology-driven fabric interfaces with /31s from `closFabricLinks`, one real eBGP session per leaf (spine) and per **linked** spine (leaf), `ebgp-multihop 2` + loopback update-source, **next-hop preservation** on the spine (SRL `route-advertisement { next-hop-self false }`, EXOS `no-next-hop-self`, OS10 `route-map NH-UNCHANGED out`) since an eBGP spine is not a VTEP, server-facing host ports, and the **Z3b border-leaf firewall handoff** in a tenant VRF with a default toward the perimeter. Validator: `extractLoopbacks` now parses the EXOS loopback (`configure vlan Loopback0 ipaddress X 255.255.255.255`) — without it V-04 false-warned 312 "unreachable" peers. The Z3 e2e invariant's `TENANT_VRF_VENDORS` widened from 3 to 6 vendors. 18 new tests (a 6-assertion parity matrix × 3 vendors) | [x] | `configgen.ts` `nokiaSrLinuxConfig`/`dellOs10SwitchConfig`/`extremeExosConfig` + dispatch; `config-validator.ts` `extractLoopbacks`; `configgen.test.ts` 217→235; 1300 tests, tsc + build green |

### AA. Non-DC use cases — 4th-pass audit (sourced 2026-07-27)

> Audits 1–3 all targeted DC / GPU / campus. This pass generated **WAN,
> multisite, multicloud and O-RAN** designs and reviewed the artifacts. The
> headline finding is structural: `LAYER_CONNECTS` only ever modelled the DC
> and campus tiers, so three of eight use cases billed **no cabling and no
> optics at all**.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AA1 | **Cabling coverage for every use case + the detector gaps behind it** — (a) a WAN design produced **zero** cable and optic rows (no `wan-edge↔wan-edge` adjacency existed) and an O-RAN design produced zero **fronthaul**, which is the defining link of the architecture — a 937-device / $11.8M O-RAN quote contained none of its eCPRI fibre. Added `wan-edge↔wan-edge` plus the full O-RAN cascade (`ru→fronthaul→du→midhaul→cu→core`, `timing→fronthaul`) with `EXTRA_LINK_DISTANCES` for the link keys the wizard does not expose, and cascade-shaped quantities (each downstream element dual-homed to its upstream tier). New permanent e2e invariant **7b**: any design with >1 physical device must produce cabling, and no physical tier may be cabled to nothing — reverting the two new adjacencies trips it in **34 of 193** scenarios. (b) `mgmtBlock` had **no NTP, syslog or SNMP at all** — V-07 had only been passing because `RE_MGMT` matched the word MANAGEMENT in its *comment banner*, which Z6 correctly stopped counting; added real services. (c) `RE_MGMT` was Cisco-IOS-shaped and missed **Viptela/SD-WAN nested blocks** (`ntp` → indented `server`), so a fully-managed SD-WAN edge was reported unmanaged — same vendor-awareness class as M3/M4/Z8. (d) the SD-WAN edge genuinely had no NTP/SNMP and logged to local disk only; added. (e) the O-RAN **PTP grandmaster** had no `hostname` key at all (V-06). (f) **V-00 FAILED on a legitimate all-cloud multicloud/Aviatrix design** — those devices are Terraform/API-provisioned and have no CLI, so it is now `info`, not a failure. (g) the DCIM e2e invariant called `expect()` once per CSV row and timed out once O-RAN started producing ~7 600 cable runs; it now collects the first violation and asserts once | [x] | `bom.ts` `LAYER_CONNECTS`/`EXTRA_LINK_DISTANCES`/`buildCabling` + `configgen.ts` `mgmtBlock`/`sdwanEdgeConfig`/`oranTimingConfig` + `config-validator.ts` `RE_MGMT`/`CLOUD_SUBLAYERS` + `e2e-journey.test.ts`; 1320 tests, tsc + build green |
| AA2 | Multicloud designs contained **only** cloud gateways/transit VPCs — virtual appliances that TERMINATE tunnels, with nothing on the ground to originate them, so an 800-endpoint design had no device those endpoints could attach to. (The "emit Terraform rather than CLI" half shipped as AB5.) The BOM half needed a product decision and the user chose **an on-prem edge pair per site** — the on-ramp only, not a full fabric. `buildDeviceList` now adds `'wan-edge': numSites * 2` for multicloud/aviatrix (a pair, so one failure does not take a site off the cloud). Default SKU is the **Catalyst 8300 cEdge** (8×10G, IPsec/SD-WAN — it already declared `multicloud`); `isr4331` on the smb budget band, `juniper-mx204` under a Juniper preference; `wan-edge` added to `LAYER_PAIRS` so the wizard can state the run length, and to the four wan-edge SKUs' `useCases`. The AA1 `wan-edge↔wan-edge` adjacency already cables it. Building the tier exposed a **Z5-class identity bug** in `sdwanEdgeConfig`: `site-id` came from the GLOBAL device index, so those four routers became sites 104–107 — four SD-WAN sites for a two-site design, and the pair at each site disagreed. Now tier-scoped via `roleIndex` and **site**-scoped (both routers at a site share the site-id and differ by system-ip, which is what an SD-WAN site is), with addresses via `ipAdd` so a large site count cannot emit `10.10.300.1`. The pre-existing test asserting the buggy shape (A01 and A02 given different site-ids) was rewritten. New permanent invariant in `assertRolePresence`: **every use case must produce at least one non-cloud, non-host device** — reverting the fix trips 28 scenarios. 8 new tests | [x] | `bom.ts` `buildDeviceList`/prefs + `products.ts` + `configgen.ts` `sdwanEdgeConfig` + `e2e-journey.test.ts`; 1378 tests, tsc + build green |
| AA3 | **WAN site-count coherence** — WAN sizing derived the router count from `totalEndpoints` alone and ignored `numSites` entirely, so an 8-site design produced **6** edge routers: fewer routers than sites, leaving two sites with no edge at all. `buildDeviceList` now takes `max(endpointDerived, numSites × 2)` (a pair per site for HA), still rounded even. Endpoint-driven sizing still wins when it demands more. 2 new tests | [x] | `bom.ts` `buildDeviceList` (wan branch) |
| AA4 | **Multisite DCI billed at 1G** — the `wan-edge→spine` DCI came out as 1G `GLC-LH-SMD` in front of a 36-leaf fabric. Z2's `min()` was behaving correctly; the SKU data was incomplete. Per Cisco's hardware guide the vEdge 2000 has two PIM slots — an 8×1GE SFP PIM (host side) and a 2×10GE SFP+ PIM — so the SKU gains `uplinks: 2` + `uplinkSpeed: '10G'`, and `LAYER_CONNECTS` marks the WAN edge as the `uplinkSide` of `wan-edge→spine`/`→distribution` (it reaches the fabric on its uplink PIM, not its access ports). The e2e 8a‴ `UPLINK_SIDE` map now mirrors `LAYER_CONNECTS` — it had drifted, and caught the change in 29 scenarios. 1 new test | [x] | `products.ts` (vEdge 2000) + `bom.ts` `LAYER_CONNECTS` + `e2e-journey.test.ts`; 1323 tests, tsc + build green |

### AB. Frontend/backend engine parity (sourced 2026-08-09)

> `docs/ARCHITECTURE.md` records that five engines exist on both sides and
> "must agree". Nothing verified that they did. This group audits each pair.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AB1 | **Troubleshooting engine parity** — group O1 added 12 playbooks (stp_loop, dhcp_failure, mtu_blackhole, aaa_auth_failure, hsrp_vrrp, mac_flap, vpc_mlag, ntp_sync, hardware_failure, memory_exhaustion, routing_loop, isis_adjacency) to the **frontend only**; O3 ported just the 4 fabric ones. `POST /api/troubleshoot` therefore fell through to `GENERIC_PLAYBOOK` for half its advertised symptoms — **live mode returned a materially worse answer than demo mode**, the opposite of the intent. The 12 were transcribed mechanically out of the TSX (not hand-retyped) so the wording could not drift during the port; backend 12→24 playbooks. New `test_troubleshoot_parity.py` reads the TSX and asserts key-set equality across dropdown ⇄ frontend playbooks ⇄ backend playbooks, plus a 4-platform render check over every playbook — deleting one ported playbook trips it. **Method note:** the first diff reported a phantom "backend-only `pfc_rocev2`" because the extraction regex `[a-z_]+` silently skips keys containing digits; the parity test now carries a guard assertion and a comment for exactly that trap. 9 tests; backend 353→362 | [x] | `backend/troubleshoot.py`; `backend/tests/test_troubleshoot_parity.py` |
| AB2 | Day-N change catalog parity — **verified in parity** (7 ops both sides: bgp-neighbor, bgp-route-policy, firewall-rule, interface-config, mgmt-server, static-route, vlan). No action; recorded so the check is not repeated | [x] | — |
| AB3 | **Config-gen / drift / RCA parity — scoped**, and it surfaced a bigger finding. Config-gen is a **capability** gap, not drift: the backend's Jinja2 templates cover 5 platform families (`eos`, `ios_xe`, `junos`, `nxos`, `sonic`) against the TS engine's 10 vendors — missing Nokia SRL, NVIDIA Cumulus, Dell OS10, Extreme EXOS, Fortinet, HPE Aruba and Palo Alto. Closing it means writing ~7 template families, so it stays open as its own item rather than a parity test. The scan also found **five working export endpoints no UI ever calls** — `POST /api/export/{ansible,terraform,drawio,runbook,runbook/pdf}`, ~1085 LOC, mounted and functional (same class as the L1 orphaned panels). The Terraform one turned out to answer half of AA2 and was actioned as AB5. Drift and RCA remain unaudited | [x] | scoping only; see AB5, AB6 |
| AB4 | **Playbook content parity — measured, and mostly not what the row assumed.** The 11 pre-AB1 playbooks were written independently per side, so the row expected substantive divergence. A command-level diff reported **26 "backend-only steps"** — but inspecting them showed the two sides cover the **same topics in different words**: `ospf_adjacency` is the same four steps (neighbour state / interface params / MTU / authentication) phrased differently, `pfc_rocev2` the same four reordered. Merging those 26 would have produced 26 near-duplicate steps, which is worse than the drift. Recording that because a mechanical "make one side canonical" would have silently degraded both. Genuinely-missing content was **two playbooks**: `bgp_down` lacked BFD session state and route-map/prefix-list policy on the frontend (the frontend's MTU step was likewise backend-missing), and `vxlan_evpn` lacked **route-target import/export inspection** — the exact failure Y1 spent a PR on, where per-leaf eBGP ASNs make auto-RT derive `ASN:VNI` so no leaf imports any other. Both added to the frontend and re-transcribed to the backend. Enforced from here: **structural** parity (same step count and cause count per playbook) rather than identical prose — wording stays free, but a real coverage gap fails. The `vxlan_evpn` RT gap was found *by* that test, not before it. 3 tests | [x] | `Step6Deploy.tsx`, `backend/troubleshoot.py`, `tests/test_troubleshoot_parity.py`; backend 394→397 |
| AB5 | **Cloud Terraform for multicloud/Aviatrix** (answers half of AA2) — a multicloud design is made only of cloud gateways and transit VPCs, which are API-provisioned and have no device CLI, so the use case produced **no deployable artifact at all**. The backend already had AWS Transit Gateway, Azure Virtual WAN and GCP Network Connectivity Center stacks as Jinja2 templates behind `/api/export/terraform` — an endpoint no UI called. New `lib/cloud-terraform.ts` is the client-side mirror so it works in demo mode like every other engine (§3). The templates carry **no control flow**, only variable substitution, so they were converted mechanically rather than retyped; `backend/tests/test_cloud_terraform_parity.py` renders both engines with the same context and asserts the HCL is **byte-identical** (changing one separator in the TS mirror trips it). Two conversion traps are pinned by name: Jinja's `tojson` emits `["a", "b", "c"]` where `JSON.stringify` omits the spaces, and Jinja leaves a newline at both the header and the end of file. "Cloud Terraform (.tf)" button in the Step 4 export row, shown only for multicloud/aviatrix. 8 frontend + 7 backend tests | [x] | `frontend/src/lib/cloud-terraform.ts`, `Step4NetworkDesign.tsx`, `backend/tests/test_cloud_terraform_parity.py`; 1331 frontend / 369 backend |
| AB6 | **Export endpoints: decided per endpoint, Ansible fixed.** Auditing the four remaining unreachable endpoints found that `ansible` was not merely unreachable — the frontend had its *own* inline generator that users DO hit, and it was wrong: `ansible_network_os=ios` on **every** device regardless of vendor (so a Juniper/Arista/Nokia fleet gets the IOS cliconf plugin and fails on the first task), fabricated sequential `10.0.0.x` management IPs, and a global `become_method=enable` that is meaningless on Junos/SRL. It took only `string[]` hostnames, discarding everything the BOM knows. New `lib/ansible-export.ts` builds inventory + playbook from `BOMDevice[]`, resolving platform through the existing `ztpPlatform()` rather than a second vendor table (two mappings that must agree is the drift this codebase keeps paying for): correct `ansible_network_os` and config module for all 12 platforms, NETCONF connection for Junos/SRL, `become` only where enable mode exists, hosts grouped by BOM tier, `<CHANGE-ME-mgmt-ip>` instead of invented addressing, and one play per platform since the config module differs per NOS. 9 tests incl. a 9-vendor matrix and an end-to-end check over real BOMs. **`drawio` now shipped** as `lib/drawio-export.ts` + a Step 4 button — deliberately NOT a mirror: `backend/export/drawio.py` receives a `DesignState` without the BOM, so it *synthesises* devices from capacity counts (`SPINE-01`, capped at 20/layer) with no real hostnames, vendors or cable quantities. The browser has all of it, so this builds from `BOMDevice[]` + `CableLink[]` like `containerlab.ts`, keeping the backend's shapes/colours/layer order so both produce a recognisably identical diagram. Cell IDs are hashed from hostnames rather than `uuid4()`, so an export is **deterministic** and the diagram can be committed and diffed; tiers over 12 devices collapse to one summary node instead of 256 unreadable boxes. Byte-parity is not applicable here and that is recorded rather than papered over. 8 tests incl. XML balance, escaping and a 7-use-case sweep. Remaining: `runbook` markdown is mirror-able; `runbook/pdf` is the one genuine live-only export since a browser cannot produce it (tracked as AB8) | [x] | `frontend/src/lib/ansible-export.ts`, `lib/drawio-export.ts`, `Step6Deploy.tsx`, `Step4NetworkDesign.tsx`; 1348 frontend tests |
| AB7 | **The API emitted one vendor's CLI labelled as another's — fixed by refusing.** Scoping the template gap found it was not "the API returns less than the browser": `VENDOR_PLATFORM_OVERRIDE` covers only Arista/Juniper/NVIDIA, and every other vendor fell through to `LAYER_PLATFORM_MAP`, which for a DC leaf is `("nxos", "leaf.j2")`. So **Nokia, Dell EMC, Extreme, Fortinet, HPE Aruba and Palo Alto designs silently received Cisco NX-OS CLI**, with the generated header even claiming `Platform : nxos`. `feature nv overlay` on an SR Linux box is rejected on the first line, and nothing in the artifact hinted it was wrong. Rather than write 7 Jinja families that would immediately start drifting (this group exists because duplicated engines drift), the API now **refuses explicitly**: `_detect_primary_vendor` names every vendor so "unsupported" is distinguishable from "unset", and `FABRIC_VENDORS_WITHOUT_TEMPLATES` triggers a `CONFIG NOT GENERATED` body that names the vendor, explains the old fallback, and points at the browser engine that does support it. Supported vendors unchanged (Arista→EOS, Juniper→JunOS); an unset vendor still uses the layer default; campus/WAN layers unaffected since only fabric layers take the override. 17 tests; reverting the guard trips 12. Writing the actual template families remains open as **AB7b** | [x] | `backend/config_gen.py`; `backend/tests/test_vendor_support_honesty.py`; backend 369→386 |
| AB7b | **NVIDIA Cumulus NVUE template family — the live mismatch, closed.** Of the seven missing families this was the only one where the API *claimed* support: NVIDIA resolved to `sonic` (FRR unified config + a SONiC `config_db` JSON blob) while the browser emits Cumulus NVUE (`nv set`). Both run on Spectrum hardware, so neither is absurd — but a design generated in the UI and the same design generated through the API described **two different operating systems**, and being nominally supported is what made it easy to miss. New `templates/cumulus/{spine,leaf,gpu_spine,gpu_tor}.j2` mirroring `nvidiaSpectrumConfig`: NVUE identity, eth0 in the mgmt VRF with a **static** OOB address (Z5b/N3-5), unnumbered eBGP one peer per spine/leaf, and `nv set qos roce enable on` + `mode lossless` plus the host-side `mlnx_qos` contract on GPU fabrics. `VENDOR_PLATFORM_OVERRIDE[NVIDIA] = cumulus`, and the override now also applies to the **gpu-spine/gpu-tor** layers — a GPU fabric is where NVIDIA matters most and it was pinned to the sonic/eos defaults regardless of vendor. The `sonic` family is retained for callers who explicitly want SONiC. 8 tests: NOS agreement on dc+gpu, structural completeness (identity, peers, no unrendered Jinja), the §6.5 lossless requirement, the mgmt plane, and an unaffected-vendors check. Reverting the route to `sonic` trips them. Two of my assumptions about the Jinja context were wrong and worth recording: `uplinks` is a **list of descriptors, not a count**, and `mgmt_mask` is a **dotted mask, not a prefix length**. Remaining families (Nokia SRL, Dell OS10, Extreme EXOS, Fortinet, HPE Aruba, Palo Alto) are still refused by AB7 rather than guessed | [x] | `backend/templates/cumulus/`, `config_gen.py`; `tests/test_cumulus_nos_parity.py`; backend 386→394 |
| AB8 | **Deployment runbook** — `backend/export/runbook.py` builds one behind `/api/export/runbook` that no UI calls, and it receives only `{hostname: config}`, so its device table emits `| host | — | — |`: role and platform are always em-dashes because it never sees the BOM. Written natively rather than mirrored (same reasoning as the drawio export). `lib/runbook.ts` produces: a device table with **real** roles/vendors/models/platforms plus a config fingerprint; a pre-flight section carrying the actual `validateBOM` and `validateConfigs` findings with a **STOP** banner when any is blocking; a deployment order derived from the tiers present **with a reason for each** (leaves in vPC/MLAG pairs, spines one at a time for ECMP reconvergence); backup and rollback commands drawn from the same `ROLLBACK_STRATEGIES` the Rollback Advisor uses — so runbook and advisor cannot prescribe different recovery — all stamped with one checkpoint tag, asserted by a test. Deterministic for a fixed clock. "↓ Download Runbook" in the Step 6 Config Automation row. 11 tests. `/runbook/pdf` remains the one genuine live-only export | [x] | `frontend/src/lib/runbook.ts`, `Step6Deploy.tsx`; 1372 frontend tests |

### AC. HLD tier bifurcation (user request, 2026-08-10)

| # | Item | Status | Notes |
|---|------|--------|-------|
| AC1 | **Tier bifurcation on the DC HLD** — the diagram had security *zones* (coarse trust bands) but no per-row tier names, so an engineer could not tell the Spine row from the Leaf row except by colour. Added four optional `Topo` fields, so every other builder is untouched: `tiers` (row labels on the right edge — WAN EDGE / FIREWALL / SPINE / LEAF / SERVER FARM), `regions` (a dashed translucent enclosure over spine..leaf labelled **FABRIC** with the protocol caption), `groups` (dashed callout around a node subset — the **BORDER LEAF** pair, derived with the same last-pair rule `configgen.borderLeaves()` uses, so the diagram and the generated handoff name the same devices), and `traffic` (NORTH–SOUTH vertical rail, EAST–WEST horizontal rail, each double-headed). "
"Two bugs found while building it: SVG `<marker>` content does not resolve `currentColor` (it inherits from `<defs>`, not the referencing element) so the arrowheads were invisible — now explicit fills; and the fabric caption rendered the raw store enum `vxlan_evpn`, which a new `overlayLabel()` helper now formats as `VXLAN/EVPN` in all three places it appeared. 6 tests | [x] | `HLDTopologyDiagram.tsx`; `HLDTopologyDiagram.test.tsx` 20→26; 1354 tests |
| AC2 | **Tier bifurcation applied to every remaining builder** — campus (CORE / DISTRIBUTION / ACCESS / END USERS + a `CAMPUS LAN` region captioned with the IGP and FHRP), GPU (SPINE / ToR / GPU COMPUTE / STORAGE + `LOSSLESS FABRIC` captioned RoCEv2 · PFC pri-3 · ECN/DCQCN, and an EAST–WEST RDMA rail), WAN (SERVICE PROVIDER / HUB / WAN EDGE / BRANCH + `WAN OVERLAY`), O-RAN (5GC / O-CU / FRONTHAUL SW / O-DU / O-RU + a `FRONTHAUL` region captioned eCPRI 7.2x · PTP G.8275.1). All eight use cases are now covered, since multisite/multicloud/aviatrix route through the DC builder. **The BORDER LEAF callout is gated to `dc`/`multisite`** — multicloud and aviatrix reuse that builder but have no on-prem border pair, so the callout would name devices their design does not contain. New tests: a per-use-case tier/region matrix, every use case draws at least one traffic axis, and a sweep asserting **no builder leaks a raw store enum** (`vxlan_evpn`) into any caption | [x] | `HLDTopologyDiagram.tsx`; `HLDTopologyDiagram.test.tsx` 26→32; 1361 tests, tsc + build green |

### AD. Non-DC config correctness — 5th-pass audit (sourced 2026-08-22)

> Audits 1–3 (groups X/Y/Z) reviewed DC / GPU / campus **configs**. Group AA
> reviewed the non-DC use cases' **BOM and cabling** but never the configs
> those designs generate. This pass dumps WAN, multisite, multicloud, Aviatrix
> and O-RAN artifacts and reviews them the way an architect would.
>
> Both structural themes from the 3rd-pass audit recur, in new places:
> **fix-parity** (the Z5 "identity is tier-scoped" fix never reached the
> O-RAN or SD-WAN generators) and **BOM↔config disagreement** (the fronthaul
> switch hardcodes a VLAN the radios attached to it never learn).
>
> **Findings:**
> - **CRIT (O-5)** `oranFronthaulConfig` sets the eCPRI VLAN to `idx + 100`
>   — the GLOBAL device index. In a 41-device design the two fronthaul
>   switches at one cell site came out as VLAN **134** and **135**, so a
>   radio homed to one switch and its DU reached via the other are on
>   different fronthaul VLANs. The defining link of the architecture is
>   broken by construction.
> - **CRIT (W-1)** `sdwanEdgeConfig` emits **vEdge / Viptela OS** CLI
>   (top-level `vpn 0`, `system-ip`, `omp`) but the header claims IOS-XE
>   SD-WAN, and two of the three SD-WAN SKUs — the ASR 1002-HX (the default
>   WAN edge) and the Catalyst 8300 (the new AA2 cloud on-ramp) — are cEdges
>   running IOS-XE, where that syntax does not exist.
> - **MAJOR (O-3)** all 24 O-RUs in the dump were byte-identical apart from
>   the hostname: no `ru-id`, no cell identity, and **no PCI**. PCI planning
>   is the defining O-RU parameter and PCI collision is the classic 5G RAN
>   outage.
> - **MAJOR (O-4)** the O-RU and O-DU carry `<CHANGE-ME-ecpri-vlan>` while
>   the switch they attach to hardcodes a concrete VLAN — the two ends of
>   the fronthaul disagree.
> - **MAJOR (O-1/O-2)** `gnb-cu-id`, `gnb-du-id` and the midhaul router-id /
>   IS-IS NET all derive from the global device index (DU ids started at 3
>   because two CUs preceded them); every DU shares one `<CHANGE-ME-du-f1c-ip>`
>   and points at one `<CHANGE-ME-cu-f1c-ip>` although the design has two CUs.
> - **MAJOR (W-2/W-3/W-4)** the SD-WAN edge configures NTP and syslog twice,
>   in two dialects, with different placeholders (AA1 added the `system`-block
>   services without removing the trailing ones); opens the top-level `policy`
>   container three times; and mixes vEdge `policy / zone-based-fw` with
>   IOS-XE `zone security` / `zone-pair` in one file.
> - **MINOR (W-8)** OMP advertises `ospf external` with no OSPF anywhere.
> - **MINOR (M-1)** the validator classifies multicloud/aviatrix as a
>   VXLAN/EVPN fabric, so a clean design reports a hard V-03 FAIL
>   ("requires BGP for EVPN/VXLAN"). Latent until AA2 gave those designs
>   configs to validate.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AD1 | **O-RAN fronthaul coherence + cell identity** (O-1..O-5) — (1) **the critical one**: the eCPRI VLAN was `idx + 100`, the switch's GLOBAL device index, so the two fronthaul switches at one site came out as VLAN **134 and 135** while the radios and DUs carried `<CHANGE-ME-ecpri-vlan>` — the fronthaul was broken by construction and neither end reconciled the other. New exported `ORAN_FRONTHAUL_VLAN`/`ORAN_PTP_VLAN`/`ORAN_MGMT_VLAN`/`ORAN_PTP_DOMAIN` fabric constants, used by the switch, the O-RU and the O-DU (and the 6 sites that hardcoded `domain 24`, so a PTP-domain split cannot happen the same way). (2) **Cell identity**: all 24 O-RUs were byte-identical apart from the hostname — now `ru-id`, a derived `cell-id`, `served-by <its DU>`, and a **PCI** (`oranPci`, consecutive so neighbours differ mod 3, which is what sets the SSB shift). (3) **Tier-scoped identity** (Z5 parity — the fix never reached these generators): `gnb-cu-id`, `gnb-du-id` and the midhaul router-id/IS-IS NET came from the global index, so DU ids started at 3 and the midhaul routers were numbered 37/38. (4) **Real addressing** via `ipAdd` for CU/DU F1-C/F1-U, RU fronthaul + mgmt, and the switch mgmt SVI — every DU used to share one `<CHANGE-ME-du-f1c-ip>` and point at one `<CHANGE-ME-cu-f1c-ip>` despite two CUs; DUs now home round-robin to a **real** CU address. (5) Writing the invariant surfaced a further truth: past **1008 radios** the PCI space must wrap. Reuse is correct, silent reuse is not — the reusing radio now says so and `validateBOM` raises it at design time. New permanent e2e invariant `assertOranFabricInvariants` (one fronthaul VLAN fleet-wide, unique in-range PCIs or explicit spaced reuse, every DU homed to an address a CU owns). 9 new tests | [x] | `configgen.ts` O-RAN generators + `bom.ts` `validateBOM` + `oran.test.ts` (34→43) + `e2e-journey.test.ts`; 1387 tests, tsc + build green |
| AD2 | **SD-WAN dialect correctness** (W-1..W-4, W-8) — `sdwanEdgeConfig` emitted **Viptela OS** CLI (top-level `vpn 0`/`vpn 512`, `system-ip`, a bare `omp` container, `zone-based-fw`, `qos-map`) under a header claiming *"Cisco IOS-XE (SD-WAN mode)"*. Two of the three SD-WAN SKUs are **cEdges running IOS-XE** — the ASR 1002-HX, which is the DEFAULT `wan` edge, and the Catalyst 8300, which is the AA2 cloud on-ramp — and on those boxes none of that syntax exists. Same class as X6 (Firepower emitting IOS-XE ZBF). Split into `sdwanCedgeConfig` (IOS-XE: `vrf definition` incl. `Mgmt-intf`, real `interface Gi0/0/N` with dotted masks, `interface TunnelN` + `tunnel mode sdwan`, the `sdwan` submode carrying the tunnel-interfaces and OMP, IOS-XE ZBF `policy-map type inspect`/`zone security`/`zone-member`, MQC QoS, `ntp server vrf`/`logging host vrf`/`snmp-server`) and `sdwanVedgeConfig` (Viptela OS, `ge0/N`+`mgmt0` interface names), dispatched by new exported `isViptelaOs(dev)` — IOS-XE is the default since Cisco EOS'd the vEdge line. Also closed on both: **W-2** NTP and syslog were configured TWICE, in two dialects with different placeholders (AA1 added the `system`-block services without removing the trailing top-level ones); **W-3** the top-level `policy` container was opened three times; **W-4** vEdge `policy / zone-based-fw` and IOS-XE `zone security`/`zone-pair` coexisted in one file; **W-8** OMP advertised `ospf external` with no OSPF anywhere. The pre-existing tests asserted Viptela syntax against a Catalyst 8300 fixture — i.e. they encoded the bug — and were rewritten as two dialect suites plus a shared-behaviour suite; absence assertions run against a comment-stripped body per Z6. 13 net new tests | [x] | `configgen.ts` `sdwanEdgeConfig`/`sdwanCedgeConfig`/`sdwanVedgeConfig`/`isViptelaOs`; `sdwan.test.ts` 30→37; 1394 tests, tsc + build green |
| AD4 | **AB7's refusal fired on vendors that do not make the refused hardware** — verifying group AD's close-out found a regression AB7 introduced. The guard refuses a fabric layer when the detected vendor has no template family, but three of the six listed vendors — **Fortinet, HPE Aruba, Palo Alto** — make firewalls and campus gear, not spines and leaves. Selecting "Palo Alto" for a DC design gives you Palo Alto *firewalls* and Cisco Nexus *switches*; the API then answered `CONFIG NOT GENERATED` for the **Cisco** fabric. AB7's own test suite parametrised over the whole set and asserted refusal for all six, so it encoded the bug — the same "the test asserts the defect" pattern as X1, Z4, Z5 and AD2. Split into `FABRIC_VENDORS_WITHOUT_TEMPLATES` (Nokia, Dell EMC, Extreme — real fabric vendors the API genuinely cannot serve) — and, fixing that, the mirror defect: the guard also **never fired on the layers those vendors DO supply**, so a Palo Alto firewall came back as Cisco IOS-XE zone-based firewall and HPE Aruba campus switches as Catalyst IOS-XE — the exact defect AB7 existed to stop, one layer over. Replaced the vendor-keyed set with `VENDOR_UNSUPPORTED_LAYERS` (vendor → the layers it actually builds, mirroring the frontend `VENDOR_PRODUCT_MAP`) + `vendor_supports_layer(vendor, layer)`: Nokia/Dell EMC → fabric; Extreme/HPE Aruba → fabric + campus; Fortinet → campus + fw; Palo Alto → fw. A Palo Alto DC design now refuses only the PAN-OS box and generates its Cisco fabric; a Nokia campus design refuses nothing. 10 new tests incl. both directions and a guard that no vendor declares an empty layer set | [x] | `backend/config_gen.py` `VENDOR_UNSUPPORTED_LAYERS`/`vendor_supports_layer`; `test_vendor_support_honesty.py` 17→27; backend 397→407 |
| AD3 | **Validator use-case classification for cloud designs** (M-1) — a clean multicloud/Aviatrix design reported a hard **V-03 FAIL** ("requires BGP for EVPN/VXLAN") plus a V-08 warn. Those designs are cloud gateways and transit VPCs — Terraform-provisioned appliances with no CLI (AA1) — plus the AA2 SD-WAN on-ramp, whose overlay is OMP; there is no VXLAN fabric, no EVPN and no IS-IS underlay to find. Latent until AA2 gave them any configs to validate. Root cause is the same duplication this codebase keeps paying for: the fabric use-case list was written out **five times** and four copies wrongly included the cloud cases — the fifth (V-14's) had already been corrected to the right three, which is exactly what a duplicated constant does. Hoisted to one `EVPN_FABRIC_USE_CASES` (dc/gpu/multisite) used by V-01/V-03/V-08/V-13/V-14, plus `CLOUD_OVERLAY_USE_CASES`; V-03 and V-08 now return `info` **explaining** the control plane (provider-managed transit, OMP on-ramp) rather than demanding a fabric. A real fabric with no BGP still FAILs. 7 new tests; reverting the classification trips 6 | [x] | `config-validator.ts` `EVPN_FABRIC_USE_CASES`/`CLOUD_OVERLAY_USE_CASES`; `config-validator.test.ts` 50→57; 1401 tests, tsc + build green |

---

### AE. Unreachable API surface (sourced 2026-08-22)

> Found while closing group AD. `src/api/client.ts` exports 21 typed API
> functions; **14 have no caller anywhere in `src/`** outside their own
> definition. Two of those groups back capabilities §22 J2 records as
> delivered, so the tracker — the single source of truth this project runs
> on — was claiming behaviour the code does not have. That is the same
> "confidently wrong artifact" class the config audits keep finding, one
> layer up.
>
> **Verified clean in the same sweep** (recorded so it is not re-checked):
> every `lib/` engine is reachable from the UI (no orphans since L1), the
> frontend config engine emits **no `genericConfig` stub** for any of 8 use
> cases × 11 vendor preferences, and every device's config is in its own
> vendor's dialect — the frontend has no mirror of the AD4 defect.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AE1 | **Truth-up the API surface** — corrected the §22 J2 row, which recorded "backend-persisted designs (`/api/designs`)" and "full preferences sync" as delivered when neither shipped: those client functions were written and never called, `MyDesigns` is `localStorage` only and `useApplyPrefsOnLogin` reads the local Zustand store. Removed `generateConfigs` outright rather than leaving it for someone to wire — the browser engine covers all 10 catalogue vendors while the API has 4 template families and refuses the rest by design (AB7/AD4), so a client function pointing at the weaker engine is a trap. New `api-surface.test.ts` pins the surface: **every export must be reachable, or listed in `PENDING` with the tracker item that will wire it** — an unwired export is allowed to be scaffolding but not allowed to be silent — plus a check that nothing lingers in `PENDING` once wired, and that `generateConfigs` does not come back. Uses Vite's `import.meta.glob` rather than node `fs` so it type-checks under the app tsconfig. 4 tests | [x] | `api/client.ts`, `test/api-surface.test.ts`, `CLAUDE.md` J2; 1405 tests, tsc + build green |
| AE2 | **Wire server-side design persistence + prefs/activity sync** — the half of J2 that never shipped. New `lib/design-store.ts` is the single place that decides where a design lives: `isRemote()` (live backend **and** a token) picks the server, everything else stays `localStorage`, so demo mode (§3) is untouched. Two failure properties drove the design and are what the tests actually assert: (1) **a save that reports success must have landed somewhere** — if the server refuses, the design is written locally and the UI says `Saved locally only`, rather than reporting success on a design stored nowhere; (2) **an outage must not look like an empty account** — a failed listing returns the local designs plus an explanation, and a refused delete leaves the row in place. Signing in also merges rather than replaces, so designs saved while signed out do not disappear. `MyDesigns` is async throughout and tells the user which of the two states it is in. `useAuthStore.setPrefs`/`logActivity` mirror to `/api/user/preferences` and `/api/user/activity` fire-and-forget (local written first and unconditionally); `useApplyPrefsOnLogin` fetches the server copy and merges it **onto** the local one, so a preference set while offline is not erased by a sparse server copy. `client.createDesign` retyped from `DesignState` (a 4-field summary) to `AppState`, which is what is actually stored. The AE1 surface test caught the newly-wired exports on its first real use and its `PENDING` list is now 6, each with the reason there is no caller. 8 new tests | [x] | `lib/design-store.ts`, `MyDesigns.tsx`, `useAuthStore.ts`, `useApplyPrefsOnLogin.ts`, `api/client.ts`; `design-store.test.ts` (8); 1413 tests, tsc + build green |
| AE3 | **The API's generation limits are discoverable — and the guard that enforces them now actually fires** — user decision (2026-09-07): *surface the limitation*, not six more Jinja families duplicating dialect knowledge `configgen.ts` already owns (duplicated engines have drifted every time: AB1, AB4, AB7b, AD3, AD4). New `config_support_matrix()` + `GET /api/config-support` state supported vendors (Cisco/Arista/Juniper/NVIDIA), the six with no template family and the layers they supply, the template families on disk, and where the full-coverage engine is — so a consumer can check **before** building a design instead of POSTing one to find out. `ConfigResponse` gains `unsupported` + `unsupported_note` so a caller branches on a field rather than pattern-matching config text. **Writing the matrix found that the thing it documents was unreachable.** `_detect_primary_vendor` reads `state["vendors"]`, and `DesignState` — the HTTP request model — **had no vendor field at all**, so through `/api/generate-configs` the detection always returned `""` and every design took the Cisco layer default: a Nokia design got NX-OS CLI, exactly the behaviour AB7 and AD4 spent two PRs stopping. The guard only ever fired for direct `generate_all_configs()` calls, which is what their tests did. Added `vendors` to `DesignState`; `_detect_primary_vendor` also accepts the frontend's `vendorPrefs` spelling and, failing all three, **infers the vendor from the selected SKU ids** (`nokia-srl-7220d3`, `dell-z9332f`) — a design is its hardware, so the guard holds for a caller that declares nothing. An omitted vendor still legitimately takes the layer default. 20 tests; reverting the fix trips 6 | [x] | `backend/config_gen.py` `config_support_matrix`/`ALL_CATALOGUE_VENDORS`/`_vendor_from_token`/`_detect_primary_vendor`, `main.py` `DesignState.vendors`/`ConfigResponse`/`GET /api/config-support`; `test_config_support_matrix.py` (20); backend 436→456 |

---

### AF. Procurement-artifact audit (sourced 2026-08-27)

> Groups X/Y/Z/AA/AD audited generated **configs**; AA audited BOM
> **quantities**. Nobody had reviewed the artifacts a user hands to
> procurement and to a cabling contractor — the cable schedule, the optics
> list and the DCIM export — the way those people would read them.
>
> **Finding: neither the cable catalogue nor the optic catalogue records a
> fibre medium**, and the two are chosen independently. `selectCable` picks
> by distance and priority; `buildOptics` then picks the **cheapest** optic
> whose reach covers the run. For a 100 m 100G spine-leaf link that is an
> **MPO** trunk (priced as OM4 multimode) paired with **QSFP-100G-PSM4**, a
> **single-mode** optic. PSM4 will not light OM4 fibre. On a 32-device DC
> design that is 208 transceivers that do not work, and — since the correct
> `QSFP-100G-SR4` is $180 against PSM4's $95 — the BOM also **understates
> the quote by $17,680**. The same gap makes `netboxCableType('MPO')` fall
> through to its `return 'smf'` default, so every MPO run in the NetBox
> DCIM export is recorded as single-mode.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AF3 | **The IPAM export described a different network than the configs** — `genIPBlocks`/`genIPRows` were authored independently of the generators, so the artifact whose entire purpose is to be the source of truth contradicted the running config on every documented block, and **collided** with a reserved range: it declares `P2P FABRIC LINKS 10.100.0.0/23`, and `10.100.0.0` is configgen's `OVERFLOW_SUPERNET` — the supernet Z7 reserved for role loopbacks past device 254. It also emitted a *second, contradictory* P2P block (`DC UNDERLAY … 10.1.0.0/20`) in the same export, while the real fabric P2P is `10.99.0.0/16`. Loopbacks were declared as `10.255.0.0/24` where the generators use `.1.x`/`.2.x`/`.3.x`; management OOB as `10.0.0.0/24` where the campus SVI is `10.255.99.x`; the firewall uplink as `10.0.0.1/30` where the handoff is `10.98.1.x/31`. Nothing declared 10.253 (MLAG), 10.254 (VTEP/vPC VIP), 10.240–10.243 (O-RAN), 10.250 (midhaul) or 10.10.101/10.101 (SD-WAN) at all — so NetBox would later hand those ranges out to something else. Fixed by exporting one `ADDRESS_PLAN` from `configgen.ts`, derived from the constants the generators actually use, and building the infrastructure blocks and per-device rows from it. Fixed by exporting one `ADDRESS_PLAN` from `configgen.ts`, derived from the constants the generators use, and building the blocks and per-device rows from it (`roleIp`/`RoleSlot`/`fwHandoffIp` exported for the rows). **Writing the plan down as one artifact then found three live bugs in the generators themselves:** (1) `OVERFLOW_SUPERNET` at `10.100.0.0` spans six 16384-slots into `10.101.x`, which is where SD-WAN service VPNs live — a >254-leaf multisite design would have put loopbacks on top of site LANs; moved to `10.128.0.0/14`. (2) the SD-WAN LAN stride was a whole **/16 per site**, so an 8-site design reached `10.108.x` straight through that supernet; now a /24 per site inside `10.101.0.0/16`. (3) **the campus mgmt SVI gave two devices the same address** — distribution and access both allocate from one /24, each indexed from 0 within its own tier, so `DIST-A01` and `ACC-A01` were both `10.255.99.1` in *every campus design ever generated*; access now starts after the distribution block. Three invariants keep it true: no declared block overlaps the reserved supernet, every address in a generated config falls inside a declared prefix (**2,949 were outside** before the fix), and every per-device row's IP literally appears in that device's own config. 5 tests in `ipam-truth.test.ts` + 1 rewritten (it asserted the two fictional blocks) | [x] | `lib/configgen.ts` `ADDRESS_PLAN`/`OVERFLOW_SUPERNET`/`iosxeCampusConfig`/`sdwanEdgeConfig`, `lib/ipam.ts`; `test/ipam-truth.test.ts` (5); 1429 tests, tsc + build green |
| AF2 | **Rack layout packed by units and ignored the power it was tracking** — `computeDenseLayout` closed a rack only when it ran out of U, so a 1024-endpoint DC put 32 devices and **17.3 kW** in one 42U cabinet (standard cabinet: 5–10 kW), and it did so while the cable schedule priced every spine-leaf run at the 100 m the user had specified — layout and schedule describing different physical plants. Every use case over-filled: dc/4096 20.2 kW, campus 18.0 kW, O-RAN 16.4 kW, and GPU **66.0 kW** (G1's `computeToRLayout` derived 10 servers/rack from `40U / 4U`, i.e. ten 6.5 kW H100 nodes — a density nothing delivers). Added `RACK_POWER_BUDGET_W` (10 kW) and `GPU_RACK_POWER_BUDGET_W` (40 kW); a rack now closes on **either** budget, and GPU servers-per-rack is `min(byUnits, byPower)`. A single device over budget is placed alone rather than looping. Root cause underneath it: **three power lookups that disagreed** — `devicePowerW` (product→role fallback, used by TCO), an inline `PRODUCTS.find(...)?.powerW ?? 500` in `validateBOM`, and a private `ROLE_POWER[subLayer] ?? 400` in `RackElevation` that ignored the catalogue entirely, so the artifact deciding cabinet count ran on the least accurate of the three. `devicePowerW` is now exported and used by all three. `validateBOM` states the facilities requirement in cabinets, and warns on GPU designs naming the high-density figure. Post-fix worst-case: 10.0 kW standard, 33.6 kW GPU. 3 rewritten tests (they asserted the impossible density) + 2 new; reverting either budget trips 3 | [x] | `RackElevation.tsx` `RACK_POWER_BUDGET_W`/`GPU_RACK_POWER_BUDGET_W`/`computeDenseLayout`/`computeToRLayout`, `bom.ts` `devicePowerW`/`validateBOM`; `rack.test.ts` 18→20; 1424 tests, tsc + build green |
| AF1 | **Fibre medium as a first-class property of a link** — new exported `FibreMedium` (`copper`/`aoc`/`mmf`/`smf`) + `MEDIUM_LABEL` on `CableSpec`, `OpticSpec`, `CableLink` and `OpticsEntry`. `buildOptics` now filters on `o.medium === link.medium` before the price sort, so the glass decides the optic and not the price alone. Catalogue gained the specs that pairing needs: an **OS2 MPO trunk** (500 m) so PSM4/DR4 have a home, and LC-LC split into OM4 (300 m) / OS2 (10 km); `selectCable` breaks ties on shortest-reach-that-covers, i.e. OM4 before OS2. Results now coherent at every distance: 3 m → DAC copper, no optics; 50–100 m → OM4 MPO + **SR4** (was PSM4, which cannot light it); 200–400 m → OS2 MPO + PSM4 at **$95**, where the run previously fell through to LC-LC + LR4 at $420 — so the fix makes long runs *cheaper* as well as correct. `netboxCableType(type, medium)` prefers the declared medium: "MPO" is a connector, not a glass, so it matched no branch and every MPO run hit the `return 'smf'` default. 9 + 3 new tests; reverting the medium filter trips 3 | [x] | `bom.ts` `FibreMedium`/`CABLE_SPECS`/`OPTIC_CATALOG`/`buildOptics`, `netbox-dcim.ts`, `types/index.ts`; `bom.test.ts` 102→108, `netbox-dcim.test.ts` 14→17; 1422 tests, tsc + build green |

---

### AG. Lab-export fidelity (sourced 2026-08-27)

> N1 exports a containerlab topology so a user can "spin up a faithful
> replica of their design with one command" — a stated differentiator. It was
> audited the way a user would experience it: build a real DC design, export,
> and read what you would actually be given.
>
> **A 20-device design exported 20 nodes, ZERO links and ZERO startup
> configs** — twenty isolated, unconfigured switches. Three independent
> causes, and 19 passing tests over the top of them because the test helper
> fabricated a `CableLink` shape `buildCabling` never produces.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AG1 | **The containerlab export produced isolated, unconfigured devices** — three independent causes. (1) **Zero links**: `generateLinks` read `cable.fromDevice` as a hostname, but `buildCabling` puts a human summary there (`"16x leaf"`), so the node lookup missed on every cable and `continue` fired every time. (2) **Zero startup configs**: nodes were matched with `configs[node.hostname]` while `generateAllConfigs` keys its output by **BOM id**, so no node ever found its config — `ClabNode` now carries `deviceId`. (3) **The UI downloaded only the YAML**, so even once fixed the topology pointed at `configs/*.cfg` files nothing wrote; new `containerlabBundle()` emits one runnable shell script that writes the tree (heredocs, no zip dependency — §21 rule 9) and runs `clab deploy`. Links now come from `expandCablePlan` rather than a third expansion, so the lab and the cable schedule describe the same wiring. New tests drive a **real** BOM: links > 0, link count == cables billed, every node configured, every referenced file written, no self-links, no interface used twice | [x] | `lib/containerlab.ts`, `Step4NetworkDesign.tsx`; `containerlab.test.ts` 19→26 |
| AG10 | **Diagnostics now say which of your fleet they can actually serve** — user decision (2026-09-07): *surface the limitation*. The playbooks carry command variants for four NOSes (NX-OS, IOS-XE, EOS, JunOS); Nokia SR Linux, Extreme EXOS, NVIDIA Cumulus, Dell OS10, FortiOS, Aruba AOS-CX, PAN-OS and IOS-XR fell through to the Cisco base, so a Nokia operator investigating a down session was handed `show ip bgp summary`, which SR Linux does not have. New `lib/troubleshoot-coverage.ts` + `backend/platform_coverage.py` (one map each side, parity-tested) resolve the design's real NOSes through `ztpPlatform` — the AG5/AG6 single vendor map. The Troubleshoot tab states the gap **before** the operator copies a command ("Diagnostics cover 0 of 14 devices … 14 devices run Nokia SR Linux — the commands below are Cisco-family and will not run there", naming the devices), the platform selector is built from the shared list and **defaults to a NOS the fleet actually runs** instead of a hardcoded `nxos`, and `POST /api/troubleshoot` carries a `platform_coverage` block so an API consumer never has to infer it. **Two live defects surfaced while doing it.** (1) Both `_best_platform` helpers picked a NOS from a *use case* (`uc == 'gpu' → sonic`) — a use case is not a NOS, and the browser emits Cumulus NVUE for NVIDIA hardware (AB7b). (2) Worse: `monitor_engine` carries 87 nxos / 81 eos / 58 iosxe / 36 sonic command sets but exactly **one** junos set, and both engines labelled the fallback result with the platform that had been *asked for* — so a Juniper design presented NX-OS commands under a `junos` key, with no way for the reader to tell. New `resolve_commands()` returns `(actual_platform, commands)` and the dict is keyed by what the commands **are**. The engines keep their own wider `ENGINE_PLATFORMS` (incl. SONiC) rather than being flattened onto the playbook set, which would have silently dropped 36 real command sets. 7 frontend + 22 backend tests; reverting the vendor map trips 2 | [x] | `lib/troubleshoot-coverage.ts`, `Step6Deploy.tsx`, `backend/platform_coverage.py`, `troubleshoot.py`, `troubleshoot_engine.py`, `monitor_engine.py`, `main.py`; `troubleshoot-coverage.test.ts` (7), `test_troubleshoot_coverage_parity.py` (22); 1496 frontend / 436 backend |
| AG9 | **Backend parity for AG8, and the parity test that would have caught it** — `backend/change_update.py` (the S5 mirror) had the **identical** `default: "ios"` defect, so `POST /api/change/preview` returned Cisco IOS for Extreme and NVIDIA too. §22 AB2 recorded this pair as "verified in parity" — but that check compared **operation keys only**, and both sides were wrong in the same way, so it passed. Ported `cli_family` + the five EXOS/NVUE renderers verbatim. New `test_change_update_parity.py` enforces the stronger property: both engines must resolve **every vendor to the same family**, offer the **same families per operation**, render a reversible change for every supported family, and never emit Cisco syntax under `exos`/`nvue` — plus a guard that the TSX parser actually found the switch, so a broken regex fails loudly instead of passing vacuously (the AB1 trap). Reverting the backend map trips 2 | [x] | `backend/change_update.py`, `tests/test_change_update_parity.py` (7); backend 407→414 |
| AG8 | **The Day-N change tool spoke Cisco to boxes that do not** — a fourth vendor map (after ZTP's, rollback's and telemetry's), and the one with the largest blast radius: these commands are pushed to **live production devices**. `cliFamily` had five families and `default: 'ios'`, so **Extreme EXOS** and **NVIDIA Cumulus** were marked SUPPORTED and handed Cisco IOS for a VLAN add, an interface shutdown, a static route — and for the **rollback** of each. Neither accepts `vlan 120` / `no shutdown` / `switchport access vlan`. Added `exos` and `nvue` families with real renderers for the five ops whose syntax is unambiguous (bgp-neighbor, vlan, static-route, mgmt-server, interface-config), each with a genuine inverse; the two policy/firewall ops are deliberately not templated, so those devices are marked unsupported, skipped from the push script, and flagged by the existing pre-flight — honest, and what `policies.ts` already does right. Dell OS10 and Aruba AOS-CX stay on `ios` (they genuinely are IOS-style for these ops) but are now listed **explicitly**, so adding a vendor is a decision rather than a silent default. 5 tests incl. a sweep asserting no Cisco-only token ever appears in EXOS/NVUE output and that every generated change has a rollback | [x] | `lib/config-update.ts` `CliFamily`/`cliFamily`/5 renderers; `config-update.test.ts` 29→34; 1456 tests, tsc + build green |
| AG7 | **Policy overlays now state their own coverage** — user decision (2026-09-07): *surface the limitation* rather than write 21 policies × 6 vendors of renderers duplicating dialect knowledge `configgen.ts` already owns. `policies.ts` does the right thing where it cannot help — `render()` returns `null` rather than emitting another vendor's CLI (the AB7 principle) — but the skip was **silent**: measured per-device application rates are Cisco 100%, Arista 65%, NVIDIA 47%, Nokia/Dell 45%, Extreme 44%, **Juniper 38%**, so an operator ticking "Control-Plane Policing" on a Nokia fabric got it on the Cisco firewalls and on none of the leaves with nothing said. New exported `policyCoverage(policy, devices, useCase)` → `{eligible, covered, missingVendors}`, computed against the **actual BOM**, not a sample device. The Config Policy Library shows a per-policy chip — emerald at full coverage, amber partial, red when a ticked policy reaches **nothing** — plus "no template for Juniper, Nokia" naming the vendors, and a toolbar summary of every gap in the current selection. Deliberately not hidden behind an expander: the moment to learn a policy will not apply is while ticking it. 5 tests, incl. one that drives a real Juniper DC BOM and asserts the gap set is non-empty — so if renderers are ever added the test tells us the disclosure is now over-reporting | [x] | `lib/policies.ts` `policyCoverage`/`PolicyCoverage`, `ConfigPolicyModal.tsx`; `policies.test.ts` 11→16; 1489 tests, tsc + build green |
| AG6 | **A third vendor→NOS map, defaulting to Arista** — the sweep that found AG5 found `telemetry-gen.deviceOS`, an independent copy after ZTP's and rollback's. It knew five platforms and defaulted the rest to **`eos`**, so a Nokia SR Linux, Extreme or Aruba switch was written into the generated gNMI collector config as an Arista EOS target on port 6030 with EOS subscription paths; Dell EMC and NVIDIA both came out as `sonic` (they run OS10 and Cumulus). Delegated to `ztpPlatform` like AG5, and `GNMI_PORT` extended with the real ports (iosxr 57400, srl 57400, cumulus 9339, dellos10/arubaoscx 50051). New `speaksGnmi()`: FortiOS, PAN-OS and EXOS have no gNMI server, so those devices are **excluded** from the collector rather than mislabelled — a target the collector cannot reach is worse than an absent one because it looks monitored. `runbook.ts` now passes `d.model` so Cisco resolves by hardware (ASR 9904 → IOS-XR) rather than by role. Three test fixtures gave a `wan-edge` device a *Nexus* model, which model-aware resolution correctly calls NX-OS — the fixtures were the unrealistic part and were corrected. 3 tests | [x] | `lib/telemetry-gen.ts` `deviceOS`/`GNMI_PORT`/`speaksGnmi`, `lib/runbook.ts`; `telemetry-gen.test.ts` 26→29; 1451 tests, tsc + build green |
| AG5 | **The recovery runbook prescribed one vendor's CLI to another** — AD4's defect in the worst possible place. `vendorToPlatform` was a second, independent vendor map that knew five platforms and defaulted everything else to `iosxe`, so a **Palo Alto** firewall, a **Nokia SR Linux** switch, a **FortiSwitch**, an **Aruba CX** and an **Extreme EXOS** box were all told to recover with `configure replace flash:pre-deploy-{ts}.cfg force`, which none of them accept; **Dell EMC** got SONiC `config load` for hardware running OS10. A wrong config fails at push time — a wrong *rollback* fails when the network is already broken and someone is trying to restore it. Fixed by delegating to `ztpPlatform`, which already resolves all twelve NOSes and is model-aware (Nexus vs Catalyst vs ASR9k) — two mappings that must agree is the drift this codebase keeps paying for. Added real strategies for iosxr/cumulus/srl/dellos10/fortios/arubaoscx/exos/panos, each with the platform's genuine checkpoint and restore, and a `note` where the restore has a caveat an operator must know (EXOS needs a reboot; FortiOS reboots after restore). Also gave **Junos** a real `pre` — with none, the runbook printed "take an offline config backup" for the platform with the strongest native rollback. The "all five platforms" test now enumerates the record instead of a hard-coded list that can fall behind it. 5 tests | [x] | `lib/rollback.ts` `Platform`/`ROLLBACK_STRATEGIES`/`vendorToPlatform`; `rollback.test.ts` 23→28; 1448 tests, tsc + build green |
| AG4 | **The change review could report "nothing changed" after a full re-cable** — the direct follow-on from AG3, and the same gap one layer up. `diffDesigns` covered intent, requirements, `bom.devices` and configs, but never `bom.cabling`/`bom.optics` nor the new `inputs` section. Comparing a 3 m baseline against a 400 m candidate — **$4,690 of cable against $71,622**, plus a new deploy-gate policy — returned `hasChanges: false` and zero changes of every kind. Device capex was identical, so nothing the diff *did* look at had moved. Re-cabling a site is the most physically disruptive thing a redeploy can do, and W1's whole purpose is to show what a redeploy will change. Added `inputChanges` (field-level over `inputs`) and `cableDelta` (per tier-pair added/removed/changed with qty, type, medium, length and cost), plus `plantBefore/After/Delta` in the summary since device capex excludes the plant entirely. Wired into `hasChanges`, the markdown report and the Step 4 card. 5 tests | [x] | `lib/design-diff.ts`, `Step4NetworkDesign.tsx`; `design-diff.test.ts` 10→15; 1445 tests, tsc + build green |
| AG3 | **A saved design did not come back as the same design** — sweeping for other artifacts tested only against fabricated fixtures (the flaw that let AG1 survive 19 tests) found `design-export` dropping **16 of 53 store fields**. Eleven are derived artifacts or UI state and correctly excluded, but five are design INPUTS: `linkDistances`, `customPolicyRules`, `policyBlocks`, `ztpConfig`, `netboxDevices`. `linkDistances` is the damaging one — it is the run lengths the user typed, and it drives cable selection, fibre medium, optic choice and cost. A design exported with 400 m spine-leaf runs reimported as **3 m DAC copper**: `$63,180` of cabling and `$18,720` of optics became `$5,680` and `$0`, silently, with the import reporting success. New optional `inputs` section carries them; each field is applied only when present, so files written before it still import without clobbering. Tests drive the **real Zustand store** rather than a fixture, and assert the property that matters: reload a design and procurement gets the identical quote | [x] | `lib/design-export.ts`; `design-export.test.ts` 18→22; 1440 tests, tsc + build green |
| AG2 | **`expandCablePlan` emitted a full mesh and ignored `quantity`** — found while fixing AG1 and the more serious of the two, because this function also feeds the **NetBox DCIM export** (F2/F3), the customer's source of truth. A 20-device DC billing **74** cable runs exported **280**: firewall→leaf meshed every firewall to every leaf (28) instead of the two border leaves Z3 wires (4), and the same-layer peer-link meshed all 14 leaves against each other (196) instead of 7 pairs × 2 members (14). Spine-leaf matched only by coincidence — `4 spines × 14 leaves` happened to equal `14 leaves × 4 uplinks`, and would over-count as soon as `uplinks < spineCount` (the Y2 staggered case). Now the count is exactly `link.quantity`, and pair ORDER matches how the fabric is really wired: spine-leaf staggered as `closFabricLinks` assigns uplinks, same-layer runs between consecutive HA pair members, everything else in cross-product order. The I5 e2e invariant compared the CSV against the expanded plan — self-consistent, so it never caught this; the new tests compare against the **BOM** | [x] | `lib/netbox-dcim.ts` `candidatePairs`/`expandCablePlan`; 1436 tests, tsc + build green |

---

### AI. Monitoring coverage (sourced 2026-09-07)

> Found while sweeping for more AG5–AG10-class silent gaps. The Monitoring tab
> hands the operator a gnmic collector config and an SNMP exporter config, and
> both are built from **one** target list that filters out anything without a
> gNMI server *and* every firewall. So the SNMP exporter — the universal
> fallback, which exists precisely for boxes that cannot stream — excludes
> exactly the devices it should cover.
>
> Measured on generated designs: **every** design loses both firewalls from
> both configs (a Cisco DC monitors 12 of 14). An Extreme Networks DC design
> monitors **0 of 14**. A Fortinet campus design monitors **0 of 18**. Nothing
> in the UI says so, so the fleet looks monitored.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AI1 | **The SNMP exporter inherited the gNMI filter, so it omitted exactly the devices it exists to cover** — `genSNMPExporterConfig` and `genSNMPPrometheusJob` both called `buildTelemetryTargets`, which drops anything without a gNMI server *and* every firewall. Measured before the fix: **every** design lost both firewalls from **both** configs (a Cisco DC monitored 12 of 14); an **Extreme Networks DC design monitored 0 of 14**, and a **Fortinet campus design 0 of 18** — with nothing in the UI saying so, so the fleet looked monitored. Split into `buildTelemetryTargets` (gNMI: excludes firewalls, whose NOSes expose management APIs rather than an OpenConfig server, and anything `speaksGnmi` rejects) and new `buildSnmpTargets` (every network element — SNMP is universal; only compute/host tiers are out of scope, and they are named). New `telemetryCoverage(devices)` → `{gnmi, snmpOnly, excluded, unmonitored}` drives a coverage line in the Monitoring tab's Observability Downloads card: how many stream, how many are SNMP-polled only and which NOSes those are, and a red chip if anything lands in **no** collector. 5 tests including a 5-vendor × 3-use-case sweep asserting `unmonitored` is empty everywhere; reverting the SNMP target list trips 1 | [x] | `lib/telemetry-gen.ts` `buildSnmpTargets`/`telemetryCoverage`/`SNMP_PORT`/`HOST_SUBLAYERS`, `Step6Deploy.tsx`; `telemetry-gen.test.ts` 29→34; 1501 tests, tsc + build green |

### AJ. Management-plane SSH hardening (sourced 2026-09-07)

> Found by measuring the compliance scanner per vendor rather than trusting its
> score. Arista/NVIDIA/Dell/Extreme DC designs failed PCI-2.3 and FDRP-AC-17
> ("SSH v2 only — no Telnet") where Cisco/Juniper/Nokia passed — the M4/AG5
> "one vendor set over" signature. Reading the generated configs showed the
> **score was the least of it**.
>
> Per-device, on a DC design: **Cisco 4 of 14** devices have any SSH hardening;
> **Arista, NVIDIA and Dell EMC 0 of 14**. The NX-OS *spine* emits
> `ssh version 2` and the *leaf* emits nothing; Arista's spine has
> `management ssh` and its leaf nothing; Cumulus and OS10 have none at either
> role. Campus is fine (16–18 of 18), so this is specifically the fabric.
>
> And the scanner hid it: the control uses `hasInConfigs` (**any one** device),
> so a Cisco DC with 4 of 14 hardened reported **PASS** on "SSH v2 only".

| # | Item | Status | Notes |
|---|------|--------|-------|
| AJ2 | **The compliance report contradicted the design it was handed** — the same measurement session that produced AJ1. Eight controls read Step-2 **form fields** and ignored `devices` and `configs` entirely, so on a generated DC design: PCI-1.1 / SOC2-CC6.6 / FDRP-SC-7 reported *"No firewall model selected"* on a BOM containing **two firewalls** — cabled, configured, with a border-leaf handoff (Z3); PCI-1.3 / HIPAA-164.312e / ISO-A.13.1 reported *"no segmentation"* on a **VXLAN/EVPN fabric carrying a TENANT-A VRF**; and HIPAA-164.312d hard-**FAILED** "network access authentication" on a spine-leaf fabric, which has no user ports to 802.1X — the applicable control there is device AAA, which every generated config has. That is the BOM↔config disagreement theme one layer up: a report that contradicts its own inputs. New `firewallControl` / `segmentationControl` read the design first and treat the form as corroboration, so the three states are now distinguishable: **pass** (present in the BOM/configs, naming the models or the construct found), **warn** (*requested* but absent — the discrepancy, previously invisible), **fail** (absent from both). `segmentationControl` is vendor-aware across all 7 fabric dialects (`vrf context`/`vrf instance`/`routing-instances`/`network-instance`/`nv set vrf`/`ip vrf`/`virtual-router`/NVE/Vxlan) and separately accepts **VLAN isolation** — PCI 1.3 names it explicitly — but requires ≥2 non-default VLAN ids, since every switch config mentions the word, and it *says* "L2 isolation only" so a reader scoping a CDE can tell it from VRF-grade separation. Scores: DC **60→83** with zero failures, campus **73→83**; GPU and WAN still fail PCI-1.1/FDRP-SC-7 because those BOMs genuinely have no firewall — an honest finding. Two pre-existing tests asserted the old behaviour (the fixture declared a perimeter firewall and a VXLAN overlay in its form while containing neither, and "detects missing firewall" meant "form field unset"); the fixture was the unrealistic part and now contains what it claims. 8 tests; reverting trips 4 | [x] | `lib/compliance-scan.ts` `firewallControl`/`segmentationControl`/`dataVlanIds`/`hasAccessPorts`/`RE_SEGMENTATION`/`RE_DOT1X`/`RE_ENCRYPTION`; `compliance-scan.test.ts` 33→41; 1517 tests, tsc + build green |
| AJ1 | **The fabric had no SSH hardening, and the scanner said it did** — two coupled defects, so fixed together. (a) **Real config gap**: the NX-OS *spine* emitted `ssh version 2` and the *leaf* emitted **nothing**; Arista's spine had `management ssh` and its leaf nothing; NVIDIA Cumulus and Dell OS10 had none at either role. Per-device on a DC design: **Cisco 4 of 14**, **Arista / NVIDIA / Dell EMC 0 of 14** (campus was fine, so the gap was specifically the fabric — the "fix landed on one role, one vendor" signature). New shared `sshHardeningBlock(family)` — one block per CLI family rather than five inline copies, since a duplicated management plane is what drifted in the first place — wired into all five generators, with Telnet stated **explicitly** (`no feature telnet` / `no management telnet` / `no ip telnet server enable`) rather than left to the platform default: an auditor reads the config, not the default, and the explicit line is what stops a later change re-enabling it. Now 14/14 on every vendor × use case. (b) **The scanner hid it**: PCI-2.3 and FDRP-AC-17 used `hasInConfigs` (**any one** device), so a Cisco DC with 4 of 14 hardened reported a clean **PASS** on "SSH v2 only — no Telnet". New `everyDeviceHas()` — `pass` only at full coverage, `warn` with the count and the first offenders named, `fail` at zero. And `RE_SSH_V2` was Cisco/Juniper/Nokia-only (M3/M4/AG5 signature again), missing Arista `management ssh`, Extreme `enable ssh2`, Cumulus NVUE, Dell `ip ssh server` and the FTD `configure ssh-access-list` (Firepower has no `ip ssh version 2` — the access-list *is* the control). The compliance score was vendor-dependent (Cisco/Juniper/Nokia 60, Arista/NVIDIA/Extreme 53, Dell 50); it is now identical across vendors, and honestly so. 8 tests incl. a 7-vendor × 3-use-case sweep and a partial-coverage case; reverting either half trips 5 and 1 | [x] | `lib/configgen.ts` `sshHardeningBlock`/`SshFamily` + nxos/arista spine+leaf, cumulus, dellos10; `lib/compliance-scan.ts` `everyDeviceHas`/`RE_SSH_V2`; `configgen.test.ts` 250→254, `compliance-scan.test.ts` 29→33; 1509 tests, tsc + build green |

### AK. NETCONF panel fidelity (sourced 2026-09-15)

> Same sweep that produced AG10 and AJ1, now aimed at the NETCONF tab. Its own
> blurb states the limit — *"Supported on Juniper JunOS, Cisco IOS-XE 16.6+,
> Cisco NX-OS, Arista EOS"* — but the device dropdown lists **every device in
> the BOM**, so the product knows the boundary and ignores it.
>
> Measured: an **NVIDIA DC design offers NETCONF on 12 of 14** Cumulus boxes,
> which run NVUE REST and have no NETCONF server at all; a **Fortinet campus
> design on 18 of 18**; Palo Alto, Extreme and Aruba likewise. Picking one
> yields a Cisco-flavoured `ietf-interfaces` RPC that can never run.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AK2 | **The Rollback Advisor recommended rolling back deployments that changed nothing** — and it was right to, given what it was fed. Two defects in the pre/post check simulator, which lived buried in a 6000-line component, which is why nobody had measured it. (1) **Each phase rolled its own dice**: `Math.random()` per check per phase, so the same device+check could be PASS in pre and FAIL in post by chance alone. Measured on 14 devices × 13 checks with **nothing deployed between the phases**: an average of **24.5 regressions per run** (range 21–34), ~7.8 of them **critical** PASS→FAIL. Every single run advised a rollback. A simulation of a network should model the network, not re-roll it — the baseline is now a stable FNV-1a hash of (device, check), so post differs from pre only where something actually changed, and an injected fault is the one thing that moves a status. The documented ~85/10/5 mix (§3) is preserved as a *property* rather than a coin flip, and a test pins the distribution so "stable" did not quietly become "uniform". (2) **Checks were role-blind**: all 13 ran on every device, so an access switch and a firewall reported *"2 BGP peers Established"*, and a DC fabric reported an **OSPF adjacency** for a protocol §6 rule 4 says it must not run (IS-IS for DC/GPU, OSPF for WAN/campus — never both). Checks now follow the device's role and the design's underlay, and the fabric gains an **IS-IS Adjacency** check it never had. `HEALTH_BGP_LAYERS` was a private const inside `HLDTopologyDiagram` while `monitoring.ts` owned the heuristic it overrides — hoisted to one exported `BGP_LAYERS` rather than writing a third copy (the AG5/AG6/AG10/AK1 consolidation, again). Extracted to `lib/checks-sim.ts` so it is testable at all. 9 tests, incl. 25 consecutive no-op runs asserting **zero** regressions, an injected-fault case asserting **exactly one**, and a sweep proving no role in any use case ever reports both underlays; reverting the determinism trips 3 and the role-awareness trips 4. Frontend-only — the backend suite was not runnable in this container (no pytest, pip timed out through the proxy) | [x] | `lib/checks-sim.ts` (new), `lib/monitoring.ts` `BGP_LAYERS`, `HLDTopologyDiagram.tsx`, `Step6Deploy.tsx`; `checks-sim.test.ts` (9); 1538 tests, tsc + build green |
| AK1 | **The NETCONF panel offered a protocol half the fleet does not speak** — its own blurb named four supported platforms while the device dropdown listed **every device in the BOM**, so the product knew the boundary and ignored it. Measured: an **NVIDIA DC design offered NETCONF on 12 of 14** Cumulus boxes (NVUE REST, no NETCONF server at all), a **Fortinet campus design on 18 of 18**, and Palo Alto / Extreme / Aruba likewise — each producing a Cisco-flavoured `ietf-interfaces` RPC that can never run. New `lib/netconf.ts` resolves capability through `ztpPlatform` (the same single vendor→NOS map AG5/AG6/AG10 consolidated onto — a fifth private vendor table is the drift this codebase keeps paying for) and carries a real profile per platform: datastores, whether a candidate edit needs an explicit commit, YANG flavour and a **genuine interface name**. **Four defects fixed, not one.** (1) Unsupported devices are now grouped, disabled and labelled with what they *do* speak ("FortiOS — use FortiOS REST API"), with a coverage notice above. (2) **NX-OS has no candidate datastore**, but the dropdown offered it on every device — selecting it returned an RPC error; the datastore list now comes from the profile. (3) **There was no `commit` operation at all**, so the panel's own workflow was a dead end: it offered edit-config to candidate and no way to apply it. `commit` now appears exactly where a candidate is committed, and a test asserts a platform cannot claim one without the other. (4) Only `edit-config` branched on Juniper, so a Juniper **get-config** asked for `ietf-interfaces` while its own edit used the `xnm` model — the panel disagreed with itself about one vendor — and every other platform got `GigabitEthernet1`, an interface name none of them have; each platform now uses its own model (`openconfig` for EOS, `srl_nokia` for SR Linux) end to end. Deleted the superseded 58-line inline builder rather than leaving dead code to mislead the next reader (the AH10 lesson). 12 tests incl. a both-maps-cover-every-vendor guard, a no-Cisco-interface-name sweep, and XML well-formedness checked with a **real parser** plus a guard that the check can fail — a hand-rolled tag-balance count trips over the `/` in namespace URLs and reports nonsense. Reverting the profiles trips 4 | [x] | `lib/netconf.ts` (new), `Step6Deploy.tsx`; `netconf.test.ts` (12); 1529 tests, tsc + build green |

### AL. Drift remediation dialect (sourced 2026-09-24)

> Swept the remaining demo engines after AK2. The `Math.random()` class is
> genuinely closed (the two surviving calls are a doc comment and a fake
> Ansible Tower job id, which should be random). But **drift remediation** —
> the commands generated to repair a device whose running config has drifted —
> is a **binary Junos-or-Cisco** split on BOTH sides of the stack.
>
> Measured across the catalogue: **8 of 10 vendors receive Cisco IOS `no`
> negation.** Four of those (Cisco, Arista, Dell OS10, Aruba AOS-CX) genuinely
> are IOS-style for this, but **Nokia SR Linux, NVIDIA Cumulus, Extreme EXOS,
> FortiOS and PAN-OS are not** — none of them accepts `no <line>`.
>
> This is the AG5 severity argument again: you run remediation when the device
> is already wrong. And the AG9 pattern — the backend `config_drift.py` carries
> the identical `_is_junos` / `_negate_cisco` split, so a key-only parity check
> passes with both sides wrong the same way.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AL1 | **Drift remediation spoke Cisco to boxes that do not** — a **seventh** vendor map, and the AG5 severity argument again: remediation runs when the device is **already wrong**, so a bad command lands on a box someone is mid-way through fixing. `simulateRemediation` / `generate_remediation` were a binary Junos-or-Cisco split, so measured across the catalogue **8 of 10 vendors received Cisco IOS `no <line>` negation**. Four of those (Cisco, Arista, Dell OS10, Aruba AOS-CX) genuinely are IOS-style for this, but **Nokia SR Linux, NVIDIA Cumulus, Extreme EXOS, FortiOS and PAN-OS** are not. The backend carried the *identical* split — the AG9 pattern, where a key-only parity check passes because both sides are wrong the same way. Dialect now comes from AG8/AG9's shared `cliFamily`/`cli_family` rather than an eighth private table. **EXOS and FortiOS are deliberately left unsupported rather than guessed**: EXOS negation is per-command (`unconfigure`/`disable`/`delete` depending on what the line set) and FortiOS needs the enclosing `config` path to emit `unset`, so neither is derivable from a diff line — a plausible `unconfigure <line>` would look runnable and not be (the AG5 note-field principle). Those devices report `supported: false` with a note naming the real mechanism, surfaced in the UI instead of an empty command block. **I introduced a regression doing this and an existing test caught it**, which is worth recording: `cliFamily` exact-matches *catalogue vendor names*, but this module's field is literally called `platform` and also receives *NOS tokens* — so `juniper-junos` fell through to `ios` and **Juniper regressed to Cisco negation**. Both shapes are live (the UI passes `d.vendor`, the API passes a platform string), so new `remediationFamily`/`remediation_family` resolves either, and a 23-case parametrised test pins both vocabularies so it cannot come back. 7 frontend + 40 backend tests; reverting the dialect trips 5 and 6. The 9 `test_intent_ai.py` failures in this container are pre-existing (no `anthropic` SDK) — verified identical with the change stashed | [x] | `lib/drift-remediation.ts` (new), `Step6Deploy.tsx` (3 superseded helpers deleted), `types/index.ts`; `backend/config_drift.py`, `main.py` `RemediationDevice`; `drift-remediation.test.ts` (7), `test_drift_remediation_parity.py` (40); 1545 frontend / 487 backend |

### AM. Normalized config facts (sourced 2026-09-25)

> The one research lead with the strongest fit, because it targets the root
> cause of a defect class this codebase keeps paying for rather than a symptom.
> Every compliance/validation check carried its **own** regex listing every
> vendor's spelling of the thing it looked for; each missed dialect was a
> silent wrong answer, fixed one vendor at a time in M3, M4, M6, M7, Z6, AJ1
> and AL1. The fix is structural: extract a small set of dialect-free facts per
> device, once, and have checks query facts instead of text.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AM1 | **Management-plane facts, measured wrong in both directions** — the compliance scanner's SSH / NTP / syslog / AAA checks were each one cross-vendor regex. Measured against every vendor's real generated config, they were wrong **both ways**. **False FAIL** (config correct, dialect unknown to the regex): NVIDIA Cumulus NTP `nv set service ntp mgmt server …` (12 of 14 devices), Palo Alto NTP `set deviceconfig system ntp-servers …`, HPE Aruba SSH `ssh server vrf mgmt` (16 of 18), FortiOS SSH `set admin-ssh-v1 disable`. **False PASS** (regex matched something that was not the fact): a Cisco FTD passed syslog on a **comment** (`!   syslog: logging host …` in its FMC manifest) — Z6 fixed comment-matching in the validator and **the fix never reached the compliance scanner** — and **Nokia SR Linux, NVIDIA Cumulus and HPE Aruba passed PCI-8.1 "AAA / RADIUS / TACACS+" because `/aaa\|radius\|tacacs/` matched the word `aaa` in a LOCAL admin-user block**; none has TACACS+ or RADIUS anywhere. "
"New `lib/config-facts.ts`: `extractFacts(config, platform)` → `{sshV2, ntp, syslog, aaa}`, each **tri-state** (`present` / `absent` / `unknown`) with the matching **config line as evidence**. (1) **One place per dialect**: `RULES` holds every platform's spelling of every fact, so a check no longer knows any vendor. (2) **Completeness is compiler-enforced**: `RULES` is a full `Record<FactPlatform, Record<FactName, Rule>>`, so adding a platform or fact without deciding every cell is a type error, not a silent `false`. (3) **`unknown` ≠ `absent`**: FTD syslog and AAA are set in FMC, not the device CLI, so they report *unverifiable, with the reason* instead of a failure the user cannot act on. (4) **Comments can never satisfy a fact** — extraction always strips them, so the Z6 rule cannot be forgotten by the next consumer (the validator's `stripComments` is exported and reused, not copied). (5) Patterns are anchored to lines the generators actually emit and deliberately narrow — the measurement showed broad patterns matching a Junos zone rule `system-services [ ssh ntp ]`, NX-OS `log-adjacency-changes` and FortiOS `ssl-ssh-profile` as if they were SSH/NTP/syslog. Platforms resolve via `ztpPlatform` (the single vendor map) plus FTD, which it folds into IOS-XE but whose CLI is not IOS-XE. "
"Seven compliance call sites now route through one `everyDeviceFact()` (PCI-2.3, FDRP-AC-17, PCI-6.1, FDRP-AU-2, PCI-8.1, PCI-10.1, HIPAA-164.312d), per device like AJ1, and a pass cites a real line. The three superseded regexes and the regex `everyDeviceHas` are deleted. **Two tests encoded the defect**: the `BASE_STATE` fixture gave an NX-OS spine and a *Firepower* IOS syntax, which the dialect-blind regex passed; and AJ1's "all vendors score the same" held only because AAA false-passed Nokia/Cumulus. The fixture now speaks each device's real dialect, and the vendor test asserts the stronger true property — every control except PCI-8.1 is vendor-independent, and PCI-8.1 matches verified per-vendor ground truth. **An extractor bug my own test caught**: evidence returned only the matched prefix (`ntp server`), useless to an auditor; it now returns the full line. 10 new tests; reverting to the broad AAA regex trips 3, skipping comment-stripping trips 1 | [x] | `lib/config-facts.ts` (new), `lib/compliance-scan.ts` `everyDeviceFact`, `lib/config-validator.ts` (`stripComments` exported); `config-facts.test.ts` (10), `compliance-scan.test.ts` (fixture + vendor test rewritten); 1555 tests, tsc + build green |
| AM2 | **The validator's management checks read the facts — and V-07 had been passing almost everything** — V-06/V-07 had their own detectors (`RE_HOSTNAME`, `RE_MGMT`) in parallel with the compliance scanner's facts: two detectors for one fact, which is how they drift. Replacing them showed `RE_MGMT` was not a detector at all: its first alternative was the bare word `MANAGEMENT`, so a comment banner or any `vrf management` line satisfied it, and it accepted **any one** of NTP, syslog or SNMP. V-07 now requires NTP **and** remote syslog per device, in that device's dialect, and names which one is missing; `unknown` facts (FTD syslog in FMC, O-RU PTP time) are not counted as gaps. New `hostname` fact (16 dialects: Junos `set system host-name`, EXOS `configure snmp sysName`, PAN-OS `set deviceconfig system hostname`, FTD `configure network hostname`, …) drives V-06. A config that cannot be matched to a BOM device is read by `extractFactsAnyDialect` — lenient, and it never attributes a dialect — rather than a guessed one. **The switch found a real generator bug**: Nokia SR Linux emitted `system { hostname X }`, which SR Linux rejects (it is `system { name { host-name X } }`); the cross-vendor `/hostname/` regex had accepted it. Comment handling moved to a shared `lib/config-text.ts` (it was defined in the validator and copied, with different rules, into `ipam-truth.test.ts`), which also removes the facts↔validator import cycle. 4 new tests; reverting trips all 4 | [x] | `lib/config-validator.ts` V-06/V-07, `lib/config-facts.ts` `hostname`/`extractFactsAnyDialect`, `lib/config-text.ts` (new), `lib/configgen.ts` SRL; `config-validator.test.ts` 57→61; 1563 tests, tsc + build green |
| AM3 | **Routing and fabric checks read the facts — and measuring them found six generator bugs** — new `ROUTING_RULES` (bgp / isis / ospf / loopback / vxlan / evpn / bfd / jumboMtu × 16 dialects, compiler-complete like `RULES`), and V-01/V-03/V-08/V-12/V-13/V-14 now query one per-validation `FactMap`; `RE_BGP`/`RE_ISIS`/`RE_OSPF`/`RE_ROUTING_DEVICE`/`RE_LOOPBACK_IFACE` and the inline VXLAN/BFD/MTU regexes are gone, so no check in the validator knows any vendor's syntax. Diffing old detectors against the new facts on every vendor × use case showed the old regexes were mostly well-tuned by M3–M9, with two real misses: **EXOS routers were never classed as routing devices** (`enable bgp` matched no detector), so V-12 never asked an EXOS spine or leaf for a loopback; and the loopback detector matched `interface Loopback0` **inside** `logging source-interface Loopback0`. That second miss led to a new measurement — **every interface a config sources a service from must exist in that config** — which found real defects: (1) **IOS-XE access switches** sourced NTP/syslog from a `Loopback0` they never create; (2) **`mgmtBlock` configured NTP, syslog and SNMP twice** — AA1 added a Loopback0-sourced section without noticing the Vlan-sourced originals below — and the **ISR firewall and WAN router** that use it defined *neither* interface; now one explicit `src` parameter, and those routers gain a real `Loopback0`; (3) **Arista campus switches used the IOS-XE `mgmtBlock`** — `aaa new-model`, a `tacacs server NAME` block, `ip http secure-server`, `login block-for`, all rejected by EOS — sourced from an undefined `Vlan10` and with `hostname` twice; the spine's correct EOS block is now a shared `eosMgmtBlock()` used by spine, leaf and campus (the leaf had its own copy); (4) the **O-RAN fronthaul** sourced SSH from an undefined `mgmt0` (an AM4 regression of mine) and lacked `feature interface-vlan` for its management SVI — now everything sources from that SVI. A new cross-vendor fabric matrix then found (5) the **Dell OS10 spine configured itself as a VTEP** under a comment saying it is not one, and every Dell leaf's VXLAN was inert: `vxlan-vni` sat under `interface virtual-network` (the IRB) instead of `virtual-network N`, with no `nve` source at all; and (6) the **Extreme EXOS spine** likewise built a VNI while no EXOS leaf set `configure virtual-network local-endpoint`, so there was no tunnel source. Also replaced three hard-coded `8.8.8.8` DNS servers with a placeholder. New `test/source-interface.test.ts` (4) + 3 fact tests + 2 validator + 2 configgen; reverting the generator trips 6, the validator 2. **Not migrated:** V-09 (GPU QoS) still scans text | [x] | `lib/config-facts.ts` `ROUTING_RULES`, `lib/config-validator.ts`, `lib/configgen.ts` (`mgmtBlock`/`eosMgmtBlock`, ISR/WAN/generic, Arista campus, O-RAN fronthaul, Dell, EXOS); 1574 tests, tsc + build green |
| AM4 | **Fix the real config gaps AM1 surfaced — and the ones it could not yet see** — AM1 pinned no centralized AAA on Dell OS10, FortiOS, Juniper SRX + MX204, the ASR 1002-HX cEdge and local-only on Nokia SRL / Cumulus / Aruba, plus no SSH hardening on PAN-OS. Added TACACS+ in each platform's real dialect (all `<CHANGE-ME-*>`): Dell `tacacs-server host … vrf management` + `aaa authentication login default group tacacs+ local`; Aruba `aaa group server tacacs` in `vrf mgmt`; Cumulus `nv set system aaa tacacs …` + authentication-order; SR Linux `server-group TACACS type tacacs` + `authentication-method [ TACACS local ]`; FortiOS/FortiSwitch `config user tacacs+` + remote-auth wildcard admin; Junos SRX/MX `set system tacplus-server`; cEdge `tacacs server` + `aaa group server tacacs+` in `Mgmt-intf`; PAN-OS binds `deviceconfig system authentication-profile` and disables Telnet/HTTP. **Sweeping every use case (AM1 only measured dc/campus) found more.** (1) **Every Juniper switch had broken AAA**: `set access tacacs-server` is not a Junos statement, so `authentication-order [ tacplus password ]` pointed at no server and every login silently fell through to the local password — replaced with `set system tacplus-server` on all three generators. (2) The **vEdge** said `auth-order local radius` with no RADIUS server, which the old `/radius/` match counted as central AAA — now a real `tacacs server … vpn 512`. (3) The O-RAN **fronthaul** NX-OS switch still had the X1 IOS-ism `username admin privilege 15` and no SSH hardening or AAA; the **midhaul** IOS-XR router had no AAA. (4) Facts **model** gaps, fixed rather than papered over: IOS-XR accepts flat `ntp server` (the rule demanded the nested form); vEdge runs Viptela OS, not IOS-XE — new `viptela` dialect; O-RAN CU/DU/UPF/grandmaster were resolved through the *server vendor* (Dell OS10 / IOS-XE rules) and false-FAILED all four facts — new `oran-nf` and `oran-ru` dialects, with the RU's NTP and AAA declared `unknown` with the reason (PTP timing; O-RAN WG4 NACM accounts, no TACACS+ client) instead of invented config. The ground-truth test now covers 6 use cases and asserts **no generated device on any platform lacks a management fact**; the compliance vendor test asserts PCI-8.1 passes for every vendor. 4 new tests; reverting the generators trips 3 | [x] | `lib/configgen.ts` (13 generators), `lib/config-facts.ts` `viptela`/`oran-nf`/`oran-ru`; `config-facts.test.ts` 10→14; 1559 tests, tsc + build green |
| AM5 | **HPE Aruba DC fabric: it had no leaves, and nothing else worked either** — AM3's dump showed placeholders; building it showed the root cause was one tier up. **The BOM had no Aruba leaves at all**: `buildDeviceList` took `subLayer` from the SKU's *catalogue* role rather than the slot it filled, and the CX 6400 is catalogued as `distribution`, so every Aruba DC and multisite leaf came out as a distribution switch — invisible to fabric links, VTEPs, the border-leaf handoff and the HLD, and skipped by leaf uplink sizing. The slot now decides the tier (only Aruba was affected; a new test asserts `subLayer === role` for every device across 10 vendors × 7 use cases). The generator then got the Z8 treatment it had missed: `arubaFabricConfig` (tier-scoped identity instead of one `<CHANGE-ME-asn>` / `<CHANGE-ME-loopback-ip>` on every device, `closFabricLinks` /31s with jumbo MTU, eBGP IPv4 underlay per /31 plus eBGP EVPN overlay between loopbacks, spine `next-hop-unchanged`, BFD, leaf-only VTEP with explicit RTs, server ports, border-leaf `vrf TENANT-A` handoff) and `arubaCampusConfig` (distribution had shared the fabric BGP/EVPN placeholder — now OSPF + VRRP; access switches had **no uplinks**, so their VLANs reached nothing — now split uplinks to the pair). Shared `arubaMgmtBlock` pins SNMP, syslog and NTP to `vrf mgmt` (they were in the default VRF, which has no route to OOB) and drops an invalid `no interface mgmt shutdown`. CX 6400 gains `uplinkStart: 49`. **Aruba had never been in the e2e `VENDOR_SETS`**, which is how it stayed behind — enrolled there, in `HANDOFF_VENDORS`, the AM3 fabric matrix and the AM6 underlay test. Its first full-harness run then caught a validator false-FAIL: V-05 read AOS-CX's encoding keyword (`password ciphertext <CHANGE-ME-…>`, `key plaintext <CHANGE-ME-…>`) as the secret itself, failing every correctly placeholdered Aruba device; the keyword is now skipped and may never be taken as the value. 11 new tests; reverting trips 12 | [x] | `lib/bom.ts` (`subLayer: role`), `lib/products.ts` CX 6400, `lib/configgen.ts` `arubaMgmtBlock`/`arubaFabricConfig`/`arubaCampusConfig`, `lib/config-validator.ts` V-05; 1587 tests, tsc + build green |
| AM6 | **Dell OS10 and Extreme EXOS fabrics had no underlay — no session could ever come up** — found reading Dell's source while scoping AM5. Its comment read *"UNDERLAY: eBGP over the /31s, overlay eBGP over loopback 0"*, but only the loopback-to-loopback overlay sessions were emitted. With no IGP and no session on the /31 links, nothing ever advertised a loopback, so every overlay session pointed at an address with no route. EXOS had the identical shape, and its spine-side overlay sessions also lacked `source-interface vlan Loopback0`. Z8 gave both vendors real identity and real peers but not the layer underneath them, and every existing test checked that sessions were *configured*, not that they were *reachable*. Fix: `closFabricLinks` now returns each link's far-end `peerIp` and `peerIdx`, and both generators emit one IPv4 eBGP session per fabric /31 carrying the loopbacks (Dell `neighbor <p2p> / address-family ipv4 unicast activate`; EXOS `configure bgp add network <lo0>/32` + `add neighbor <p2p>`). Validator: V-04 collected device addresses only from `ip address X`, so EXOS's `ipaddress X MASK` read as phantom peers — now both forms. New permanent test across all 7 fabric vendors: **every spine and leaf has an underlay** (IGP, BGP unnumbered, or a session to its own /31 far ends), and every underlay neighbor is an address another device really configures, with exactly one session per link end; reverting trips both (24 devices) | [x] | `lib/configgen.ts` `closFabricLinks` `peerIp`/`peerIdx`, `dellOs10SwitchConfig`, `extremeExosConfig`; `lib/config-validator.ts` V-04; `configgen.test.ts` 256→258; 1576 tests, tsc + build green |
| AM7 | **V-09 on facts — and the Cisco, Arista and Dell GPU fabrics were not lossless** — scoped as "migrate the last text-scanning check", measured first. V-09 asked whether the words PFC / ECN / RDMA appeared on **any** device, and all five GPU vendors passed. Reading the per-vendor output showed why that proves nothing: **Cisco, Arista and Dell put ECN only on the LOSSY queues**, and the RDMA queue got none. DCQCN rate-limits on ECN marks from RoCE's own no-drop class, so on those fabrics PFC pauses were the only brake — the head-of-line-blocking failure a lossless design exists to prevent. Juniper (ECN on `RDMA-SCHED`) and NVIDIA (one `roce lossless` profile) were right. The Cisco and Arista blocks had further faults: **NX-OS** never enabled PFC on a single port (the per-port lines were a comment), used custom queuing / network-qos classes where Nexus 9000 only accepts system classes (`c-out-8q-qN` / `c-8q-nqN`), set `congestion-control ecn` under network-qos (not a command there) and enabled **FabricPath** forwarding mode on a VXLAN/IS-IS fabric; **Arista** was largely invented syntax (`interface profile`, `pfc enable`, `pfc mode on`, `pfc priority N no-drop`, `pfc pause disable`). Rewrote `nxosGpuQoS(dev)` after Cisco's Nexus 9000 RoCEv2 design (system classes, `pause pfc-cos 3`, ECN on `c-out-8q-q3`, CNP strict priority, `priority-flow-control watch-dog-interval on`, `priority-flow-control mode on` on the port range) and `aristaGpuQoS(dev)` as a real EOS `qos profile` + `service-profile` (PFC priority 3 no-drop, pause watchdog, ECN on tx-queue 3). Dell's ECN profile now also marks TC3 — its OS10 syntax is **flagged unverified** in the block rather than claimed. New facts `pfc` / `ecnLossless` / `pfcWatchdog`; `ecnLossless` requires ECN on the RoCE queue itself, so ECN elsewhere does not count. V-09 now runs per GPU spine and leaf: FAIL without PFC no-drop or lossless-class ECN, WARN without a watchdog where the dialect has one, and Juniper / NVIDIA watchdog reported as unverified. **Eight existing tests asserted the removed syntax** — one was named *"ECN congestion-control on lossy queues"*, which is the defect itself — rewritten to assert the real commands. 12 new or rewritten tests; reverting the generator trips 10, the validator 3 | [x] | `lib/configgen.ts` `nxosGpuQoS`/`aristaGpuQoS`/Dell ECN; `lib/config-facts.ts` QoS facts; `lib/config-validator.ts` V-09; 1592 tests, tsc + build green |
| AM8 | **Syntax points not verifiable offline — confirm against hardware or vendor docs** — recorded so they are not mistaken for verified. Items (3), (4), (5) and (8) were checked against vendor documentation in AM9 and are closed there; still open: (1) **Juniper and NVIDIA Cumulus GPU fabrics generate no PFC watchdog**; the facts model reports them `unknown` rather than guessing a command. (2) **Dell OS10 GPU QoS block** (`qos-map wred-profile`, `dcb-map … dscp-tc-map`) is unverified syntax; AM7 corrected its ECN target but not its form. (6) **EXOS campus** (AN9): `enable ospf export static cost 10 type ase-type-2` (originating the firewall default into OSPF) and `enable sharing … algorithm address-based L3 lacp` (peer-link) are believed correct but unverified against EXOS 32.x. (7) **NVIDIA Cumulus EVPN** (AN11): `nv set evpn vni <vni> route-target both <rt>` and the `route-import from-evpn` / `route-export to-evpn` VRF route-targets are believed to be NVUE 5.x syntax but unverified. (9) **FortiGate heartbeat ports** (AN10): `set hbdev "ha1" 50 "ha2" 50` — confirmed for the FG-100F (its QuickStart lists dedicated HA1/HA2 RJ-45 ports), still assumed for the FG-600F/2600F. (10) **PA-460 HA ports** (AN10): left as `<CHANGE-ME-*>` rather than guessed. (11) **FTD failover link** (AN10): the first free data port after the DMZ is proposed; confirm against the chassis port plan. (12) **EX4400 uplink naming** (AP3): the access uplinks use `et-0/2/0-1`, the 4×25G extension module in PIC 2, per Juniper's PIC numbering; the slot is inferred rather than quoted, and the BOM prices the EX4400-48T with `uplinkSpeed: 25G` but carries no separate EX4400-EM-4Y module line, so confirm the module is included in the quote (13) **Dell OS10 VLT** (AP5): `next-hop-self` under the VLT-peer iBGP `address-family ipv4 unicast`, and `discovery-interface ethernet1/1/45-1/1/46` range form, follow Dell's examples but are unverified on hardware. (14) **EXOS MLAG** (AP5): `configure bgp neighbor X address-family ipv4-unicast next-hop-self` on the ISC iBGP session, and adding the LTEP loopback with `enable loopback-mode vlan`, are believed correct but unverified. (15) **AOS-CX ESI** (AP5): the server must see one LACP partner; the LAG's LACP system ID alignment across the two members is not configured because no AOS-CX command for it was confirmed — check per release (the config says so in a comment). (16) **NVIDIA EVPN-MH** (AP5): `nv set interface bond1 bond member swpN` and the `evpn multihoming` lines follow NVIDIA's EVPN Multihoming page but are unverified on hardware (17) **AOS-CX lossless** (AQ8): `flow-control priority 3` form and the 50% / 5000 kbytes pool size come from HPE guide excerpts; confirm the keyword and headroom per platform. (18) **NX-OS** (AQ8): `set dscp` together with `set qos-group` in the ingress policy, and the qos policy on `interface nve1`, need TCAM carving on some Nexus 9000 models. (19) **Symmetric IRB** (AQ9): AOS-CX `vrf … route-target … evpn`, `virtual-mac` and `vni N / routing / vrf`; Dell OS10 `evpn / vrf / advertise ipv4 connected` with a `router-mac` shared by the VLT pair; both follow excerpts of the vendor guides, not a full read. (20) **SR Linux** (AQ9): that `inter-as-vpn` leaves the next-hop of VXLAN routes unchanged — Nokia says it rewrites MPLS routes; check a leaf's EVPN next-hop in a lab. (22) **Campus core OSPF MD5** (AQ14): EXOS `configure ospf vlan … authentication md5 1`, FortiSwitchOS `config md5-keys` and AOS-CX `ip ospf message-digest-key 1 md5 plaintext`. (23) **FortiGate wireless** (AQ15): `fabric` in `allowaccess` and the FortiAP 231K platform name. (24) **F5OS** host commands on the r5600 (`interfaces interface 3.0 … switched-vlan`, the `tenants tenant` line) and `modify sys syslog remote-servers` form. (26) **Site gateway** (AQ17): `vrrp N address-family ipv4` with `track omp shutdown` on IOS-XE SD-WAN, `vrrp` with `track-omp` on Viptela OS, and `gigether-options speed 1g` on MX204 `xe-0/1/0` for a copper SFP. (25) **QFX5130** management port `re0:mgmt-0` (Junos OS Evolved); the backend Day-0 template still uses `fxp0`, because it does not know the model. (27) **Site interconnect** (AQ18): `redistribute omp` with `advertise bgp` on IOS-XE SD-WAN, SR Linux routing-policy and prefix-set form, the EXOS `.pol` files, AOS-CX and OS10 multihop EVPN between spines, and the ASR 1002-HX / Catalyst 8300 router port names. (28) **O-RAN timing and router ports** (AQ20): interface names on the NCS 57C1-48Q6 (`TwentyFiveGigE0/0/0/N`, `HundredGigE0/0/1/N`, and whether ports 32-47 keep the 25G name), its price, `feature frequency-synchronization` with `ptp profile 8275-1` on the FX3S, and the IOS-XR `ptp` profile form for the release in use. (21) **EXOS** tenant gateway / L3VNI: not generated; needs Extreme's EVPN guide | [ ] | |
| AM9 | **AM8 checked against vendor documentation — the EXOS BGP block was not valid EXOS** — worked through AM8 with the vendors' command references (via search excerpts; the documentation sites themselves are blocked from this environment). **Extreme EXOS was the real finding, and bigger than AM8 recorded**: per the ExtremeXOS command reference, `configure bgp add neighbor` **is not an EXOS command** — neighbors are created with `create bgp neighbor <ip> remote-AS-number <as> {multi-hop}` — so **every BGP session on every EXOS fabric device was invalid syntax**, and the leaf→spine overlay that AM8(3) feared might lack multihop had no valid neighbor at all. Also corrected, each from the reference: `source-interface vlan Loopback0` → `source-interface ipaddress <lo0>`; `capability evpn` → `capability l2vpn-evpn`; the spine's `no-next-hop-self` → `enable bgp neighbor X address-family l2vpn-evpn next-hop-unchanged`; `timer 3 9` → `timer keep-alive 3 hold-time 9`; and `neighbor all bfd on` → BFD set per directly connected /31 peer **before** the peers are enabled (EXOS only protects directly connected sessions and only accepts a BFD change on a disabled peer). AM8(5) confirmed and fixed: EXOS auto-derives EVPN route-targets from the local AS (RFC 8365), and each leaf pair has its own AS, so leaves now carry an explicit `create bgp evpn instance` + `vxlan vni` + `route-target both add 65000:10010` (+ the `65100` DCI RT in multisite) — the AN5 defect, closed for the last vendor. The facts rule had accepted the invalid `capability evpn` and now requires `l2vpn-evpn`; three test parsers read the old invalid syntax and were moved to the real one (the Day-N change tool already used `create bgp neighbor`, independently confirming it). **AM8(4) Dell: verified correct, comment fixed** — Dell's VXLAN/BGP EVPN guide says OS10 never overrides the EVPN next-hop even toward eBGP peers, so the empty `NH-UNCHANGED` permit-all is a no-op and the next-hop was already preserved; its comment now says so, and records why `no sender-side-loop-detection` is not needed (it applies only when *all* leaves share one AS; here each VLT pair has its own). **AM8(8) PAN-OS**: HA group lines now use Palo Alto's documented `set deviceconfig high-availability group group-id <N> …` form on every line, valid whether the release models the group as a container or a list. 5 new tests pin the EXOS syntax; reverting the generator trips all 5 | [x] | `lib/configgen.ts` `extremeExosConfig` (+ `useCase`), Dell spine comment, `paloAltoHaBlock`; `lib/config-facts.ts` exos `evpn`; `configgen.test.ts` 265→270, `bgp-symmetry.test.ts`, `firewall-handoff.test.ts`; 1777 tests, tsc + build green |

### AN. Config + ZTP engine loop (user request, 2026-09-27)

> `/loop keep improving config engine and ztp engine` — each iteration measures
> the engine's real output across every vendor × use case, fixes what the
> measurement shows, and adds a test that fails on the old code.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AN1 | **The ZTP plan handed five kinds of device an IOS-XE PnP Day-0 they cannot use** — measured by dumping `buildZTPPlan` over 10 vendors × 7 use cases. `ztpPlatform` answers *which NOS a device runs* (rollback, telemetry, NETCONF and Ansible need exactly that), but ZTP also asked it *how the device gets its first config*, and for five kinds the answer is not DHCP switch ZTP: **Aviatrix cloud gateways** (Terraform-provisioned — nothing boots), **Cisco Firepower** (onboards by FMC/CDO low-touch provisioning), **vEdge** (Viptela ZTP via vBond), the **O-RAN CU/DU/UPF x86 servers** (resolved through the *server* vendor, so a Dell R750 got Dell OS10 switch ZTP) and the **O-RU / PTP grandmaster**. Each got an IOS-XE PnP bootstrap and a DHCP class nothing would ever request. New `provisioningPath(dev)` layered on top rather than changing the NOS map: `ztp`, or `external` with a method (`Terraform` / `FMC-LTP` / `Viptela-ZTP` / `PXE` / `O-RAN-Callhome` / `Manual`), a note saying how the device really onboards, and a bootstrap only where one genuinely exists (the FTD pre-registration CLI, a minimal Viptela `system`/`vbond`/`vpn 0`). External entries carry no DHCP class or boot file and `generateDhcpConfig` skips them; the manifest CSV gains `provisioning` + `note`; the Step 6 table marks them and explains instead of offering an empty Day-0. The e2e ZTP invariant now branches on the path — external entries must state a reason and must not claim a DHCP class. New sweep: **no device outside Cisco IOS-XE hardware is ever handed PnP**. 6 new tests; reverting trips all 6. Backend ZTP registers devices by explicit platform and has no equivalent path layer — not changed here | [x] | `lib/ztp.ts` `provisioningPath`/`ZTPMethod`/`buildZTPPlan`/`generateDhcpConfig`/`ztpPlanToCsv`, `Step6Deploy.tsx`, `e2e-journey.test.ts`; `ztp.test.ts` 39→45; 1598 tests, tsc + build green |
| AN2 | **Day-0 booted three platforms into a management VRF their Day-N then moved them out of** — the seam between the two engines: Day-N is pushed over the session Day-0 creates, so if Day-N re-homes the management interface the push cuts its own session. Measured Day-0 vs Day-N management interface + VRF per platform. (1) **Arista Day-0 was broken on its own**: `Management1` addressed in the default VRF, the default route in `vrf MGMT`, which Day-0 never created — no route out to finish ZTP; Day-N then moved `Management1` into `vrf MGMT`, and EOS clears an interface's address when its VRF changes. (2) **Junos Day-0** put the OOB default in `inet.0` — the J3-4 defect Z5b fixed in Day-N and never ported back. (3) **Cumulus Day-0 was NCLU** (`net add`, removed in 5.x — the Y6 finding) with `eth0` outside the mgmt VRF Day-N puts it in. The Day-N fixes of Y6 and Z5b had simply never reached the ZTP engine: the fix-parity theme again, across engines this time. Fixed on **both** sides (frontend `generateDay0Config`, backend `templates/{eos,junos,cumulus}/day0.j2`): Arista boots in `vrf MGMT` with its services pinned there, Junos in `management-instance`, Cumulus as NVUE in the mgmt VRF. New frontend test compares the Day-0 and Day-N management VRF for every device in the matrix whose Day-N restates it (with a guard that the extractors really matched), plus backend template tests; reverting trips 3 on each side | [x] | `lib/ztp.ts`, `backend/ztp/templates/{eos,junos,cumulus}/day0.j2`; `ztp.test.ts` 45→48, `test_ztp_day0_mgmt_vrf.py` (3); 1601 frontend / backend ZTP 117 |
| AN3 | **The DHCP config pointed five vendor classes at a file nothing writes** — both generators built each option-60 class's `filename` by calling the per-device boot-file function with the literal hostname `device`. For platforms with a shared provisioning script that is harmless (it resolves to the script), but for the rest it produced `configs/device.cfg` / `configs/device.json` (frontend) and `configs/device.cfg` / `ztp/bootstrap/device` (backend): every FortiGate, Aruba CX, EXOS, PAN-OS and SR Linux box classified by DHCP was sent to fetch a file for a host literally named *device*. A class-wide filename can only name a **shared** artifact. New frontend `bootKind(platform)` — `script` (class serves the shared script, which fetches the device's own config), `per-device` (SR Linux: one host reservation per device with its own file, since the frontend emitted none) and `cloud` (FortiOS / AOS-CX / EXOS / PAN-OS claim their config from the vendor cloud service, so DHCP gives address + DNS only); cloud platforms now carry no boot file at all. Backend `_class_boot_filename` names a class file only for a real shared script; its per-device host stanzas already existed. The e2e ZTP invariant no longer demands a boot file from cloud-claimed platforms. 3 frontend + 1 backend tests; reverting trips all of them | [x] | `lib/ztp.ts` `bootKind`/`ztpBootFile`/`generateDhcpConfig`, `backend/ztp/dhcp_gen.py` `_class_boot_filename`, `e2e-journey.test.ts`; `ztp.test.ts` 48→51, backend ZTP 119 |
| AN4 | **BGP session symmetry — measured clean, now a permanent regression net** — V-04 checks only that a neighbor address belongs to *some* device. A session also needs the other end to configure a session back, and each side's `remote-as` to equal the other side's own ASN; a miss on either and it never forms. X1, Y1, Z8, AM5 and AM6 each fixed a vendor whose sessions could not come up, so this was measured rather than assumed: every configured session on the Cisco, Arista, Juniper, Dell OS10, Extreme and Aruba DC fabrics, parsed per dialect (NX-OS peer templates, EOS peer groups, Junos group `peer-as`, OS10 block form, EXOS `remote-AS-number`). **All symmetric with agreeing ASNs** — 72 / 72 / 64 / 160 / 160 / 192 sessions — so the earlier fixes hold. The first parse under-counted Dell because OS10 puts a `description` between `neighbor` and `remote-as`; fixed before trusting the result. Kept as `bgp-symmetry.test.ts` with a sessions-found guard per vendor and a mutation guard (one wrong `remote-as` must be caught), so it cannot pass vacuously. Test-only; no generator change was needed | [x] | `test/bgp-symmetry.test.ts` (7); 1611 tests |
| AN5 | **Nokia and Dell EVPN fabrics only worked inside a leaf pair — auto route-targets** — measured overlay consistency across leaves (VLAN↔VNI, route-targets, L3VNI, anycast-gateway MAC) for every vendor × dc/multisite. Every vendor was internally consistent, but **Nokia SR Linux and Dell OS10 set no route-target in DC mode**, so both fell back to auto RTs derived from the local AS — and Z8 gave each leaf pair its own AS, so each pair derived a different target and **no leaf imported another pair's routes**: the exact defect Y1 fixed for NX-OS, never carried to the Z8 vendors. **Juniper multisite** also emitted a `switch-options vrf-target auto` contradicting its explicit target, and put the DCI L3 RT on a `routing-instances EVPN-L3` that did not exist (the tenant VRF is `TENANT-A`). Fixed: Nokia always carries an explicit mac-vrf route-target (`target:65000:10001`, or the stretched DCI target in multisite); Dell gains an explicit `evpn / evi / vni / route-target … both`; Juniper drops the `auto` and carries both site and DCI L3 RTs on `TENANT-A` through `vrf-import`/`vrf-export` policies (Junos takes a single `vrf-target`). **Extreme EXOS** has the same auto-RT exposure but its command is unverified, so it is added to AM8 rather than guessed. New `overlay-consistency.test.ts`: leaves agree and carry explicit, non-auto RTs for 6 vendors × 2 use cases, plus a mutation guard; reverting trips 6 | [x] | `lib/configgen.ts` Nokia/Dell/Juniper leaf; `test/overlay-consistency.test.ts` (14); 1625 tests, tsc + build green |
| AN6 | **The overlay plan sent to NetBox was fiction, and three vendors ran a different VNI** — AN5's measurement showed Cisco/Arista/Juniper/Aruba map VLAN 10 to VNI 10010 while **Nokia, Dell and Extreme used 10001**, which led to the IPAM export (AF3's source-of-truth artifact): `genVNIs` declared VNIs **100000 / 100001 / 100050 / 999000 / 999001** — configured by no generator — `genVLANs` told a DC design VLAN 10 was `MGMT 10.0.0.0/24` while every DC leaf uses VLAN 10 as the `SERVERS` tenant VLAN, its DC rows 100 / 101 / 200 existed nowhere, and `genIPBlocks` declared a `DC OVERLAY 10.200.0.0/14` for tenant subnets that contradicted the real `TENANT / SERVER 10.10.0.0/16` block from `ADDRESS_PLAN` (AF3 checked that config addresses sit inside declared blocks, not that declared blocks are used, so this survived it). The unification also exposed a generator bug: **the EXOS leaf attached a VLAN named `Data` that only access switches create**, and had no server ports, so its VNI had no member VLAN and nothing could attach. New exported `TENANT_OVERLAY` (VLAN 10 `SERVERS`, L2VNI 10010, L3VNI 50000, `TENANT-A`, RTs `65000:10010`/`65000:50000`) is used by Nokia, Dell and EXOS (now on 10010) and by the IPAM plan: `genVNIs` returns the real L2 + L3 VNI, a DC `genVLANs` returns the real tenant VLAN, the fictional overlay block is gone, and the prefix export no longer invents a tenant prefix the configs leave `<CHANGE-ME>`. EXOS leaf gains `create vlan SERVERS tag 10` with its host ports. New cross-vendor test: every fabric vendor's leaves run `TENANT_OVERLAY.l2vni` and the IPAM plan lists exactly that overlay; 4 existing tests encoded the fiction and were rewritten; reverting trips 5 | [x] | `lib/configgen.ts` `TENANT_OVERLAY` + Nokia/Dell/EXOS, `lib/ipam.ts` `genVNIs`/`genVLANs`/`genIPBlocks`; `overlay-consistency.test.ts` 14→15, `ipam.test.ts`; 1626 tests, tsc + build green |
| AN7 | **One campus VLAN plan across vendors — and the non-Cisco FHRP pairs could never form** — every campus generator invented its own VLANs (Cisco 10/20/99, Arista and Juniper 100/200/300/400/999, Aruba 10 *MANAGEMENT* / 20 DATA, Fortinet 10/20/30/999) while `genVLANs('campus')` declared another list (10 MGMT, 20 CORP-DATA, 21, 30, 40, 50, 60, 99) that matched none of them. Unifying them surfaced worse: **Arista, Juniper and Fortinet distribution switches each addressed their SVIs out of their own subnet** (`10.100.<idx>.1/24`, `10.<10+idx>.x`) behind a VIP of `10.100.0.1` — the pair shared no subnet, so VRRP could never form and the VIP was off-link on the second switch; Fortinet access switches defaulted to a gateway nothing owned; Arista and Juniper used router-ids in **10.254.x, the VTEP / vPC VIP block**, on access switches too; Fortinet's router-id came from the *spine* loopback range; Aruba addressed user VLANs out of the fabric TENANT block. New exported `CAMPUS_VLANS` (data 10, voice 20 gated on the voice app type, mgmt/native 99 in `10.255.99.0/24` with FHRP VIP `.254`) + `campusMgmtIp()` (tier-scoped, access after distribution — AF3), used by all five campus generators and by `genVLANs('campus')`. Each distribution pair now shares the mgmt subnet and VIP; user-VLAN SVIs are `<CHANGE-ME-*>` like Cisco's (site subnets are the customer's); router-ids are `10.255.3.x`; access switches get the mgmt SVI and a default to the VIP. Juniper/Arista/Fortinet/Aruba were not tier-scoped (`idx` was the global device index) — now `roleIndex`. **Also a real IPAM row bug**: each firewall was assigned the *fabric* end of its handoff /31 (`.0`, owned by the distribution switch / border leaf) — NetBox would have recorded one address on two devices; now the firewall's own `.1`. The AF3 plan-vs-config test had missed it because it matched comment lines; it now strips comments, accepting only a Firepower's structured FMC-manifest `ip=` entry. New `campus-vlan-plan.test.ts` (22): plan == constant; every switch of 5 vendors creates exactly the planned VLANs; distribution pairs share the mgmt subnet and VIP with distinct addresses; switches carry the IPAM rows' addresses; no VTEP-block or per-switch-/16 address; mutation guard. Reverting trips 16 + 2 | [x] | `lib/configgen.ts` `CAMPUS_VLANS`/`campusMgmtIp`/Arista+Juniper+Fortinet+Aruba campus/FTD manifest, `lib/ipam.ts`; `campus-vlan-plan.test.ts` (22), `ipam-truth.test.ts`; 1648 tests, tsc + build green |
| AN8 | **Firewall handoffs configured at both ends** — measured every campus and DC vendor: only Cisco distribution configured the campus handoff (Arista, Juniper, Fortinet, Aruba left the cabled ports bare), and of the firewalls only the FTD manifest named its side — **PAN-OS and FortiGate kept a single placeholder inside interface**, so every /31 the fabric configured pointed at an address nothing held, in campus *and* DC. Distribution side: Juniper (`xe-` /31 + OSPF p2p + static default + `ORIGINATE-DEFAULT` export), Arista (routed port + OSPF network + `default-information originate`), FortiSwitch (transit VLAN 3900+n with an SVI /31 — FortiSwitch routes on SVIs), Aruba (routed `1/1/N` in OSPF + originate), each taking the top of the host block and shrinking the downlink range to match. Firewall side: new exported `firewallHandoffs(fw, allDevices, useCase)` reads each peer's own `fwHandoffPlan`, so the two ends cannot disagree even when a peer drops a port; `firewallInsideNets(useCase)` gives the return routes. PAN-OS gets one routed inside interface per handoff, the INSIDE zone over all of them, return routes + ECMP, and — a latent bug — `virtual-router default interface [...]`, without which no interface forwarded at all; FortiGate gets one port per handoff in an `INSIDE` zone that the policies now name; FTD refactored onto the helper. Also fixed while reading SKU data: AN7's Arista distribution downlink `Ethernet1-46` overran the 24-port CCS-750-24, and the FortiSwitch T1024E core uplink was `port49` on a 24+4-port box (now `port25`, derived). New `firewall-handoff.test.ts` (16): both ends present for 10 campus/DC vendor designs, every campus distribution configures a handoff per firewall, mutation guard; reverting trips 11 | [x] | `lib/configgen.ts` `firewallHandoffs`/`firewallInsideNets`/`FirewallHandoff` + Juniper/Arista/Fortinet/Aruba campus + PAN-OS/FortiGate/FTD; `firewall-handoff.test.ts` (16); 1664 tests, tsc + build green |
| AN10 | **Firewall pairs are HA clusters, checked against each vendor's manual — and three of four vendors had no HA at all** — scoped as "does the SRX cluster fit the per-firewall /31", measured first across every firewall vendor. Only the **SRX** had any HA configuration; the **PAN-OS** HA block was commented out and used a command path that does not exist (`set high-availability …` — the real hierarchy is `set deviceconfig high-availability`); **FortiGate** and **FTD** had none. Each unit held its own routed /31 on every switch and the switch ECMP'd its default across both — two firewalls sharing no session state, so return traffic hashed onto the other unit was dropped. Every vendor's documentation describes the same model: one active/passive cluster whose data-plane address **floats** to the active unit (SRX reth, PAN-OS HA config sync, FortiGate FGCP virtual MAC, FTD failover with a standby address). A floating address cannot sit on two routed /31 ports, so the handoff is now **one transit VLAN per switch × cluster** (`FW_TRANSIT_VLAN_BASE` 3900+, unique per switch) with **both units' ports as access ports** and the switch routing on an **SVI** — which also satisfies Juniper's rule that each node's reth members must land on a *separate* switch LAG, never one bundle across nodes. Addressing is a **/29** per segment in `10.98.0.0/16` (switch `.1`, floating `.2`, FTD standby `.3` — FTD failover needs a standby address to monitor an interface, which a /31 cannot hold), and HA control/sync links get `/30`s in a newly declared `10.97.0.0/16`. All **14** switch-side renderers (NX-OS, EOS, Junos QFX/EX, IOS-XE, FortiSwitch, OS10, AOS-CX ×2, Cumulus, EXOS ×2, SR Linux, Arista campus) and all 4 firewall generators converted. **The SRX manual check found a hardware defect**: the generator put `reth0/1/2` on `xe-0/0/0`, `xe-0/0/1` and `xe-0/0/3` — on the SRX4600 those are the **dedicated chassis-cluster control (xe-0/0/0-1) and fabric (xe-0/0/2-3) ports** — and the SRX1500 has no `xe-0/0/0` at all (its 10G ports are `xe-0/0/16-19`). New per-model `SRX_PROFILES` (SRX4600 data on FPC 1 `xe-1/0/x`, fabric `xe-0/0/2-3`; SRX1500 data `xe-0/0/16-19`, fabric `ge-0/0/1`), the SRX4600 renumbering constant 7 (previously a placeholder), `groups node0/node1` + `apply-groups "${node}"` per Juniper's node-specific configuration guidance, interface monitoring, preempt and a correct `reth-count`. PAN-OS gets real HA (`group-id`, `peer-ip` = the other unit's HA1, `passive-link-state auto`, lower `device-priority` on the first unit, link monitoring, HA1 `ha1-a`/backup `ha1-b`/HA2 `hsci` on the PA-5200/3200 dedicated ports); FortiGate gets FGCP (`group-id`/`group-name`/`mode a-p`/`hbdev`/`session-pickup`/`override disable`/priority/monitor, plus the HA reserved management interface so the per-unit `mgmt` address is not overwritten by config sync); FTD gets an FMC HA section (primary/secondary, failover link, standby address per interface). IPAM: transit VLANs are declared per design (`genVLANs(useCase, devices)`) and the firewall row records the floating address. LLD shows the SVI and both member ports. The hostname fact accepts `set groups nodeN system host-name` (it false-flagged the SRX). 9 rewritten tests (they asserted the per-unit /31) + 24 new in `firewall-handoff.test.ts` (both units carry HA and identical addresses; one VLAN/SVI/next-hop per switch for 13 designs, no /31 toward a firewall; PAN-OS HA1 peer symmetry and election; FortiGate group match; SRX4600 never on HA ports and both nodes identical). Mutations: per-unit addressing trips 20, dropping HA trips 5, SRX back on HA ports trips 2. Syntax not verifiable offline is recorded in AM8 | [x] | `lib/configgen.ts` `firewallClusters`/`clusterOf`/`fwHandoffPlan`/`fwHandoffSegments`/`firewallTransitPlan`/`firewallInsideIf`/`fwHaLinkIp`/`SRX_PROFILES`/`paloAltoHaBlock`/`fortiGateHaBlock` + 14 renderers + 4 firewall generators, `lib/ipam.ts`, `lib/config-facts.ts`; `firewall-handoff.test.ts` 16→40; 1772 tests, tsc + build green |
| AN12 | **FortiSwitch distribution had an OSPF router-id no interface carried** — found by a fresh validator sweep (7 use cases × 10 vendors), which was otherwise clean except for the NVIDIA overlay (AN11). `fortinetCampusConfig` set `router-id 10.255.3.x` but created no interface holding it, so the router-id was unreachable and the switch had no stable address for management services or troubleshooting — V-12 flagged it. Added a `loopback0` (`set type loopback`, the router-id /32) advertised in OSPF. New per-vendor V-12 check across the 6 campus vendors in `campus-vlan-plan.test.ts`; reverting trips it | [x] | `lib/configgen.ts` `fortinetCampusConfig`; `campus-vlan-plan.test.ts` 26→32 |
| AN11 | **NVIDIA DC fabric had no VXLAN/EVPN overlay** — same sweep as AN12: `nvidiaSpectrumConfig` was pure eBGP L3 (Y6, RFC 7938) for every use case, so a `dc` or `multisite` design on NVIDIA had no tenant VLAN, no VNI 10010 and no anycast gateway, while every other fabric vendor runs `TENANT_OVERLAY` and the IPAM export declared it. DC/multisite now get NVUE EVPN: `l2vpn-evpn` on every fabric session (spine and leaf); on leaves `nv set evpn`/`nve vxlan` sourced from the loopback, `bridge domain br_default vlan 10 vni 10010`, **explicit** route-targets (`65000:10010`, plus the `65100` DCI RT in multisite — FRR's auto RT is ASN:VNI and each leaf pair has its own ASN, the AN5 defect), `vrf TENANT-A evpn vni 50000` with import/export RTs, a VRR anycast gateway, and server ports bridged into VLAN 10. GPU fabrics stay pure L3 — and V-08 stops warning about it: a GPU design with BGP and no overlay is now `info` ("pure L3 eBGP GPU fabric, RFC 7938"), while one with neither still warns. Building it surfaced one wrong first attempt: an explicit VRF router-id duplicated the global one and V-02 caught it, so the VRF inherits both router-id and ASN. A Z3b test that read the host range from the GPU-style routed-port line was widened to accept either host-port form. NVIDIA enrolled in `overlay-consistency.test.ts`; 3 V-08 tests; reverting trips 2. NVUE EVPN route-target syntax recorded in AM8 as unverified | [x] | `lib/configgen.ts` `nvidiaSpectrumConfig` + dispatch, `lib/config-validator.ts` V-08; `overlay-consistency.test.ts`, `config-validator.test.ts` 67→70; 1681 tests, tsc + build green |
| AN9 | **Extreme EXOS campus: distribution was a fabric leaf** — `extremeExosConfig` treated every non-spine, non-access device as a leaf, so a campus distribution switch got eBGP, a VXLAN local-endpoint, the `SERVERS` tenant VLAN and a VNI, while its access switches carried `Data 20` / `Voice 30` which the distribution never trunked — no gateway, no path, and the design's firewall handoff (AN8) unconfigured on this vendor. New `extremeCampusConfig` on the `CAMPUS_VLANS` plan: distribution gets downlink trunks (data/voice tagged, mgmt native), an LACP peer-link to its pair (`enable sharing … lacp`), SVIs + VRRP with the mgmt VIP `.254`, a `10.255.3.x` loopback, a routed core uplink, the AN8 firewall handoff, OSPF over all of it, and STP root priority; access gets edge ports + PoE, split uplinks to the pair and the mgmt SVI with a default to the VIP. The shared management block moved to `exosMgmtBlock(dev)` so fabric and campus cannot drift, and the fabric generator's now-unreachable access branch was deleted. Extreme enrolled in `campus-vlan-plan.test.ts` and `firewall-handoff.test.ts`; reverting trips 5 | [x] | `lib/configgen.ts` `extremeCampusConfig`/`exosMgmtBlock`/`extremeExosConfig`; 1670 tests, tsc + build green |

### AO. LLD truth (sourced 2026-10-01)

> Measured with the same method as AF3, against the Low-Level Design rather
> than the IPAM export: across all 8 use cases **177 of 181** LLD interface
> addresses appeared in **no** generated config, and in 5 of 8 use cases not one
> LLD node was a BOM device. The LLD is the document engineers cable and
> address from, so it was describing a different network than the configs.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AO1 | **DC LLD drawn from the design, through the config allocators** — `buildDCLLD` ignored the BOM (`_devices`) and drew a fixed three-tier enterprise topology (internet, firewall pair, routers, an F5 pair, web/app/DB servers): a spine-leaf design's LLD showed **no spine or leaf**, and none of its 23 addresses was in any config (it even carried a malformed `10.21.10/30`). New exported `fabricInterfaceView(dev, allDevices, useCase)` in `configgen.ts` returns a device's loopback, fabric /31s and firewall handoffs from the **same** allocators the generators use (`roleIp`, `closFabricLinks`, `fwHandoffPlan`, `firewallHandoffs`), with exact interface names for NX-OS, EOS and Cumulus (`swpN`) and the port number elsewhere. The DC LLD now draws the BOM's firewalls, spines (up to 4) and leaves (first pair + border pair) with those interfaces, one link per real fabric /31 and per firewall handoff, and says when it is showing a subset. Two honest exceptions surfaced by the measurement and shown as such rather than invented: NVIDIA Cumulus fabric links are BGP-unnumbered (`unnumbered`, no /31), and a Juniper SRX pair is one chassis cluster whose real interface is `reth1.0` with a placeholder (AN10). New `lld-truth.test.ts` (34) across 10 vendors: every node is a BOM device, every shown address is in that device's own config, NX-OS/EOS/Cumulus interface names exist in the config, every spine-leaf link is a real uplink, mutation guard; reverting trips 30 | [x] | `lib/configgen.ts` `fabricInterfaceView`/`FabricInterfaceView`, `components/LLDTopologyDiagram.tsx` `buildDCLLD`/`buildLLDTopology` (exported); `lld-truth.test.ts` (34) |
| AO2 | **GPU LLD drawn from the design** — `buildGPULLD` used the BOM's spine/leaf hostnames but invented an OOB switch, four DGX A100 servers and a NetApp storage pair, none in the BOM, and 13 of its 19 addresses were in no config. It now reuses the AO1 design-driven core and adds the BOM's own GPU servers as the host tier (routed `<CHANGE-ME-host-p2p>/31` on Cumulus, tenant VLAN access elsewhere). Fixed in the shared core while doing it: a **pure-L3 NVIDIA GPU fabric was captioned "VXLAN · VLAN 10 ↔ VNI 10010" and "EVPN route exchange"** — false there (Y6/AN11) — now captioned eBGP unnumbered/ECMP; and the empty PERIMETER band is dropped from designs with no firewall. `lld-truth.test.ts` +6 (5 GPU vendors: only BOM devices, only config addresses, GPU servers present; NVIDIA pure-L3 has no VXLAN/EVPN/VNI caption); reverting trips all 6 | [x] | `components/LLDTopologyDiagram.tsx` `buildGPULLD`/`buildDCLLD`; `lld-truth.test.ts` 34→40; 1721 tests, tsc + build green |
| AO3 | **Campus LLD drawn from the design** — `buildCampusLLD` drew a campus **core pair and two WAN routers** the campus BOM does not contain (a campus BOM is distribution + access + firewall), and none of its 23 addresses was in any config. It now draws the BOM's firewalls, distribution (up to 4) and access (up to 4) switches. `fabricInterfaceView` gains the campus tiers from the campus allocators: distribution `Loopback0` (`10.255.3.x`), the `Vlan99` management SVI via `campusMgmtIp` (AN7) and the firewall handoff /31s (AN8); access the management SVI. Links follow the configs: firewall handoffs read from the distribution side's own plan, and access `UPLINK-1`/`UPLINK-2` to the first distribution pair, as the access configs describe them. **Two D2 tests encoded the defect** — they asserted that a missing tier was filled with Cisco placeholder hardware (`C9500-48Y4C`, `C9300-48P`), i.e. that the LLD draws devices the design lacks; rewritten to assert it does not. `lld-truth.test.ts` +6 (6 campus vendors: only BOM devices, only config addresses, distribution and access tiers present); reverting trips 8 | [x] | `lib/configgen.ts` `fabricInterfaceView` (campus tiers), `components/LLDTopologyDiagram.tsx` `buildCampusLLD`; `lld-truth.test.ts` 40→46, `LLDTopologyDiagram.test.tsx` (2 rewritten); 1727 tests, tsc + build green |
| AO4 | **WAN, multisite, multicloud, Aviatrix and O-RAN LLDs drawn from the design — and four identity bugs found doing it** — all five builders drew fixed topologies (SP backbone, branch CPEs, `DC-SPINE-01`, AWS/Azure/GCP VPCs, `O-CU-01`): not one node was a BOM device and **106 of 108** addresses were in no config. One generic `buildTieredLLD` replaces ~600 lines of five hand-drawn builders: a row per tier present in the BOM, every node a BOM device, every address from `fabricInterfaceView` — now extended to wan-edge (SD-WAN system-ip / WAN / LAN / guest via a new shared `sdwanAddressing`, which the config now also uses, so the two cannot drift) and every O-RAN tier (CU/DU F1, DU/RU eCPRI, RU M-plane, fronthaul mgmt SVI, midhaul loopback). A link is drawn only where the design has one: a peer the config names (fabric /31, handoff, DU→home CU F1, RU→served DU), a tier pair the BOM cables (new exported `LAYER_ADJACENCY`, so the diagram and the cable schedule agree), or a declared overlay (cloud transit IPsec). Cloud gateways are shown as BOM devices with no invented addresses — they are Terraform-provisioned. **Measuring the configs to build the view found four identity bugs**: (1) **Juniper MX WAN loopbacks were `10.253.1.<globalIdx+1>` — the MLAG/vPC peering pool** — with a global index, so a multisite design numbered its first WAN router `.17`, and the BGP local-as `65100+idx` started on `DCI_RT_ASN`; (2) **IOS-XR** loopbacks used the global index too (`10.255.10.x`) and **IOS-XE** WAN edges left loopback and router-id as placeholders — all three now share a tier-scoped `wanLoopbackIp` (`10.255.4.x`, `RoleSlot.WanLoopback`, declared in `ADDRESS_PLAN`), ASN `65200+tier`; (3) **PTP grandmaster `priority2` was `128 + globalIdx`**, which in a large O-RAN design exceeds PTP's 0–255 range, so the clock rejects it — tier-scoped and clamped; (4) the midhaul SR `prefix-sid` index and UPF `upf-id` came from the global index (Z5 class). Three D2/D4 tests asserted invented hardware (an N9K fallback fabric, AWS VPCs, Aviatrix gateways) and were rewritten to assert none is drawn. `lld-truth.test.ts` +19 (5 use cases × 3 vendors: BOM-only nodes, config-only addresses, design tiers present; F1 links match each DU's configured home CU; Juniper WAN loopbacks unique/tier-scoped/outside 10.253; IOS-XE real loopback; PTP priority2 ≤ 255 at 4096 endpoints); reverting the LLD trips 16, the configgen 5 | [x] | `components/LLDTopologyDiagram.tsx` `buildTieredLLD`, `lib/configgen.ts` `fabricInterfaceView`/`sdwanAddressing`/`wanLoopbackIp`/juniper+XR+XE WAN/O-RAN core+timing+midhaul, `lib/bom.ts` `LAYER_ADJACENCY`; `lld-truth.test.ts` 46→65; 1748 tests, tsc + build green |

### AP. Physical-layer truth (sourced 2026-10-03)

> Measured the NetBox DCIM export (devices / interfaces / cables) the way AF3
> measured IPAM and AO measured the LLD: do the interfaces it sends to NetBox
> exist in the configs? On a DC design **0** DCIM interface names existed in
> the configs for seven of eight fabric vendors, and **0** for every campus
> vendor — `expandCablePlan` named every port `Ethernet1/N` sequentially.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AP1 | **The NetBox cable plant lands on the interfaces the configs configure** — new exported `fabricPort(dev, role, ifIndex)` in `configgen.ts` is now the ONE place a fabric port's number and name are decided, and all 8 fabric renderers (NX-OS, EOS, Junos, SR Linux, Cumulus, OS10, AOS-CX, EXOS) plus `fabricInterfaceView` call it instead of their own `portBase + ifIndex + 1` arithmetic; `fwHandoffPlan` now computes each firewall-facing port's interface name (`handoffPortName`) and all 14 switch renderers print it. Proved behaviour-preserving with a byte snapshot: **0 of 8,874** generated configs changed across 7 use cases × 10 vendors. New exported `physicalPortMap(allDevices, useCase)` lists every cable whose two interfaces the configs configure — spine↔leaf links paired by their shared /31, firewall↔border-leaf/distribution handoffs (switch port from `fwHandoffPlan`, firewall port from new `firewallMemberPort`, which names an SRX cluster's node-1 member as the cluster renumbers it) — and `expandCablePlan(devices, cabling, useCase)` lands cables on it. **Found a second, older defect doing it**: the firewall→leaf runs still walked EVERY leaf (the AG2 note said they had been moved to the border leaves; the generic cross-product still applied), so the four firewall cables landed on the first leaves in the list, not the border leaves the configs wire. Where the configs define the pairing for a tier pair the export now uses exactly those device pairs. Ports the config engine does not assign get a vendor-style name that never collides with a configured one, and the interface CSV gains a `description` column saying which ports are configured and which need confirming on site. Result: DC fabric + firewall cables 100% config-mapped for all 8 fabric vendors (Juniper DC 92/92 interfaces in config). New `dcim-truth.test.ts` (21): every spine-leaf and firewall cable is mapped and both interfaces exist in that device's config, each spine-leaf cable joins the two ends of one /31, firewall cables land only on border leaves, no interface is used twice, the CSV labels mapped vs unconfirmed; reverting the export trips 18 | [x] | `lib/configgen.ts` `fabricPort`/`handoffPortName`/`firewallMemberPort`/`physicalPortMap`/`PortPair` + 8 fabric and 14 handoff renderers; `lib/netbox-dcim.ts` `expandCablePlan`/`toNetBoxInterfaceCsv`/`buildNetBoxDcimExport(…, useCase)`; `Step4NetworkDesign.tsx`; `dcim-truth.test.ts` (21); 1798 tests, tsc + build green |
| AP2 | **Peer-link cables are billed only where a config builds a peer-link** — measured which leaf / distribution configs build one: **DC leaves** — NX-OS vPC and EOS MLAG only (Juniper multihomes with EVPN ESI-LAG; Nokia, NVIDIA, Dell, Extreme and Aruba leaves build none); **campus distribution** — IOS-XE and EXOS only (Arista, Juniper, Aruba and FortiSwitch run VRRP with split access uplinks). The BOM billed two peer-link cables per pair for **every** vendor regardless, so a Juniper or Nokia DC design quoted 14 leaf↔leaf cables its configs never use (EVPN multihoming has no peer-link by design). New exported `peerLinkPorts(dev)` is the one decision: it returns the two member interfaces for NX-OS/EOS leaves and IOS-XE/EXOS distribution and `[]` otherwise; the four renderers now take their member ports from it (byte snapshot: **0 of 8,874** configs changed), `buildCabling` bills a peer-link only where it is non-empty, and `physicalPortMap` adds peer-link pairs (member *i* ↔ member *i*) so the DCIM export lands them on the configured members. 15 new tests in `dcim-truth.test.ts`: for 14 vendor × tier designs, peer-link cables exist exactly where the configs build a peer-link, each lands on configured members, and Junos/SR Linux leaves get none; reverting the BOM change trips 11 | [x] | `lib/configgen.ts` `peerLinkPorts` + NX-OS/EOS leaf, IOS-XE/EXOS campus renderers, `physicalPortMap`; `lib/bom.ts` `buildCabling`; `dcim-truth.test.ts` 21→36; 1813 tests, tsc + build green |
| AP5 | **Every DC leaf pair now multihomes servers, using each vendor's documented method** — AP2's measurement listed Dell, Extreme and Aruba leaf pairs as configuring no pair link; checking every fabric vendor found **Nokia SR Linux and NVIDIA Cumulus had none either** (AP2's note said SR Linux used EVPN ESI — its configs contained no Ethernet segment). Five of eight fabric vendors shared a pair ASN and nothing else, so a dual-homed server had no multihoming. User decision (2026-10-05): ESI was first chosen for all of them, but vendor documentation confirmed it only for Aruba — Dell's ESI docs are for its separate Enterprise SONiC OS (OS10 pairs leaves with VLT), and Extreme's EVPN examples use MLAG with a shared VTEP address — so the user chose **per-vendor methods**. New exported `leafPairPlan(dev, idx, allDevices)` (tier-scoped pair id → shared VTEP VIP `10.254.1.x`, backup /31 in `10.253.1.x`, a locally administered LACP MAC `02:00:00:00:xx:xx`, a type-0 ESI) so both members compute the same values. **Dell OS10 VLT**: `vlt-domain`, `discovery-interface` on the two ports below the uplinks, `peer-routing`, primary-priority, `vlt-mac`, a shared VTEP on `loopback 1` (Dell's guide requires both VLT peers to source VXLAN from the same address), iBGP to the peer on `vlan3999` across the VLTi, and a `vlt-port-channel` server LAG. **Extreme EXOS MLAG**: ISC LAG + VLAN with a /31, `create mlag peer`, shared `lacp-mac`, a shared LTEP loopback as the `local-endpoint`, the tenant VLAN carried on the ISC, iBGP to the peer, and an `enable mlag port` server LAG. **HPE Aruba**: `interface lag 1` with `evpn-ethernet-segment esi type-0 …` (AOS-CX allows ESI only on an L2 LAG without ISL). **Nokia SR Linux**: LACP `lag1` with a shared `system-id-mac` and a `system network-instance protocols evpn ethernet-segments` all-active ES. **NVIDIA Cumulus** (EVPN fabrics only — the GPU fabric routes to the host): `nv set evpn multihoming enable on`, a bond with a shared segment MAC (NVIDIA's reserved `44:38:39:ff:xx:xx`) + local-id, and uplink tracking. In each case the server LAG member is the last port of the host block. Dell and Extreme now build a peer-link, so `peerLinkPorts` returns their members and the BOM bills two leaf↔leaf cables per pair automatically (AP2), landed on configured ports in the DCIM export. Config snapshot: only the 136 leaf configs of these five vendors changed (9,504 compared). Syntax not verifiable here is recorded in AM8 (13)–(16). 16 new tests in `leaf-multihoming.test.ts` (all 8 vendors configure multihoming; pair members share one identity and pairs differ; Dell/Extreme VXLAN source + iBGP mirror; NVIDIA GPU carries no ES); 2 AM3 tests updated to the shared VTEP; the AP2 test learns OS10's `discovery-interface`. Reverting trips 12 | [x] | `lib/configgen.ts` `leafPairPlan`/`LeafPairPlan`/`peerLinkPorts` + `dellOs10SwitchConfig`/`extremeExosConfig`/`arubaFabricConfig`/`nokiaSrLinuxConfig`/`nvidiaSpectrumConfig`; `leaf-multihoming.test.ts` (16); 1855 tests, tsc + build green |
| AP3 | **Campus access↔distribution cables land on configured ports — and three access generators were wrong underneath** — mapping the 24 unmapped runs per campus design required knowing each access switch's uplinks, which surfaced real defects: (1) **Arista access uplinked on `Ethernet47/48`** and **Juniper access on `ge-0/0/46-47`** — 1G RJ45 host ports on the 720XP-48Y6 and EX4400-48T — while the BOM billed 25G optics for those runs (an SFP28 optic does not seat in an RJ45 port; the Z4 class). The 720XP-48Y6 has six 25G SFP28 uplinks after its 48 RJ45 ports (`Ethernet49/50`); the EX4400's 4×25G extension module sits in PIC 2 (`et-0/2/0-1`, recorded in AM8); both access ranges now cover all 48 host ports. (2) **The FortiSwitch campus config was a stub**: the distribution configured only `port1` as a downlink trunk, and each access switch had ONE uplink although the design and BOM give it one to each distribution member — now every downlink, both split uplinks and all 48 edge ports (FortiSwitchOS has no interface range, so each is listed). New exported `campusAccessUplinks(dev)`, `campusDownlinkPort(dev, n)` and `campusDownlinkMax(dev, allDevices)` are the single source for those ports, used by the renderers and by `physicalPortMap`, which now lands access switch *i* on downlink *i+1* of distribution A01 (UPLINK-1) and A02 (UPLINK-2). Campus cable plants are now fully config-mapped for every campus vendor. 14 new tests in `dcim-truth.test.ts`; reverting the generator trips 11 | [x] | `lib/configgen.ts` `campusAccessUplinks`/`campusDownlinkPort`/`campusDownlinkMax` + Cisco/Arista/Juniper/FortiSwitch campus renderers, `physicalPortMap`; `dcim-truth.test.ts` 36→50; 1827 tests, tsc + build green |
| AP4 | **Leaf↔server cables land on the leaf host ports the configs configure — and the Juniper leaf configured one** — every one of the 256 leaf→GPU-server runs in a GPU design's NetBox export was unmapped, named by a sequential counter. New exported `hostPortPlan(allDevices)` (in `physicalPortMap`, kind `host`) runs NIC *r* of server *s* as run *k = s·nics + r*, round-robin across the leaves, so a server's NICs land on consecutive leaves (both members of a pair — no single-homed server) and each leaf fills its host block from port 1; a border leaf's block stops short of its firewall ports. Ports are named by new `leafHostPort(dev, n)` (the same naming as the firewall handoff, which takes the top of the same block). `leafHostPortMax` is exported and the BOM's host-cable supply now uses it, so the billed quantity and the mapped plan agree. A server end carries `unconfigured` — servers get no generated config, so their NIC is never reported as configured (`PortEnd` type). **Measuring it found a Juniper defect**: the leaf configured ONE host port (`xe-0/0/0`) and a `# … repeat for each port xe-0/0/1 .. xe-0/0/47` comment, a range that also ran over its own ESI-LAG member and the border leaf's firewall ports. Now a real `interface-range SERVER-ACCESS member-range` over the host block, with the ESI member on the block's last port. Byte snapshot: only the 42 Juniper leaf configs changed (9,504 compared). 12 new tests in `dcim-truth.test.ts` (range-aware for each dialect); reverting the plan trips 5, the Juniper fix 1 | [x] | `lib/configgen.ts` `hostPortPlan`/`leafHostPort`/`PortEnd`/`leafHostPortMax`/`fwHandoffPlan` (exported) + `juniperLeafConfig`; `lib/bom.ts` `buildCabling`; `lib/netbox-dcim.ts`; `dcim-truth.test.ts` 50→62; 1839 tests, tsc + build green |

### AQ. Diagram truth, driven by the wizard inputs (user request, 2026-10-05)

> "Improve HLD, rack diagram and LLD more based on input selection." Measured
> first, the way AO measured the LLD. **The HLD was a fixed reference
> architecture**: 0 of 25 DC HLD nodes were BOM devices (two WAN routers, four
> firewalls including a hardcoded Cisco FPR-4150, a DGX A100), 87 of 100
> addresses appeared in no config, spine↔leaf was a 25G full mesh with
> invented `/31`s, and the firewalls were cabled to the spines — contradicting
> Z3. Campus drew a core pair the BOM does not contain; WAN drew MPLS PE/CPE
> routers on an SD-WAN design; captions claimed "ISIS underlay" for fabrics
> whose configs run eBGP. The **rack** cable schedule was the pre-AG2 full
> mesh with `100G uplink` placeholder ports, and the rack layout put both
> members of every HA pair side by side in one rack. And all three diagrams
> received almost none of the wizard input: the LLD and rack got only the
> device list and site code.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AQ1 | **HLD drawn from the design** — measured across 7 use cases × 6 vendors: **0 of 25** DC HLD nodes were BOM devices and 87 of 100 addresses appeared in no config; campus 0/25 and 61/61; WAN 0/11 and 29/29; O-RAN 0/18 and 35/36. The five fixed builders (~900 lines) are replaced by one `buildDesignTopology(devices, useCase, sc, configs?, selection?)`: a row per tier the BOM contains (`HLD_ROWS`, capped per tier, the subtitle saying "showing N of M"; leaves show the first pairs plus the border pair), every node a BOM device with its loopback from `fabricInterfaceView` and its ASN read from its own config (`configAsn`), links from `physicalPortMap` grouped per device pair with real interface names, the /31 or handoff address, and the BOM cabling speed (`N×100G`), plus the firewall HA control link, `LAYER_ADJACENCY` fallbacks for tier pairs with no configured port (multisite DCI, O-RAN cascade) and the cloud transit overlay. **Captions are read from the generated configs, never the store selection**: `fabricCaption` / `transportCaption` over the config facts give "IS-IS underlay · VXLAN/EVPN overlay" (Cisco/Juniper/Arista), "eBGP underlay" (Dell/Aruba), "eBGP unnumbered (RFC 7938) · pure L3 fabric · RoCEv2 lossless" (NVIDIA GPU), "OSPF · HSRP" vs "OSPF · VRRP first hop" (Cisco vs other campus), "SD-WAN overlay (OMP · IPsec)", "IS-IS + Segment Routing · PTP timing" (O-RAN); the selection appears only when no device has a config, labelled "(selected)". Node feature chips (`nodeFeatures`) and the detail panel's pairing / first-hop lines are read from each device's config too: the panel said "vPC/MLAG Pair" and "HSRP VIP (Vlan10/DATA)" for every vendor and now names the construct the config builds (`pairTech`: vPC, MLAG, VLT, EVPN ESI; `fhrpLabel`: the VRRP/HSRP VIP on Vlan99). Packet flows are built only through nodes that exist; the north–south flow follows the configured handoff (firewall → border leaf → spine → leaf). An empty design shows an empty state instead of an invented topology. Rendered and inspected (DC, campus, GPU, O-RAN): two layout fixes from that — loopbacks printed `/32/32` (the renderer appended a prefix the view already carried) and right-edge tier labels were clipped by the viewBox. **Surfaced while doing it**: the Dell and NVIDIA *DC* configs apply RoCE lossless QoS on a general-purpose fabric, which the new caption reports truthfully — recorded as AQ6 rather than changed inside a diagram PR. HLD tests rewritten onto real BOMs (many asserted the invented topology — `LEAF-001`, `DIST-SW-01`, PA-5450 fallbacks); 74 tests incl. a 16-design matrix (BOM-only nodes, addresses in the device's own config, only BOM tiers, cabling speeds, configured ports, firewall → border leaf only, flows through real nodes) and 8 caption cases; 55 fail against the old builder | [x] | `components/HLDTopologyDiagram.tsx` `buildDesignTopology`/`fabricCaption`/`transportCaption`/`nodeFeatures`/`pairTech`/`configAsn` (−518 lines net); `Step2Design.tsx`, `Step4NetworkDesign.tsx`; `HLDTopologyDiagram.test.tsx` 39→74; 1905 tests, tsc + build green |
| AQ2 | **Rack cable schedule is the real cable plan** — `buildCableSchedule` was its own froms×tos full mesh with `100G uplink` / `100G downlink` for every port: the AG2 defect, fixed in the NetBox export but never in this copy, so a 20-device DC listed 280 runs for 74 billed cables with no real interface anywhere. It now reads `expandCablePlan`, the expansion the NetBox DCIM export uses: exactly the billed quantity, on the interfaces the configs configure (AP1–AP4), plus the rack each end sits in (from the rack layout). The table gains From/To Rack columns and colours ports the config engine does not assign amber, with the reason in a tooltip. `RackElevation` takes `useCase`. 6 new tests (one run per billed cable for 4 designs, identical to the DCIM export, no placeholder ports and every fabric end configured, every run has racks); reverting trips 5 | [x] | `components/RackElevation.tsx` `buildCableSchedule`/`CableRun`, `Step4NetworkDesign.tsx`; `rack.test.ts` 20→27 (incl. 1 dup); 1862 tests, tsc + build green |
| AQ3 | **Rack layout honours the redundancy selection** — the dense layout packed by role order, so both firewalls of the HA cluster, both spines, both distribution switches and both WAN edges always sat side by side in one rack: a single rack losing power took out the pair that exists to survive exactly that, whatever the user chose. New `RackLayoutOpts { redundancy }` on `computeRackLayout`; under `dual` every device gets a fault domain (`faultDomain`) and each domain is packed separately, racks interleaved A, B, A, B and marked with `side`. Pair members alternate in the tiers that are redundant for each other (`SPLIT_PAIR_TIERS`: firewall, wan-edge, core, spine, distribution, SD-WAN controllers, O-RAN core/midhaul/timing/CU); a **leaf pair stays together** because it is the top-of-rack pair for the servers in that rack, and pairs alternate instead. GPU compute racks take their leaf pair's domain. The two wizard selections are reconciled by `rackRedundancy(redundancy, redundancyModel)` — Step 2's model wins when set (ha/full → dual, none/basic → single), Step 1's single/dual is the fallback — and Step 4 passes the same value to the rack diagram **and** the NetBox rack export, so the two cannot disagree. Rack headers show the domain. The ToR network racks also gained the power budget the dense layout had (AF2). 8 new tests (no HA pair shares a rack for 4 designs, leaf pairs stay together, the selection changes the layout, budgets hold and every device is placed once, the model-wins mapping); reverting trips 5 | [x] | `components/RackElevation.tsx` `RackLayoutOpts`/`faultDomain`/`rackRedundancy`/`packByDomain`/`packNetwork`, `Step4NetworkDesign.tsx`; `rack.test.ts` 27→35; 1870 tests, tsc + build green |
| AQ5 | **Rack units from the SKU, not the role** — the catalogue had no rack-unit size, so the rack elevation guessed by role (`ruForRole`: every spine 2U) while TCO used a *second* table (`rackUnitsFor`) that disagreed with it. New `Product.rackUnits` / `BOMDevice.rackUnits` set from datasheets on 58 SKUs where the height is unambiguous (Nexus 9336C-FX2 1U — the role guess said 2; SN4600C leaf 2U — it said 1; PA-5260 3U; ASR 9904 6U; FortiGate 2600F 2U …), and `rackUnitsNote` on the five that name a **chassis family** whose height depends on the slot count (Arista 7800R3, Nokia 7250 IXR, Aruba CX 6400, Arista 750, Catalyst 8300) rather than guessing. One exported `deviceRackUnits(dev)` (datasheet first, role default otherwise) now drives both the rack layout — including the ToR compute-rack arithmetic — and `computeTCO`, so the footprint they report cannot disagree. **The consolidation surfaced a real defect**: the elevation's private table defaulted every unknown role to 1U, so an O-RAN design racked **hundreds of mast-mounted radios** that TCO correctly counted as zero; O-RUs are no longer racked, and the PTP grandmaster (a 1RU appliance TCO had counted as zero) now is. The elevation lists models drawn at an assumed height with the reason (`assumedHeights`). The e2e rack invariant now uses `deviceRackUnits` and asserts nothing with zero height is racked. 5 new tests; reverting the datasheet preference trips 2. Not changed: SD-WAN controllers and the UPF keep the role default, since they may be VMs | [x] | `types/index.ts`, `lib/products.ts`, `lib/bom.ts` `deviceRackUnits`/`rackUnitsAssumed`, `components/RackElevation.tsx` `assumedHeights`; `rack.test.ts` 35→40, `e2e-journey.test.ts`; 1920 tests, tsc + build green |
| AQ7 | **Aruba CX 10000 port spec** — found while sourcing AQ5 heights: the catalogue lists the CX 10000 (a spine) as 32×400G, but HPE's datasheet describes the 10000-48Y6C as 48×25G + 6×100G in 1RU. As listed, port math and optics for an Aruba spine are built on hardware that does not exist. Confirm the intended model and correct `ports`/`speed`/`uplinks`, or swap the spine SKU | [ ] | |
| AQ6 | **Lossless QoS follows the inputs, not the vendor** — user decision (2026-10-05): lossless by default only for GPU and AI/HPC networks, not for a DC design unless that option is selected. `generateConfig` had `needsRoce = isGpu \|\| ((Dell EMC \|\| NVIDIA) && useCase === 'dc')`, so every general-purpose Dell or NVIDIA DC fabric got PFC no-drop on priority 3 and RoCE ECN that nothing in the wizard asked for, while the same design on Cisco/Arista/Juniper got none, and an HPC/AI DC on any vendor got no lossless QoS at all. New exported `needsLosslessFabric(useCase, appTypes)`: the GPU use case always, any other design when the `hpc` app type is selected (Step 2 label now reads "HPC / AI (lossless RoCEv2)" so it can be found), every vendor alike. The validator's V-09 takes `appTypes` and uses the same function, so an HPC/AI DC is held to the GPU standard and a plain DC is not checked for it; the backend's `roce_enabled` gains the same `hpc` rule and `DesignState.appTypes`. 17 frontend tests (5 vendors × plain DC has no PFC / HPC DC is fully lossless and passes V-09 / GPU is lossless) + 9 backend; reverting the rule trips 5. **Seen while checking HPC + storage together, not changed**: on Cisco the `system qos` network-qos policy is `PM-PFC-LOSSLESS`, which pauses CoS 3 only, so the storage block's priority-6 class is defined but never paused (same as GPU + storage before this change) — tracked as AQ8 | [x] | `lib/configgen.ts` `needsLosslessFabric`, `lib/config-validator.ts` V-09, `Step2Requirements.tsx`, `Step6Deploy.tsx`, `backend/config_gen.py`, `backend/main.py`; `lossless-by-input.test.ts` (17), `test_lossless_by_input.py` (9); 1937 frontend tests, tsc + build green |
| AQ8 | **Storage and RoCE share one no-drop class, on every fabric port, for every vendor with a lossless generator** — scoped as a Cisco-only fix; reading the output found five defects. (1) Only one network-qos policy can be attached, so with RoCE present the storage priority-6 class did nothing — and its policies (`PM-STORAGE-*`, Arista `PM-STORAGE`) were attached nowhere even on their own. (2) **The storage class was DSCP 48 / CoS 6 — the marking of CNPs, IS-IS and BGP** — so on Juniper the control plane was classified into a pausable queue. NVMe/RoCE *is* RoCEv2, so it now shares DSCP 26 / priority 3 (as in Cisco's "RoCE Storage over NX-OS VXLAN Fabrics"); iSCSI and NVMe/TCP (3260/4420/8009) get DSCP 18, a guaranteed share and ECN, no PFC — marked by ACL on NX-OS/EOS leaves, by the host elsewhere (stated in the config). (3) Storage PFC was on leaves only, never the spines: `needsLosslessFabric` now includes `storage` (backend `roce_enabled` too), so it is lossless end to end on Cisco, Arista, Juniper, NVIDIA, Dell. (4) **PFC never covered the uplinks of a leaf with a dedicated uplink block** (`Ethernet1/1-48` on a 93180YC-FX whose uplinks are 1/49+), so Cisco HPC/GPU leaves were not lossless toward the spine while V-09 passed — new `qosPortMax()`, and V-09 now compares the PFC range with `physicalPortMap`. (5) `feature fcoe` / `fip-snooping` / `vfc1 bind Ethernet1/48` removed (Nexus 9000 FCoE is `feature-set fcoe-npv`, a separate design); decapsulated VXLAN traffic is now classified on `interface nve1`; the standard NX-OS queuing policy uses system queue classes; the Junos classifier gains `import default` + a network-control scheduler (CS6 used to fall to best-effort) and covers host ports. **HPE Aruba** gains a lossless block (HPE's AOS-CX QoS guides). **Nokia's invented one-port PFC block is gone**: the config says lossless QoS is not generated and V-09 fails it, as for Extreme (AQ10). Tests: `lossless-by-input.test.ts` 17→39; reverting the port range trips 7, the rule 14 | [x] | `lib/configgen.ts` `FABRIC_QOS`/`qosPortMax`/`nxosGpuQoS`/`aristaGpuQoS`/`juniperRoceBlock`/`arubaRoceBlock`, `lib/config-validator.ts` `fabricPortsWithoutPfc`, `lib/config-facts.ts`, `lib/design-caption.ts`, `Step2Requirements.tsx`, `backend/config_gen.py`; 1951 frontend + 510 backend tests, tsc + build green |
| AQ9 | **Every tenant segment is stretched, has a gateway, and reaches a server port, on every fabric vendor** — scoped as "storage VLANs 201/202 stop at the leaf"; reading all eight leaf generators found more. One plan now, `overlaySegments(appTypes)` (`SERVERS` 10/10010, plus `STORAGE-ISCSI` 201/10201 and `STORAGE-NVMEOF` 202/10202 when storage is selected), rendered by every vendor with VNI, explicit RT (+ the `65100` DCI RT), anycast gateway in `TENANT-A` and server ports as trunks (server VLAN untagged, storage tagged — every port was access VLAN 10, so **no host could attach to a storage VLAN**, and the storage SVIs sat in the default VRF). Found with it: (1) **Nokia, Dell and Aruba leaves had no tenant gateway and no L3VNI** (X1/Y4 fixed Cisco/Arista only) although the IPAM export and LLD declared both — symmetric IRB added; **Extreme**'s commands could not be confirmed, so its config says the gateway is not generated and the IPAM plan and LLD no longer claim one. (2) **The Nokia fabric could not come up**: leaf ASN `65001+idx` against a per-pair ASN on the spine; IS-IS listed only `system0`; the NET had the wrong length; no `ebgp-default-policy` (SR Linux rejects every eBGP route without one); neighbors joined no group; no `inter-as-vpn` on the spine; VXLAN interfaces were defined inside the network-instance instead of on `tunnel-interface`. (3) **Aruba and NVIDIA leaf pairs multihome with EVPN Ethernet segments (AP5) but shared one ASN**, so eBGP loop prevention dropped the peer's type-1/4 routes and its single-homed hosts — `evpnMhLeafAsn`, one ASN per leaf where there is no peer-link. (4) **NVIDIA's firewall default was in the default VRF**, the servers in `TENANT-A`. (5) **Arista tenant VLANs were in trunk group `MLAG_PEER`** (added by Z1/A3-2 on a wrong reading: EOS prunes a VLAN that *has* a group). (6) Juniper DC used one shared RT, not the per-VNI RTs the plan exports. A pure-L3 NVIDIA GPU fabric exports no VLAN/VNI. LLD: leaf boxes show every overlay line, zone captions wrap clear of the title. AN4 never covered Nokia, which is how (2) survived; it does now. New `overlay-segments.test.ts` (44); five reverts trip 1–8 each | [x] | `lib/configgen.ts` `overlaySegments`/`fabricOverlay`/`evpnMhLeafAsn` + 8 leaf generators, Nokia spine; `lib/ipam.ts`, `lib/design-caption.ts` `overlayLines`, `LLDTopologyDiagram.tsx`; 1996 tests, tsc + build green |
| AQ11 | **Step 4's Routing, Physical Links, Mermaid and route tables were hand-written, not the design** — `genRoutingData` listed `CORE-01`, `GPU-SPINE-01`, AS 65010, OSPF stub areas and "VNI 100000+", chosen from the Step 2 selection; `genPhysicalLinks` was a second cabling plan (firewalls on the **spines**, `Eth1/49` ports, 3 m SR4 on every run, invented server names) that contradicted the Rack tab beside it; `genMermaidDiagram` drew a full spine-leaf mesh; `genRoutePropagation` cited `10.100.0.x` next hops and "L3VNI 999000"; the design summary printed the selected underlay, and campus user-VLAN VIPs were invented. New `lib/routing-design.ts` (`bgpSessions` for every generated dialect, `routingDesign`, `routePropagation`) reads ASNs, peers, address families, timers, protocols and OSPF areas from the generated configs; new `lib/plant-view.ts` (`physicalLinkRows`, `mermaidDiagram`) uses `expandCablePlan`, the plan the rack schedule and NetBox export use, with the billed optic per run. The pair table names the real construct (vPC / MLAG / VLT / EVPN ESI), VIPs say HSRP or VRRP, DCI route-targets cover the storage segments. The LLD CSV export carries the same rows. ~330 lines of fiction deleted. New `routing-design.test.ts` (26); three reverts each fail | [x] | `lib/routing-design.ts`, `lib/plant-view.ts` (new), `Step4NetworkDesign.tsx`, `lib/design-caption.ts` `configAsn` (Junos `local-as`); 2022 tests, tsc + build green |
| AQ12 | **Step 4 Simulate tab computes the failure instead of looking it up** — `simulateFailure` returned fixed VLANs per tier (100/101/200, 60/21) and fixed convergence times, and the matrix marked every pair reachable unless one end failed. New `lib/failure-sim.ts`: `cableGraph` (the billed cable plan), `pathsFrom` (shortest path; firewalls, access switches and servers never forward), `failureImpact` (devices cut off, links lost per neighbour, the vPC/MLAG/HA partner that takes over, the segments in the failed device's own config, and the BFD/BGP detection timer that config sets — or none, rather than an invented recovery time). The matrix shows the route on hover and separates "path lost" from "never cabled in this design". `overlayLines` no longer assumes VLAN 10 on a device that does not carry it. New `failure-sim.test.ts` (7); two reverts each fail | [x] | `lib/failure-sim.ts` (new), `Step4NetworkDesign.tsx`, `lib/design-caption.ts`; 2029 tests, tsc + build green |
| AQ13 | **A campus with several distribution pairs is wired, billed and addressed per pair** — found by AQ12's graph: every access switch landed on the first pair (134 links on a 48-port switch; pairs B–D empty), each was billed an uplink to *every* distribution switch (8, config has 2), and all pairs answered for one management subnet and gateway although no Layer 2 joins them, so the switches behind pairs 2+ had no working gateway. New `campusBlocks`/`campusBlockOf`/`campusUplinkPeers`: contiguous even blocks of access switches, one per pair. Block 1 keeps `10.255.99.0/24`; block *n* uses `10.255.(98+n).0/24` with gateway `.254`; user-VLAN placeholders differ per block (`<CHANGE-ME-block2-vlan10-vip>`), since one placeholder cannot hold two subnets. All six campus generators, the port map, the BOM, IPAM rows/VLANs, HLD, LLD and the Step 4 VIP table read it. Firewalls (PAN-OS, FortiGate, SRX, FTD) route each block back only through its own pair — they load-balanced every subnet over all pairs — and the FTD manifest gains the management route it never had. Sizing: one pair serves as many access switches as one member has downlinks (it counted a port on one member only). `validateBOM` errors on an over-full pair and warns that several pairs need a core. New `campus-blocks.test.ts` (32); four reverts each fail | [x] | `lib/configgen.ts`, `lib/bom.ts`, `lib/ipam.ts`, `lib/design-caption.ts`, `HLDTopologyDiagram.tsx`, `LLDTopologyDiagram.tsx`; 2061 tests, tsc + build green |
| AQ14 | **Campus core tier and perimeter, lost in the React migration** — the original engine (`src/js/topology.js` `campusHLD`) drew ISP edge → firewalls → core → distribution → access with a wireless controller and OOB switch beside it; the React BOM had only distribution and access, and no firewall on a default design because the wizard has no scale control. `campusHasCore`: Step 2 choice (Automatic / Three-tier / Collapsed), else a core pair from 200 endpoints or with several distribution pairs; collapsed on the smb budget. Core configs for all six campus vendors: routed OSPF /31 (MD5) to every distribution switch, LACP interconnect carrying VLAN 97 only, firewalls landed on the core and nowhere else (`handoffPeers`), no user VLAN on the core. Distribution uplinks are real addresses at both ends (`campusCoreLinks`). **dc and multisite had the same missing firewall** and now always have a perimeter pair unless declined. Found with it: Cisco distribution ran the handoff in `ospf 10` while the campus ran `ospf 1`; `ztpPlatform` read the Catalyst 9500-32C as a Nexus. `campus-three-tier.test.tsx` (73, with AQ15); four reverts fail 2–21 each | [x] | `lib/configgen.ts` `campusCoreConfig`/`campusCoreLinks`/`coreInterconnect`/`handoffPeers`, `lib/bom.ts` `campusHasCore`, `LLDTopologyDiagram.tsx`, `HLDTopologyDiagram.tsx`, `Step2Requirements.tsx`; 2134 tests, tsc + build green |
| AQ15 | **Campus wireless** — Step 2 choice (Wi-Fi 7 / Wired only). Access points at one per 30 endpoints (a planning figure, said so in the BOM), on the top PoE ports of the access switches in VLAN 30, counted in access sizing, billed with Cat6A, not racked. Control follows the vendor (`wirelessControl`): Cisco = Catalyst 9800 HA SSO pair on the first distribution pair with a real config (WPA3-Enterprise, OWE guest, RMI, tags); Fortinet = FortiGate `wireless-controller`; Juniper / Arista / Aruba / Extreme = vendor cloud, no controller hardware, subscription stated as not billed | [x] | `lib/configgen.ts` `c9800Config`/`fortiWirelessBlock`/`accessApPorts`/`wlcLinks`/`WLAN_VLANS`, `lib/products.ts` |
| AQ16 | **Internet edge, DMZ, internal firewall and out-of-band tiers for every network type** — checked every use case against `src/js/topology.js`: dc drew firewall, spine and leaf only; multisite the same plus a WAN pair; campus lacked its internet edge; gpu had no management network. New tiers with a SKU, a config, cabled ports and addresses each: `internet-edge` (eBGP to two providers, HSRP/VRRP gateway), `perimeter-fw`, `dmz-switch`, `load-balancer` (F5), `oob-switch` (one port per management interface). One switch pair carries VLANs 3000 OUTSIDE, 3010 DMZ and 3020 FW-TRANSIT, because an HA firewall address moves between units and cannot sit on a routed cable. The existing `firewall` tier becomes the internal layer (no NAT, default toward the perimeter); `firewallEdge()` is the one description all four firewall generators read. Step 2 choice **Internet Perimeter**: Automatic (two layers for dc/multisite from 200 endpoints, one otherwise), Two layers + DMZ, One layer; the smb budget keeps firewalls on the ISP circuits. Diagrams mark ISP, servers and clients as external context, never as BOM devices. **Found with it:** every Junos config used `fxp0`, which exists only on MX and SRX (`junosMgmtIf`: `em0`, `me0`, `re0:mgmt-0`); PAN-OS had no management address; SRX and FortiGate outside links were /30 with no room for a router pair; FortiGate policies never enabled NAT; the compliance scan counted a management VRF as segmentation; containerlab gave Catalysts the Nexus image. F5 is its own platform in ZTP, rollback, Ansible, Day-N and drift, so it is never sent Cisco commands. `perimeter-tiers.test.tsx` (147); five reverts fail 4 to 48 each. Vendors without a perimeter switch or router SKU (Nokia, NVIDIA, Dell, Fortinet, Palo Alto) get Catalyst ones | [x] | `lib/perimeter.ts` (new), `lib/bom.ts` `perimeterTiers`, `lib/configgen.ts` firewall generators/`junosMgmtIf`, `HLDTopologyDiagram.tsx`, `LLDTopologyDiagram.tsx` `withPerimeter`, `Step2Requirements.tsx` |
| AQ17 | **WAN and multicloud sites, transport and exchange** — a WAN was router pairs and nothing else: no port for a user, no gateway shared by a site's two routers, and a router-to-router cable no config used, billed even between sites. New `site-switch` tier (`lib/branch.ts`): one switch per router, joined by an LACP trunk, users in VLAN 10 and guests in VLAN 20, with one VRRP or HSRP gateway per VLAN on the router pair; Juniper routers advertise the site prefix. A site is exactly one router pair: endpoints used to add pairs, and each extra pair became another SD-WAN site, so 4 sites with 10,000 users were built as 13. `validateBOM` warns when a site has more users than ports. Choosing WAN starts with 4 sites, multisite / multicloud / Aviatrix with 2, unless the user set a count. HLD and LLD draw the transport (Internet, MPLS or provider), the named clouds with a gateway each, and the colocation exchange, all marked external. IPAM lists the real site subnets instead of a campus VLAN table no WAN device configured; guest subnets moved to 10.104.0.0/14, because 10.101.128.0 was also site 129's LAN. V-02 no longer reports one router using its ID for OSPF and BGP as a duplicate. `site-tiers.test.tsx` (59); six reverts each fail | [x] | `lib/branch.ts` (new), `lib/bom.ts`, `lib/configgen.ts` `cedgeVrrp`/`vedgeVrrp`, `lib/ipam.ts`, `HLDTopologyDiagram.tsx` `siteExternalNodes`, `LLDTopologyDiagram.tsx`, `useAppStore.ts` `defaultSites` |
| AQ20 | **O-RAN sizing, cabling and timing from one port plan** — the fronthaul tier was sized from the radio count alone: 500 radios billed 1,366 cables onto 12 switches with 576 ports, and 418 onto two routers. New `lib/oran-plant.ts`: 33 radios + 11 DUs + a grandmaster per fronthaul pair, three pairs and their CUs per router pair, 100G ring between router pairs. BOM counts, cables, both switch and router configs, HLD, LLD and the NetBox export read it, and every port names its far end. **Found with it:** the ASR 9901 has two 100G ports and no 25G ones (Cisco data sheet), not 20×100G, so the router is now an NCS 57C1-48Q6; G.8275.1 has no transparent clocks and Cisco supports the profile on the 93180YC-FX3**S** as a boundary clock only, so the fronthaul config was invalid; F1-C and F1-U blocks sat 256 apart, so the 256th DU repeated the first DU's address; DUs homed to CUs round-robin, on other routers; radios, switches and routers had no shared management subnet or gateway (now a /26 and a VRRP address per pair); the router's management default route sat in the transport table. Every radio, server and UPF is dual-homed. `oran-plant.test.ts` (32) plus a port-budget check in the e2e matrix; five reverts fail 1 to 11 each | [x] | `lib/oran-plant.ts` (new), `lib/bom.ts`, `lib/configgen.ts` O-RAN generators, `lib/products.ts`, `HLDTopologyDiagram.tsx`, `LLDTopologyDiagram.tsx` |
| AQ21 | **O-RAN perimeter and out-of-band tiers** — the UPF N6 side has no firewall or internet edge, and servers, routers and clocks have `<CHANGE-ME-*>` management addresses with no switch behind them. Reuse `lib/perimeter.ts` | [ ] | |
| AQ22 | **O-RAN fronthaul QoS is defined but never attached** — `PM-FRONTHAUL` and `PM-FRONTHAUL-QUEUING` have no `service-policy`, and the queue class names are not Nexus 9000 system classes (same fault AQ8 fixed for RoCE) | [ ] | |
| AQ19 | **GPU storage fabric** — the original design drew storage spines, storage leaves and an array beside the GPU fabric; the BOM has none. A second fabric with its own addresses, which the AQ18 per-site fabric needs too, so build that first. The IPAM export still lists GPU COMPUTE and STORAGE blocks (192.168.x) that no config uses | [ ] | |
| AQ18 | **A multisite design is one data centre per site** — it built a single fabric whatever the site count, joined to WAN routers by cables no config used. `buildDeviceList` now repeats the complete data centre (fabric, perimeter, out-of-band, router pair) per site and splits the endpoints between them; at least 2 sites, at most 32. Allocators keep working in the site 1 address plan and `readdress` (`lib/site-plan.ts`) moves the result into the site's own /16 and 4-byte private AS range, so site 1 and every other use case are unchanged. `lib/dci.ts` joins them for seven fabric vendors: border leaves run eBGP to the WAN routers and exchange exactly one prefix per site, and two spines per site run multihop EVPN to two spines of every other site with the next hop kept. Cables, cable plan, NetBox export, racks (no rack mixes sites), IP and VLAN plans, routing tables and the failure simulator all work per site; `validateBOM` states the circuit MTU VXLAN needs. The HLD shows the sites side by side (first 4, and says so) or one site with all its tiers; the LLD shows one site at a time. **Found with it:** V-04 could not read Junos or SR Linux interface addresses; V-12 wanted a loopback on SD-WAN routers, whose identity is the system-ip; the routing table missed SR Linux peers that have a description; a branch cEdge left its MPLS tunnel out of any firewall zone and dropped inbound site-to-site traffic; Junos `local-address lo0.0` is not valid and is now the address. The multisite WAN router default moves from the end-of-sale vEdge 2000 to an ASR 1002-HX. No interconnect is generated for IOS-XR or Viptela routers, and `validateBOM` says so. `multisite-fabrics.test.tsx` (46); six reverts fail 1 to 14 each | [x] | `lib/site-plan.ts`, `lib/dci.ts`, `ui/SiteSelect.tsx` (new), `lib/bom.ts`, `lib/configgen.ts`, `lib/ipam.ts`, `HLDTopologyDiagram.tsx`, `LLDTopologyDiagram.tsx`, `RackElevation.tsx` |
| AQ10 | **Lossless QoS for Nokia SR Linux and Extreme EXOS** — not generated; V-09 reports it. SR Linux needs a pfc-queue, `pfc-buffer-reservation` and `pfc-mapping-profile` whose form changes between releases; write it from the vendor guide (documentation hosts are blocked from the build environment), not from memory | [ ] | |
| AQ4 | **Diagrams reflect the selected inputs, and their captions say what the configs say** — the LLD's row captions were static text: the Cisco and Arista DC LLDs said "eBGP underlay /31s" over an IS-IS underlay (the mirror image of the HLD's error), every campus said "802.1X · PoE" and listed a voice VLAN whether or not one was configured, and the perimeter still said "routed /31 handoff" after AN10 made it a transit VLAN /29. Neither diagram received the inputs that change the configs, so selecting IPv6 dual-stack or the storage app type changed nothing on either. New `lib/design-caption.ts` is the one place diagram words are read from configs: the AQ1 readers moved out of the HLD (`configAsn`, `pairTech`, `fhrpKind`, `nodeFeatures`, `fabricCaption`, `transportCaption`) plus `tierCaption(sub, …)` (firewall / spine / leaf / distribution / access / transport tiers), `campusEndpointCaption` (the voice VLAN only when an access config creates it), `featuresOf` and `designFacts`. `buildLLDTopology(devices, useCase, sc, configs?)` now rewrites every zone caption and node service chip from those readers; `LLDTopologyDiagram` takes `appTypes`/`protoFeatures` and generates its configs from them, as the HLD now does (Step 2 and Step 4 pass them). **Comments are never configuration** (Z6) carried into the diagrams: `codeOnlyConfigs` strips whole-line and trailing inline comments, after a Dell DC LLD claimed "storage lossless class" from an OS10 RoCE block's inline remark (`! TC5 (Storage lossless)`); storage is now detected by the storage blocks' own names (`STORAGE-ISCSI`/`NVMEOF`/`PFC`, `vsan`). A Firepower's FMC manifest is kept whole — FTD policy and HA are declared there by design (X6/AN10). The rack's input (redundancy) landed as AQ3. 10 new tests in `diagram-inputs.test.tsx` (per-vendor captions; /29 not /31; HSRP vs VRRP; 802.1X only where configured; a sweep that no caption names a protocol its tier's configs do not run; IPv6, storage and voice appear only when selected — never from a comment; the component passes its inputs); reverting trips 9 | [x] | `lib/design-caption.ts` (new), `components/LLDTopologyDiagram.tsx` `buildLLDTopology`/`ZONE_TIER`, `components/HLDTopologyDiagram.tsx`, `Step4NetworkDesign.tsx`; `diagram-inputs.test.tsx` (10); 1915 tests, tsc + build green |

### AH. Visual design pass (user request, 2026-09-04)

> "Improve layout and design like a top enterprise level application with
> appealing text and font and image for router switches tab buttons."
>
> The single thing making the product read as a hobby project was **emoji as
> iconography** — 14 in the sidebar, 8 on the use-case cards, more in the tab
> bar and the policy gate. Emoji render differently on every OS, cannot
> inherit colour, weight or theme, and sit at the wrong optical size next to
> UI text.

| # | Item | Status | Notes |
|---|------|--------|-------|
| AH13 | **Light-mode contrast, and a probe worth trusting** — AH12 deliberately left this unverified because two attempts at the measurement disagreed. The bug in both was the same: **never parse alpha textually**. Tailwind v4 emits `oklch(L C H / .03)`, so an alpha regex written for `rgba()` reads a 3%-white card overlay as *opaque white* and inverts every result on the page. The fix is to stop parsing entirely — collect every ancestor background from the root down and let the canvas composite them, which is what the browser does whatever the syntax — plus a **sanity assertion** (a page heading must score high) so a broken probe fails loudly instead of reporting plausible nonsense. Cross-validated: two independently written probes now agree dark is 0. Light mode then measured **28 nodes across 8 styles below AA**, worst of all the selected use-case card's description at **1.24:1** — `text-blue-200/70` on the pale-blue selected ground, effectively invisible. Fixed by using a gray token (the `html.light` block already remaps the ramp; a fixed blue cannot follow it) and by darkening the light ramp's `gray-500`/`gray-600`. Both themes now measure 0 | [x] | `index.css` light ramp, `Step1UseCase.tsx`; 1484 tests, tsc + build green |
| AH12 | **Muted body text failed the contrast floor** — measured in a real browser by resolving every text node's colour and its composited background through the canvas (a hand-rolled parser reads Tailwind v4's `oklch()` channels as RGB and produces nonsense — the first run of this probe did exactly that and had to be thrown away). On the dark theme **28 text nodes across 8 distinct styles were under WCAG AA 4.5:1**: `text-gray-600` at **2.46:1** and `text-gray-500` at **4.02–4.19:1**. Those two tokens carry 343 text nodes between them — descriptions, hints, section labels, the breadcrumb — so retuning the tokens fixes all of them at once, and the ~15 non-text uses (a border, a few backgrounds) move one perceptual step, which is not noticeable. Values chosen by measuring, not by eye: `gray-500 → #8b94a3`, `gray-600 → #78828f`, landing on 0 failures. Revert-checked: putting the old values back returns exactly 28. **Not claimed: light mode.** Its probe needs correct alpha compositing of dark tints over a light ground, and two attempts at that gave contradictory numbers, so the light theme is unverified and left for its own pass rather than reported on | [x] | `index.css` `--color-gray-500`/`--color-gray-600`; 1484 tests, tsc + build green |
| AH11 | **Keyboard focus was invisible across the whole app** — WCAG 2.4.7 (Focus Visible, AA), and a hard failure rather than a preference. Tailwind's preflight removes the UA outline and the codebase adds `focus:outline-none` in places without a replacement, so tabbing through the app showed **6 of 12 focusable elements with no outline and no ring**; a sampled button changed *nothing* on focus — `outline: none`, `box-shadow: none`, border unchanged at `white/0.1`. One global `:focus-visible` rule in `index.css` fixes every control at once and is the version a new component cannot forget; `outline` rather than a box-shadow ring because it follows `border-radius`, never shifts layout, and is not clipped by an ancestor's `overflow: hidden`. Darkened on the light theme, where sky-400 cannot reach 3:1. **Method note worth keeping**: the first measurement used programmatic `.focus()`, which does not trigger `:focus-visible` — it reported 14/14 broken both before *and* after the fix. Re-measured with real `Tab` presses, before and after, which is the only valid probe. jsdom applies no stylesheets so the rule's effect cannot be unit-tested; instead the test pins the thing that broke it — no component may kill the outline without drawing its own indicator — and it caught a real offender (a Step 3 textarea) on its first run. Also swapped the last two sidebar emoji (`🔬`, `☰`) for glyphs | [x] | `index.css`, `Step3Config.tsx`, `Sidebar.tsx`, `icons` `IconMenu`; `focus-visible.test.tsx` (2); 1484 tests, tsc + build green |
| AH10 | **The exported diagrams no longer depend on emoji fonts** — the strongest argument for this whole group turned out not to be aesthetic. The HLD and LLD are **exported as SVG into design documents**, and an emoji in a `<text>` element resolves against whatever font the *viewing* application has — so it renders as tofu in Illustrator, Visio and most PDF pipelines. The zone swatches were coloured-circle emoji (`🔴🟠🔵`) that could only approximate the zone's own stroke; they are now real `<circle>` marks taking that exact colour. The internet node's `🌐` became a drawn glyph, and the `⚡ NetDesign AI` watermark plain text. Also removed the LLD's `icon` field entirely — AH4 switched rendering to `tierIcon(tier)`, so all 61 emoji entries had become **dead data** that would mislead the next reader. New permanent invariant across both diagrams × 5 use cases: **no emoji may appear in the rendered SVG** — it caught the `⚡` watermark that eyeballing the diagram had missed | [x] | `HLDTopologyDiagram.tsx`, `LLDTopologyDiagram.tsx`; `HLDTopologyDiagram.test.tsx` 33→39, `LLDTopologyDiagram.test.tsx` 9→13; 1482 tests, tsc + build green |
| AH9 | **One close control, with a name** — eight dismiss buttons written inline across the modals and the two diagram inspector panels, using `✕`, `×` or `X` at three different sizes. Four had **no accessible name at all**: a button whose only content is a glyph announces as that glyph or as nothing, so a screen-reader user could not tell what it closed. They were also bare text with no padding — roughly a 12px tap target. New `ui/CloseButton` gives every one a 32px hit area, a hover surface, a focus ring, and a name that says *what* is being closed ("Close My Designs", "Close device details"). One HLD test selected the button by its `✕` glyph; it now targets the accessible name, which is the point of the change | [x] | `ui/CloseButton.tsx` (new), `icons` `IconClose`, 7 components; 1472 tests, tsc + build green |
| AH8 | **Empty states that say what to do next** — a dozen panels rendered bare grey text, or a 4xl emoji over a sentence, and the Config Gen page showed a **full-height blank rectangle** across most of the viewport when nothing was selected. An empty panel is the moment a user does not know what to do, so it should say three things: what is missing, why, and the action that fixes it — enterprise tools get judged on this more than on the populated state, which people only reach if they get past it. New `ui/EmptyState` (glyph in a tile, headline, one explanatory sentence, optional action) applied to the Config Gen device list and config pane, the cabling and optics tabs, My Designs and Approvals. Each description is written in the user's terms, not the code's: "Transceivers are chosen from the cable runs — their length and fibre type" rather than "No optics data". Verified the populated state still renders — 18 configs, device list, CodeMirror — so the new guard cannot hide real content. 3 tests | [x] | `ui/EmptyState.tsx` (new), `Step3Config.tsx`, `Step2Design.tsx`, `MyDesigns.tsx`, `EnterpriseApprovals.tsx`; 1472 tests, tsc + build green |
| AH7 | **Landing page** — the first surface a visitor sees carried 11 emoji: six feature cards (`🧩 🏆 📐 🛡️ 🧪 📤`), six use-case chips and four hero pills. All now use the icon set, with the feature glyphs in a tinted rounded tile so the card has a real entry point rather than a floating pictograph. This is the page that decides whether the product looks credible before anyone clicks anything | [x] | `LandingPage.tsx`; 1469 tests, tsc + build green |
| AH6 | **Card titles carry a glyph, not an emoji in the string** — section headings were written as `<CardTitle>🛟 Rollback Advisor</CardTitle>`, so the pictograph sized and coloured itself independently of the heading it belonged to. `CardTitle` gains an optional `Icon` prop and the emoji-led titles across Step 6 use it (Enterprise ZTP Plan, Rollback Advisor, Active Alerts, Scheduled Scans, Closed-Loop Remediation, Push Incremental Change), plus the Run Diagnostics and Open Grafana buttons. **Deliberately left alone**: the deploy terminal's log lines (`✔ SSH reachability`, `⛔ Canary rollout aborted`) — a CLI-style log is exactly where those marks belong — and typographic arrows like `⬇ Download` | [x] | `ui/Card.tsx` `CardTitle`, `Step6Deploy.tsx`; 1469 tests, tsc + build green |
| AH5 | **Shared page chrome — one header and one stat tile** — the five step pages each wrote their own title block: Step 1 at `text-xl font-bold tracking-tight`, the rest at `text-lg font-semibold`, and the ones with actions laid them out ad hoc, so the product read as several products. New `ui/PageHeader` (title + description + right-aligned actions slot) used by all five. The summary rows were centred numbers on a flat card — label below value in the same visual weight, so the eye had no entry point and the row read as three unrelated boxes. New `ui/StatCard` leads with the label, left-aligns, adds a hairline colour accent and an optional device glyph, and uses tabular figures. 6 tests pin the contract the pages rely on, not the styling | [x] | `ui/PageHeader.tsx`, `ui/StatCard.tsx` (new), Step1/2/3/4/6; `page-chrome.test.tsx` (6); 1469 tests, tsc + build green |
| AH4 | **Device glyphs in the HLD and LLD diagrams** — the diagrams are the artefact people export into design documents, and every node was an identical rounded rect, so the reader worked out the tier from the text every time. The LLD additionally drew a per-node **emoji** (`🛡`, `🔀`, `🌐`) that rendered at a different size on every OS and could not take the node's colour. Both now draw the shared icon set inside the node box, tinted with the node's own border colour — so the BOM table and both diagrams agree on what a spine looks like. New `tierIcon()` maps the LLD's wider vocabulary (dmz, loadbalancer, database, endpoint, oob…) explicitly, since falling back to a generic switch for those would be worse than the emoji it replaces. Also migrated Step 4's tab row — a **fourth** tab style AH3 missed, with emoji in its labels — onto `TabBar` | [x] | `HLDTopologyDiagram.tsx`, `LLDTopologyDiagram.tsx`, `icons/index.tsx` `tierIcon`, `Step4NetworkDesign.tsx`; 1463 tests, tsc + build green |
| AH3 | **One tab control instead of three** — the app had three looks for one interaction: the Step 6 segmented control, bordered standalone buttons for the BOM sub-tabs, and an underlined row for the observability views. Worse than inconsistent: **only Step 6 had arrow-key navigation or complete ARIA**, so two of the three were not keyboard-reachable the way a tablist is expected to be. New `ui/TabBar.tsx` implements the WAI-ARIA tabs pattern properly — roving tabindex, Arrow/Home/End, focus following selection, `aria-controls` wiring, optional icon and badge — and all three rows now use it. (L1 deleted an unused `ui/Tabs.tsx` as dead code; this one is actually used, in three places.) 7 tests pin the keyboard behaviour so a future tab row cannot quietly lose it | [x] | `components/ui/TabBar.tsx` (new), `Step2Design.tsx`, `Step6Deploy.tsx`; `tabbar.test.tsx` (7); 1463 tests, tsc + build green |
| AH2 | **App bar, and the two layout bugs behind it** — screenshotting the desktop viewport showed the Live/Sim switch **clipped off the right edge of the window**. Two real defects, not styling: (1) the global controls were an `absolute top-4 right-6` overlay, and `absolute` resolves against the app SHELL, so they sat over `<main>`'s scrollbar rather than inside the content column; (2) the shell was `min-h-screen`, so the WINDOW scrolled and `<main>` was never a scrollport — meaning any `sticky` header inside it scrolled away with the content. Shell is now `h-screen overflow-hidden` so `<main>` owns the scroll, and the controls live in a real sticky `AppBar`: step name and progress left, controls right, in normal flow. Verified by measuring the bounding boxes in a headless browser, not by eye. Mobile keeps the compact progress strip. Also dropped the ten emoji off the Industry chips — industry is a plain taxonomy and inventing ten more glyphs would be noise | [x] | `App.tsx` `AppBar`/`BreadcrumbBar`, `Step1UseCase.tsx`; 1456 tests, tsc + build green |
| AH1 | **Icon system, typeface and tab-button redesign** — (1) new `components/icons/index.tsx`: 30 hand-drawn SVG glyphs, no npm package (§21 rule 9). House style documented in the file header so a new icon matches: 24×24, stroke-based, `currentColor`, 1.5 width, round caps. Includes a **network-device set** — router, switch, spine, leaf, firewall, server, GPU, cloud, cloud-mesh, radio, sites — drawn to be told apart at 16px, where port dots vanish and only the link DIRECTION distinguishes a spine from a leaf. `deviceIcon(subLayer)` and `USE_CASE_ICONS` map BOM/wizard data onto them. (2) **Typeface**: Inter for UI and JetBrains Mono for the configs, CLI blocks and IP addresses that fill this product — a face where `0/O` and `1/l/I` cannot be confused. Both loaded `display=swap` behind a full native fallback. Added a type scale (tracking tightens as size rises), and `tabular-nums` globally so price and port columns line up. (3) **Tab buttons**: the Step 6 bar was a row of underlined words reading as prose; now a segmented control with icons, a solid active pill and a focus ring. (4) Device glyphs in the **BOM Model column**, so a reader can pick the spines out of a 200-row table without reading the Layer column. Icons inherit `currentColor`, so light mode needed no extra work. One test disambiguated two sidebar buttons by the emoji in their text; both sharing one accessible name was a real a11y defect, so the section toggle now names what it does | [x] | `components/icons/index.tsx` (new), `index.css`, `Sidebar.tsx`, `Step1UseCase.tsx`, `Step2Design.tsx`, `Step6Deploy.tsx`, `DemoLoader.tsx`, `NetBoxImportPanel.tsx`; 1456 tests, tsc + build green |

---

---

## 23. Autonomous "Start Improving" Mode (2026-06-11 →)

### Purpose

This section turns CLAUDE.md into a **self-driving work order**. The
standing goal: make NetDesign AI the best intent-driven network design +
automation platform — covering and exceeding what NetBox (DCIM/IPAM),
Nautobot, Itential, and Forward Networks do individually, combined into one
browser-native tool. The user should be able to open a fresh session, type a
short trigger phrase, and have Claude pick up the next highest-value backlog
item, implement it end-to-end, and leave the repo in a working, committed
state — with zero per-session re-explanation.

### Trigger phrases

If the user's message is (or clearly amounts to) one of: `start improving` ·
`keep improving` · `continue improving` · `work on the backlog` ·
`resume autonomous work` · `next item` · `do the next thing` — treat it as
**"run the loop below without asking clarifying questions"**. Do not ask the
user which item to do — pick it yourself per the priority order below.

### The loop

1. **Orient** — read this file (`CLAUDE.md`) and `CODE_REFERENCE.md`. Create
   a short-lived feature branch from latest `main` (e.g.
   `claude/<topic-slug>`). Set git identity:
   `git config user.email noreply@anthropic.com && git config user.name Claude`.
2. **Pick the next item**, in this priority order:
   - Section 22 (Enterprise Upgrade Tracker), table A → B → C → D, top to
     bottom: the first row with status `[ ]`.
   - If §22 has only `[x]`/stretch items left: Section 20 (Known Gaps),
     lowest-numbered open `P1` gap, then `P2`.
   - If both are exhausted: see "Sourcing new work" below.
   - Before starting, mark the chosen row `[~]` (in-progress) so a parallel
     session doesn't duplicate it; if you find a row already `[~]`, check
     `git log`/branches — if it looks stale/abandoned, take it over.
3. **Implement** the item completely — code + tests. Follow all existing
   rules in this file: §6 config-gen rules, §7 constraints, §8 BOM formulas,
   §21 implementation rules (TanStack Query for server state, new types in
   `types/index.ts`, `<CHANGE-ME-*>` secrets only, no new UI/graph libraries,
   `activeDeployTab` deep-linking, etc.).
4. **Verify**:
   - Any change under `frontend/src/lib/configgen.ts` (or other `lib/`
     files with existing test coverage) → `cd frontend && npm test` — all
     tests must pass; add new tests for new behavior.
   - Any non-trivial `frontend/` change → `npx tsc --noEmit -p
     tsconfig.app.json` (and `npm run build` if it touches build config or
     many files).
   - Any `backend/` change → run the relevant suite under `backend/tests/`
     with `pytest` if present.
5. **Update `CODE_REFERENCE.md`** if you added/renamed/removed exported
   functions, types, files, or major UI sections — keep it accurate; it
   exists specifically so future sessions don't have to re-read source.
6. **Commit + push**: conventional commit (`feat:`/`fix:`/`docs:`/`test:`)
   referencing the item ID, e.g. `feat: A4 — Arista gNMI/eAPI telemetry
   block`. Push the feature branch
   (`git push -u origin claude/<topic-slug>`).
7. **Flip the tracker row** to `[x] (commitHash)` — can be the same commit as
   step 6 or a small follow-up `docs:` commit.
8. **Merge to `main` + delete the feature branch**: open a PR to `main` and
   squash-merge it once the item is complete and green (tests + tsc + build).
   After merge, delete the remote branch (`git push origin --delete <branch>`).
   Finished work must not be left stranded on a feature branch —
   `main` is what gets deployed to netdesignai.com.
9. **Continue or stop**:
   - If there's clearly enough context budget left, loop back to step 2 for
     the next item.
   - If context is getting tight, or you hit a decision that needs the
     user's input (architecture choice, new dependency, pricing/billing, or
     anything touching `licensing/`), STOP and leave a short status note:
     what finished (with commit hashes), what's next, and any blocking
     question. Never leave a tracker row stuck at `[~]` — finish it (`[x]`)
     or revert it to `[ ]` before stopping.

### Sourcing new work (when §20 + §22 are exhausted)

Re-derive the backlog from first principles, in priority order:
1. **Dead code / consistency cleanup** flagged in `CODE_REFERENCE.md` (e.g.
   components/pages marked "LEGACY/UNUSED") — wire them up properly or
   remove them.
2. **NetBox/Nautobot parity gaps**: full DCIM (racks/power/cable plant beyond
   G-A14), IPAM beyond `lib/bom.ts`'s IP planning, source-of-truth sync
   (extends B1–B3), webhook/event-driven automation.
3. **Closed-loop automation**: drift detection → auto-remediation (extends
   G-A4/G-A16/C1–C3), scheduled compliance scans, auto-rollback on
   post-check regression.
4. **AI differentiation**: intent NLP (G-A1/G-A15), richer RCA, predictive
   capacity planning from `useMonitoring()` history.

Append new items to §22 (new letter group or extend an existing one) or §20
(`G-A17`, `G-A18`, ...) with status `[ ]` *before* implementing them, so the
tracker stays the single source of truth.

### Guardrails (apply always, including in autonomous mode)

- **Merge finished work to `main` and delete the branch** (see §0 Branch &
  merge policy): develop on a feature branch, PR to `main`, squash-merge,
  then delete the remote branch. No long-lived feature branches — `main`
  is the single source of truth.
- **Git identity**: always set `user.email=noreply@anthropic.com` and
  `user.name=Claude` before committing (session-start hook does this
  automatically in remote sessions). Commits with other emails show as
  "Unverified" on GitHub and break Vercel deployments.
- **Verify the Vercel deploy after merging user-facing changes** — do not
  assume the Git integration succeeded. Incident 2026-07-11: the X5/X6
  production deploys failed with a Vercel platform error
  (`sts_credentials_fetch_failed` at `build-container-init`, before the
  build ran), so netdesignai.com silently served the pre-fix build and the
  user re-tested against old code. Check via the Vercel MCP tools
  (project `project-pk174`, team `netdesign-team` — it is the
  `Network-Automation` repo's project despite the name) that the latest
  production deployment is `READY` **and its `githubCommitSha` is your
  merge commit**; a platform-errored deploy is fixed by an empty commit to
  `main` to retrigger.
- Never modify `licensing/` pricing/entitlement logic, billing, or auth
  secrets without stopping to ask first.
- Never use `--no-verify`, force-push, or `git reset --hard`.
- If a chosen item turns out much larger than its tracker description
  implies, implement a focused first slice, commit it, re-scope the rest
  into new sub-rows (status `[ ]`), and stop for user review.

---

*Last updated: 2026-05-29. Step 6 enterprise-grade overhaul complete.*
*HLD topology diagram complete (G-A2 ✅). Sidebar deep-nav complete. ZTP/Checks demo simulation complete. NETCONF interactive complete. Config Automation (Ansible Tower + Terraform + Manual) complete. Policy Gate complete.*
*Mark resolved gaps with ✅ and date. Add new gaps as G-A17, G-A18, etc.*
*Section 22 (Enterprise Upgrade Tracker) added 2026-06-11 — see it for current in-flight work.*
*Section 23 (Autonomous "Start Improving" Mode) added 2026-06-11 — say "start improving" in any new session to resume the backlog without re-prompting.*
