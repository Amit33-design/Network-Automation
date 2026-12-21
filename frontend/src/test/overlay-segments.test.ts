import { describe, it, expect } from 'vitest'
import { buildDeviceList } from '@/lib/bom'
import { generateAllConfigs, fabricInterfaceView, fabricOverlay, overlaySegments, TENANT_OVERLAY, STORAGE_SEGMENTS } from '@/lib/configgen'
import { stripComments } from '@/lib/config-text'
import { genVLANs, genVNIs } from '@/lib/ipam'
import { buildLLDTopology } from '@/components/LLDTopologyDiagram'
import type { AppType, UseCase } from '@/types'

const VENDORS = ['Cisco', 'Arista', 'Juniper', 'Nokia', 'NVIDIA', 'Dell EMC', 'HPE Aruba', 'Extreme Networks']
const L3_VENDORS = VENDORS.filter(v => v !== 'Extreme Networks')

function design(vendor: string, appTypes: AppType[] = [], useCase: UseCase = 'dc') {
  const devs = buildDeviceList({ useCase, scale: 'medium', siteCode: 'T', vendorPrefs: [vendor] })
  const raw = generateAllConfigs(devs, useCase, [], appTypes)
  const cfgs = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, stripComments(v)]))
  const leaves = devs.filter(d => d.subLayer === 'leaf')
  expect(leaves[0].vendor).toBe(vendor)
  return { devs, cfgs, leaves, spines: devs.filter(d => d.subLayer === 'spine') }
}

/** The gateway line for one segment, inside the block that puts it in the tenant VRF. */
const GATEWAY: Record<string, (vlan: number, gw: string) => RegExp> = {
  Cisco:       (v, g) => new RegExp(`interface Vlan${v}\\n(?:  .*\\n)*?  vrf member TENANT-A\\n  ip address ${g}/24\\n  fabric forwarding mode anycast-gateway`),
  Arista:      (v, g) => new RegExp(`interface Vlan${v}\\n(?:  .*\\n)*?  vrf TENANT-A\\n  ip address virtual ${g}/24`),
  Juniper:     (v, g) => new RegExp(`irb unit ${v} family inet address \\S+ virtual-gateway-address ${g}\\n[\\s\\S]*routing-instances TENANT-A interface irb\\.${v}\\n`),
  Nokia:       (v, g) => new RegExp(`subinterface ${v} \\{\\n[^}]*address ${g}/24 \\{\\n\\s+anycast-gw true[\\s\\S]*network-instance TENANT-A \\{[^}]*interface irb0`),
  NVIDIA:      (v, g) => new RegExp(`interface vlan${v} ip vrf TENANT-A\\n.*\\nnv set interface vlan${v} ip vrr address ${g}/24`),
  'Dell EMC':  (v, g) => new RegExp(`interface virtual-network ${v}\\n.*\\n  ip vrf forwarding TENANT-A\\n.*\\n  ip virtual-router address ${g}\\n`),
  'HPE Aruba': (v, g) => new RegExp(`interface vlan ${v}\\n.*\\n    vrf attach TENANT-A\\n(?:    .*\\n)*?    active-gateway ip ${g}\\n`),
}

/** How a server port carries a tagged VLAN. */
const TAGGED: Record<string, (vlan: number) => RegExp> = {
  Cisco: v => new RegExp(`switchport trunk allowed vlan [\\d,]*\\b${v}\\b`),
  Arista: v => new RegExp(`switchport trunk allowed vlan [\\d,]*\\b${v}\\b`),
  Juniper: v => new RegExp(`interface-range SERVER-ACCESS unit 0 family ethernet-switching vlan members V${v}\\b`),
  Nokia: v => new RegExp(`vlan-id ${v}\\b[\\s\\S]*interface ethernet-1/\\{1\\.\\.\\d+\\}\\.${v} `),
  NVIDIA: v => new RegExp(`swp1-\\d+ bridge domain br_default vlan [\\d,]*\\b${v}\\b`),
  'Dell EMC': v => new RegExp(`switchport trunk allowed vlan [\\d,]*\\b${v}\\b`),
  'HPE Aruba': v => new RegExp(`vlan trunk allowed [\\d,]*\\b${v}\\b`),
  'Extreme Networks': v => new RegExp(`configure vlan ${STORAGE_SEGMENTS.find(s => s.vlan === v)!.name} add ports 1-\\d+ tagged`),
}

