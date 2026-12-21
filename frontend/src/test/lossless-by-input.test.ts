// AQ6 — lossless RoCEv2 QoS follows the inputs, never the vendor. A GPU design
// is always lossless; any other design only when HPC / AI is selected. Before
// this, every Dell EMC and NVIDIA DC fabric got PFC no-drop that nothing asked
// for, while the same design on Cisco/Arista/Juniper got none.
import { describe, it, expect } from 'vitest'
import { buildDeviceList } from '@/lib/bom'
import { generateAllConfigs, needsLosslessFabric, physicalPortMap } from '@/lib/configgen'
import { extractFacts, factPlatform } from '@/lib/config-facts'
import { stripComments } from '@/lib/config-text'
import { validateConfigs } from '@/lib/config-validator'
import type { AppType, UseCase } from '@/types'

const VENDORS = ['Cisco', 'Arista', 'Juniper', 'NVIDIA', 'Dell EMC', 'HPE Aruba'] as const

function fabricPfc(vendor: string, useCase: UseCase, appTypes: AppType[]) {
  const devices = buildDeviceList({ useCase, scale: 'medium', siteCode: 'AQ6', vendorPrefs: [vendor], totalEndpoints: 256 })
  const configs = generateAllConfigs(devices, useCase, [], appTypes)
  const fabric = devices.filter(d => d.subLayer === 'spine' || d.subLayer === 'leaf')
  expect(fabric.length, `${vendor} ${useCase} has a fabric`).toBeGreaterThan(0)
  const withPfc = fabric.filter(d => extractFacts(configs[d.id] ?? '', factPlatform(d)).pfc.state === 'present')
  return { fabric, withPfc, devices, configs }
}

describe('lossless QoS follows the inputs, not the vendor (AQ6)', () => {
  it('the rule: GPU always, HPC / AI or storage on any other design, nothing else', () => {
    expect(needsLosslessFabric('gpu')).toBe(true)
    expect(needsLosslessFabric('dc')).toBe(false)
    expect(needsLosslessFabric('dc', ['hpc'])).toBe(true)
    expect(needsLosslessFabric('multisite', ['hpc'])).toBe(true)
    expect(needsLosslessFabric('dc', ['voice', 'video', 'internet'])).toBe(false)
    expect(needsLosslessFabric('dc', ['storage'])).toBe(true)
  })

  for (const vendor of VENDORS) {
    it(`${vendor}: a general-purpose DC fabric carries no PFC`, () => {
      const { withPfc } = fabricPfc(vendor, 'dc', [])
      expect(withPfc.map(d => d.hostname)).toEqual([])
    })

    it(`${vendor}: selecting HPC / AI makes every DC fabric device lossless`, () => {
      const { fabric, withPfc, devices, configs } = fabricPfc(vendor, 'dc', ['hpc'])
      expect(withPfc.length).toBe(fabric.length)
      // and the validator holds it to the same standard as a GPU fabric
      const v09 = validateConfigs({ configs, devices, useCase: 'dc', appTypes: ['hpc'] }).checks.find(c => c.id === 'V-09')!
      expect(v09.severity).not.toBe('fail')
      expect(v09.severity).not.toBe('info')
    })

    it(`${vendor}: a GPU fabric is lossless without any app type`, () => {
      const { fabric, withPfc } = fabricPfc(vendor, 'gpu', [])
      expect(withPfc.length).toBe(fabric.length)
    })
  }

  it('the validator skips V-09 on a general-purpose DC', () => {
    const { devices, configs } = fabricPfc('Cisco', 'dc', [])
    const v09 = validateConfigs({ configs, devices, useCase: 'dc' }).checks.find(c => c.id === 'V-09')!
    expect(v09.severity).toBe('info')
  })
})

