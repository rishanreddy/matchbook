import type { ScoutingDatabase } from '../../lib/db/collections'

const CUSTOM_EVENT_PREFIX = 'custom-'
export const MAX_EVENT_NAME_LENGTH = 256
export const MIN_EVENT_SEASON = 1990
export const MAX_EVENT_SEASON = 2100

export function isCustomEventId(id: string): boolean {
  return id.startsWith(CUSTOM_EVENT_PREFIX)
}

export async function createCustomEvent({ db, name, season }: {
  db: ScoutingDatabase
  name: string
  season: number
}) {
  const trimmedName = name.trim()
  if (!trimmedName || trimmedName.length > MAX_EVENT_NAME_LENGTH) {
    throw new Error(`Enter an event name of up to ${MAX_EVENT_NAME_LENGTH} characters.`)
  }
  if (!Number.isInteger(season) || season < MIN_EVENT_SEASON || season > MAX_EVENT_SEASON) {
    throw new Error(`Enter a season year between ${MIN_EVENT_SEASON} and ${MAX_EVENT_SEASON}.`)
  }

  const now = new Date().toISOString()
  // Use the same event record in every transfer, with an ID outside the TBA key namespace.
  return db.collections.events.insert({
    id: `${CUSTOM_EVENT_PREFIX}${crypto.randomUUID()}`,
    name: trimmedName,
    season,
    startDate: '',
    endDate: '',
    syncedAt: now,
    createdAt: now,
  })
}