describe('storage VLANs are stretched segments on every fabric vendor (AQ9)', () => {
  for (const vendor of VENDORS) {
    it(vendor, () => {
      const { cfgs, leaves, spines } = design(vendor, ['storage'])
      for (const l of leaves) for (const s of STORAGE_SEGMENTS) {
        const c = cfgs[l.id]
        expect(c, `${l.hostname}: VNI ${s.l2vni}`).toMatch(new RegExp(`\\b${s.l2vni}\\b`))
        expect(c, `${l.hostname}: route-target`).toContain(s.rt)
        expect(TAGGED[vendor](s.vlan).test(c), `${l.hostname}: no server port carries VLAN ${s.vlan}`).toBe(true)
      }
      for (const s of spines) expect(cfgs[s.id]).not.toMatch(/\b1020[12]\b/)
    })
    it(`${vendor}: absent unless storage is selected`, () => {
      const { cfgs } = design(vendor)
      expect(Object.values(cfgs).join('\n')).not.toMatch(/\b1020[12]\b|STORAGE-(ISCSI|NVMEOF)/)
    })
  }

  it('multisite stretches the storage segments with the DCI route-target too', () => {
    for (const vendor of ['Cisco', 'Arista', 'Juniper', 'Nokia', 'Dell EMC', 'HPE Aruba', 'Extreme Networks']) {
      const { cfgs, leaves } = design(vendor, ['storage'], 'multisite')
      for (const g of overlaySegments(['storage'])) expect(cfgs[leaves[0].id], `${vendor} ${g.name}`).toContain(`65100:${g.l2vni}`)
    }
  })
})

describe('every tenant segment has a gateway in TENANT-A, and the VRF an L3VNI', () => {
  for (const vendor of L3_VENDORS) {
    it(vendor, () => {
      const { cfgs, leaves } = design(vendor, ['storage'])
      for (const l of leaves) {
        for (const s of overlaySegments(['storage'])) {
          expect(GATEWAY[vendor](s.vlan, s.gw).test(cfgs[l.id]), `${l.hostname}: VLAN ${s.vlan} has no anycast gateway`).toBe(true)
        }
        expect(cfgs[l.id]).toMatch(new RegExp(`\\b${TENANT_OVERLAY.l3vni}\\b`))
        expect(cfgs[l.id]).toContain(TENANT_OVERLAY.rtL3)
      }
    })
  }

  it('Extreme says the gateway is missing, and the IPAM plan and LLD do not claim one', () => {
    const devs = buildDeviceList({ useCase: 'dc', scale: 'medium', siteCode: 'T', vendorPrefs: ['Extreme Networks'] })
    const leaf = devs.find(d => d.subLayer === 'leaf')!
    expect(generateAllConfigs(devs, 'dc')[leaf.id]).toMatch(/NOT generated: the tenant default gateway/)
    expect(genVNIs('dc', devs).map(v => v.vni)).toEqual([TENANT_OVERLAY.l2vni])
    const lld = buildLLDTopology(devs, 'dc', 'T')
    expect(JSON.stringify([lld.zones, lld.nodes])).not.toMatch(/L3VNI|· anycast gateway/)
  })
})

describe('the tenant VRF reaches the perimeter', () => {
  it('NVIDIA: the firewall default is in the VRF the servers are in', () => {
    const { cfgs, leaves } = design('NVIDIA')
    const border = cfgs[leaves[leaves.length - 1].id]
    expect(border).toMatch(/nv set vrf TENANT-A router static 0\.0\.0\.0\/0 via 10\.98\./)
    expect(border).toMatch(/nv set interface vlan39\d\d ip vrf TENANT-A/)
    expect(border).not.toMatch(/nv set vrf default router static 0\.0\.0\.0\/0/)
  })
})

/** Leaf ASN per dialect. */
const asnOf = (c: string) => c.match(/router bgp (\d+)|autonomous-system (\d+)|AS-number (\d+)/)!.slice(1).find(Boolean)

describe('a leaf pair multihoming with an Ethernet segment has two ASNs', () => {
  // Without a peer-link each member learns the other only through the spines,
  // and eBGP drops a route that already carries the receiver's own ASN.
  for (const vendor of ['Juniper', 'Nokia', 'NVIDIA', 'HPE Aruba']) {
    it(vendor, () => {
      const { cfgs, leaves } = design(vendor)
      expect(cfgs[leaves[0].id]).toMatch(/\besi\b|ethernet-segment|multihoming segment/)
      expect(new Set(leaves.map(l => asnOf(cfgs[l.id]))).size).toBe(leaves.length)
    })
  }
})

