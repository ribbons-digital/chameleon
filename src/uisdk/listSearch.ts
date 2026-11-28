import { fuzzyScore } from '@ui-sdk/react/text-match'
import type { ListEntry } from './viewNodes'

/** Ranks entries by a search, best match first. An empty search keeps the order. */
export function searchEntries(entries: ListEntry[], query: string): ListEntry[] {
  const text = query.trim()
  if (text === '') return entries
  return entries
    .map((entry, index) => ({
      entry,
      index,
      score: Math.max(fuzzyScore(entry.title, text), ...entry.details.map((detail) => fuzzyScore(detail, text) * 0.9)),
    }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((match) => match.entry)
}
