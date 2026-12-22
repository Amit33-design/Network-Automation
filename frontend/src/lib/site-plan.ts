/**
 * NetDesign AI: identity of each data centre in a multisite design (AQ18)
 * =======================================================================
 * Site 1 uses the documented address plan. Every later site is the same design
 * moved into one /16 of its own, so its loopbacks, tunnel endpoints and links
 * can never clash with another site's and one prefix describes the whole site
 * to the WAN. AS numbers move with it: with the same spine ASN at two sites,
 * BGP loop prevention would drop every route between them.
 *
 * The allocators keep working in the site 1 plan; `readdress` moves their
 * result. It is idempotent, so a value may pass through it twice.
 */
import type { BOMDevice } from '@/types'

/** 10.160.0.0/11 holds 32 blocks; the first belongs to nobody (site 1 uses the standard plan). */
export const MAX_FABRIC_SITES = 32
const SITE_BLOCK_BASE = 160

/**
 * Where each /16 of the standard plan lands in a site's /16, as a third-octet
 * offset. Loopbacks and VTEPs come first so one /19 covers both.
 */
const THIRD_OCTET: Record<string, number> = { 255: 0, 254: 16, 253: 32, 98: 48, 97: 64, 96: 80, 99: 128 }
/** Loopbacks past a role's 254th device (10.128.0.0/14) keep two /24s per role. */
const OVERFLOW_OCTET = 224

/** The devices of the same data centre; the whole list when the design has one fabric. */
export function siteScope(dev: BOMDevice, all: BOMDevice[]): BOMDevice[] {
  return dev.site === undefined ? all : all.filter(d => d.site === dev.site)
}

/** The design split into its fabrics: one entry unless it is multisite. */
export function siteGroups(all: BOMDevice[]): BOMDevice[][] {
  const by = new Map<number, BOMDevice[]>()
  for (const d of all) by.set(d.site ?? 0, [...(by.get(d.site ?? 0) ?? []), d])
  return [...by.values()]
}

/** Marks an address or ASN that belongs to another site, so `readdress` leaves it alone. */
const FINAL = '\u00a7'
export const finalValue = (v: string | number) => `${FINAL}${v}`

function siteIp(site: number, a: number, b: number, c: number): string {
  if (a >= 128 && a <= 131) {
    const n = (a - 128) * 65536 + b * 256 + c
    const slot = Math.floor(n / 16384)
    return `10.${SITE_BLOCK_BASE + site}.${OVERFLOW_OCTET + slot * 2 + Math.floor((n % 16384) / 256)}.${c}`
  }
  return `10.${SITE_BLOCK_BASE + site}.${THIRD_OCTET[a] + b}.${c}`
}

/** Private AS numbers are 4-byte past site 1: the 2-byte range is too small for 32 fabrics. */
export function siteAsn(asn: number, site: number | undefined): number {
  return site ? 4200000000 + site * 1000 + (asn - 65000) : asn
}

/** Words that introduce an AS number in the seven fabric dialects and the WAN routers. */
const ASN_CONTEXT = /((?:remote-as|remote-AS-number|autonomous-system|AS-number|local-as|peer-as|router bgp|redistribute bgp)\s+)(65[0-4]\d\d)\b(?![:.])/g

/**
 * Values that differ per building: provider circuits, the public block and the
 * out-of-band network. The company's public AS number is the same everywhere.
 */
const SITE_PLACEHOLDER = /<CHANGE-ME-(?=(?:outside|public|isp|oob)[-\d])(?!public-asn)/g

/** Move text written in the standard plan into a site's own block. */
export function readdress(text: string, site: number | undefined): string {
  if (!site) return text.split(FINAL).join('')
  return text
    .replace(/(?<![\d.\u00a7])10\.(255|254|253|99|98|97|96|128|129|130|131)\.(\d{1,3})\.(\d{1,3})(?![\d])/g,
      (_m, a, b, c) => siteIp(site, Number(a), Number(b), Number(c)))
    .replace(SITE_PLACEHOLDER, `<CHANGE-ME-s${site + 1}-`)
    .replace(ASN_CONTEXT, (_m, word, asn) => `${word}${siteAsn(Number(asn), site)}`)
    .split(FINAL).join('')
}

/** `readdress` over every string of a structured view. */
export function readdressAll<T>(value: T, site: number | undefined): T {
  if (!site) return value
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return readdress(v, site)
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === 'object') {
      // Devices are shared references: identity, not addressing.
      if ('subLayer' in v) return v
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
    }
    return v
  }
  return walk(value) as T
}

/** The one prefix that covers a site's loopbacks and tunnel endpoints. */
export function siteAggregate(site: number): { net: string; len: number; mask: string } {
  return site === 0
    ? { net: '10.254.0.0', len: 15, mask: '255.254.0.0' }
    : { net: `10.${SITE_BLOCK_BASE + site}.0.0`, len: 19, mask: '255.255.224.0' }
}

/** The /16 a site's fabric is addressed from, for the IP plan. */
export function siteBlock(site: number): string | undefined {
  return site ? `10.${SITE_BLOCK_BASE + site}.0.0/16` : undefined
}
