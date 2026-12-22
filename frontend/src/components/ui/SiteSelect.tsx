import type { BOMDevice } from '@/types'

interface Props {
  /** The design split per data centre (`siteGroups`). */
  sites: BOMDevice[][]
  /** 'all' or the 0-based site number as text. */
  value: string
  onChange: (value: string) => void
  /** Offered first when the view can show every site together. */
  allLabel?: string
}

/** Chooses which data centre of a multisite design to look at; nothing for one fabric. */
export function SiteSelect({ sites, value, onChange, allLabel }: Props) {
  if (sites.length < 2) return null
  return (
    <label className="flex items-center gap-2 text-xs text-gray-400">
      <span className="font-semibold uppercase tracking-wider text-gray-500">Data centre</span>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-xs text-gray-200"
      >
        {allLabel && <option value="all">{allLabel} ({sites.length})</option>}
        {sites.map(g => (
          <option key={g[0].site} value={String(g[0].site)}>
            {g[0].hostname.match(/^(.*-S\d+)-/)?.[1] ?? `Site ${g[0].site! + 1}`}
          </option>
        ))}
      </select>
    </label>
  )
}