describe('Arista tenant VLANs are not pruned from their trunks', () => {
  it('only the MLAG peering VLAN is in the trunk group', () => {
    const { cfgs, leaves } = design('Arista', ['storage'])
    const inGroup = [...cfgs[leaves[0].id].matchAll(/^vlan (\d+)\n(?:\s+.*\n)*?\s+trunk group MLAG_PEER/gm)].map(m => m[1])
    expect(inGroup).toEqual(['4094'])
  })
})

describe('Nokia SR Linux fabric can come up', () => {
  const { devs, cfgs, leaves, spines } = design('Nokia')
  it('IS-IS runs on every fabric link, with a well-formed NET', () => {
    for (const d of [...leaves, ...spines]) {
      const isis = cfgs[d.id].match(/isis \{[\s\S]*?\n {12}\}/)![0]
      const links = fabricInterfaceView(d, devs, 'dc').filter(i => i.kind === 'fabric')
      expect(links.length).toBeGreaterThan(0)
      for (const l of links) expect(isis, d.hostname).toContain(`interface ${l.name.startsWith('ethernet') ? l.name : `ethernet-1/${l.name.match(/\d+$/)![0]}`}.0 {`)
      expect(isis).toMatch(/net \[ 49\.0001\.\d{4}\.\d{4}\.\d{4}\.00 \]/)
    }
    const nets = [...leaves, ...spines].map(d => cfgs[d.id].match(/net \[ (\S+) \]/)![1])
    expect(new Set(nets).size).toBe(nets.length)
  })
  it('eBGP routes are not rejected by default, and spines keep EVPN routes', () => {
    for (const d of [...leaves, ...spines]) {
      expect(cfgs[d.id]).toMatch(/ebgp-default-policy \{\s+import-reject-all false\s+export-reject-all false/)
      expect(/inter-as-vpn true/.test(cfgs[d.id])).toBe(d.subLayer === 'spine')
      // every neighbor belongs to a group that is defined
      const groups = new Set([...cfgs[d.id].matchAll(/^\s+group (\S+-peers) \{/gm)].map(m => m[1]))
      for (const m of cfgs[d.id].matchAll(/peer-group (\S+)/g)) expect(groups).toContain(m[1])
    }
  })
  it('each VXLAN interface a network-instance uses is defined on tunnel-interface vxlan1', () => {
    const c = cfgs[leaves[0].id]
    const defined = new Set([...c.match(/tunnel-interface vxlan1 \{[\s\S]*?\n {4}\}/)![0].matchAll(/vxlan-interface (\d+) \{/g)].map(m => m[1]))
    const used = [...c.matchAll(/vxlan1\.(\d+)/g)].map(m => m[1])
    expect(used.length).toBeGreaterThan(0)
    for (const u of used) expect(defined).toContain(u)
  })
  it('braces balance', () => {
    for (const c of Object.values(design('Nokia', ['storage']).cfgs).filter(x => /network-instance default/.test(x))) {
      expect(c.split('{').length).toBe(c.split('}').length)
    }
  })
})

describe('the IPAM plan and the LLD list the segments the leaves run', () => {
  for (const vendor of VENDORS) {
    it(vendor, () => {
      const devs = buildDeviceList({ useCase: 'dc', scale: 'medium', siteCode: 'T', vendorPrefs: [vendor] })
      const { segments } = fabricOverlay('dc', devs, ['storage'])
      expect(genVLANs('dc', devs, ['storage']).filter(v => v.layer === 'leaf').map(v => v.id)).toEqual(segments.map(s => s.vlan))
      expect(genVNIs('dc', devs, ['storage']).filter(v => v.type === 'L2').map(v => v.vni)).toEqual(segments.map(s => s.l2vni))
      const lld = buildLLDTopology(devs, 'dc', 'T', generateAllConfigs(devs, 'dc', [], ['storage']))
      const leafNode = lld.nodes.find(n => n.hostname === devs.find(d => d.subLayer === 'leaf')!.hostname)!
      for (const s of segments) expect(leafNode.configLines).toContain(`VLAN ${s.vlan} → VNI ${s.l2vni}`)
    })
  }
  it('a pure-L3 NVIDIA GPU fabric has no segments to export', () => {
    const devs = buildDeviceList({ useCase: 'gpu', scale: 'small', siteCode: 'T', vendorPrefs: ['NVIDIA'] })
    expect(genVNIs('gpu', devs, ['storage'])).toEqual([])
    expect(genVLANs('gpu', devs, ['storage']).filter(v => v.layer === 'leaf')).toEqual([])
  })
})