// AQ8 — storage: one no-drop class shared by RoCE and NVMe/RoCE, on every
// fabric port. CS6 (DSCP 48) carries CNP and the routing protocols.
describe('storage QoS (AQ8)', () => {
  const APPS: AppType[][] = [['storage'], ['hpc'], ['storage', 'hpc']]

  for (const vendor of VENDORS) {
    it(`${vendor}: storage is lossless on spines and leaves, alone or with HPC`, () => {
      for (const apps of APPS) {
        const { fabric, withPfc, devices, configs } = fabricPfc(vendor, 'dc', apps)
        expect(withPfc.length).toBe(fabric.length)
        const v09 = validateConfigs({ configs, devices, useCase: 'dc', appTypes: apps }).checks.find(c => c.id === 'V-09')!
        expect(v09.severity).toBe('pass')
      }
    })

    it(`${vendor}: only priority 3 is ever paused, never the CS6 control class`, () => {
      const { fabric, configs } = fabricPfc(vendor, 'dc', ['storage', 'hpc'])
      for (const d of fabric) {
        const cfg = stripComments(configs[d.id])
        expect(cfg).not.toMatch(/priority 6 no-drop|pfc-cos 6|code-point 110000 pfc|priorities .*6|flow-control priority 6/)
        expect((cfg.match(/no-loss$/gm) ?? []).length).toBeLessThanOrEqual(1)
      }
    })
  }

  // Trailing port number of an interface name.
  const num = (n: string) => Number(n.match(/(\d+)$/)![1])
  const RANGE: Record<string, RegExp> = {
    Cisco: /interface Ethernet1\/1-(\d+)\n\s+priority-flow-control mode on/,
    Arista: /interface Ethernet\S*?1-(\d+)\n\s+service-profile GPU-LOSSLESS/,
    'Dell EMC': /interface range ethernet 1\/1\/1-1\/1\/(\d+)\n\s+trust dscp/,
    'HPE Aruba': /interface 1\/1\/1-1\/1\/(\d+)\n\s+flow-control priority 3/,
  }
  for (const [vendor, re] of Object.entries(RANGE)) {
    it(`${vendor}: PFC covers every spine-leaf port, not just the host block`, () => {
      const { devices, configs } = fabricPfc(vendor, 'dc', ['storage'])
      const links = physicalPortMap(devices, 'dc').filter(p => p.kind === 'fabric')
      expect(links.length).toBeGreaterThan(0)
      for (const l of links) for (const end of [l.a, l.b]) {
        const d = devices.find(x => x.hostname === end.device)!
        const max = Number(configs[d.id].match(re)?.[1] ?? 0)
        expect(max, `${d.hostname} ${end.iface}`).toBeGreaterThanOrEqual(num(end.iface))
      }
    })
  }

  it('NX-OS attaches every QoS policy it defines, and classifies decapsulated VXLAN traffic', () => {
    for (const apps of [[], ...APPS]) {
      const { devices, configs } = fabricPfc('Cisco', 'dc', apps)
      for (const d of devices.filter(x => x.subLayer === 'leaf' || x.subLayer === 'spine')) {
        const cfg = configs[d.id]
        for (const m of cfg.matchAll(/^policy-map type (?:qos|queuing|network-qos) (\S+)/gm)) {
          expect(cfg, `${d.hostname} ${m[1]}`).toMatch(new RegExp(`service-policy type .*\\b${m[1]}\\b`))
        }
        // Nexus 9000 accepts only its own queue classes in a queuing policy.
        expect(cfg).not.toMatch(/class type queuing (?!c-out-8q-)/)
        if (apps.length && d.subLayer === 'leaf') expect(cfg).toMatch(/interface nve1\n\s+service-policy type qos input/)
      }
    }
  })

  it('V-09 fails a leaf whose PFC range stops at the host block', () => {
    const { devices, configs } = fabricPfc('Cisco', 'dc', ['storage'])
    const leaf = devices.find(d => d.subLayer === 'leaf')!
    const cut = { ...configs, [leaf.id]: configs[leaf.id].replace(/interface Ethernet1\/1-\d+(\n\s+priority-flow-control)/, 'interface Ethernet1/1-48$1') }
    const v09 = validateConfigs({ configs: cut, devices, useCase: 'dc', appTypes: ['storage'] }).checks.find(c => c.id === 'V-09')!
    expect(v09.severity).toBe('fail')
    expect(v09.detail).toMatch(/does not cover every fabric uplink on 1 device/)
  })

  it('platforms with no lossless generator say so, and V-09 reports it', () => {
    const { devices, configs, withPfc } = fabricPfc('Nokia', 'dc', ['storage'])
    expect(withPfc).toEqual([])
    expect(configs[devices.find(d => d.subLayer === 'leaf')!.id]).toContain('NOT generated for SR Linux')
    expect(validateConfigs({ configs, devices, useCase: 'dc', appTypes: ['storage'] }).checks.find(c => c.id === 'V-09')!.severity).toBe('fail')
  })
})
