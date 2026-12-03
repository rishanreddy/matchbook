import type { ScoutingDatabase } from '../../lib/db/collections'
import { useEventStore } from '../../stores/useEventStore'
import { runEventDataWrite } from './eventDataWrites'
import { getEventDraftKeys } from './scoutingDrafts'

export type EventDataCounts = {
  matches: number
  assignments: number
  observations: number
  drafts: number
}

async function findEventData(db: ScoutingDatabase, eventId: string) {
  const [matches, assignments, observations] = await Promise.all([
    db.collections.matches.find({ selector: { eventId } }).exec(),
    db.collections.assignments.find({ selector: { eventKey: eventId } }).exec(),
    db.collections.scoutingData.find({ selector: { eventId } }).exec(),
  ])
  return { matches, assignments, observations }
}

export async function countEventData(db: ScoutingDatabase, eventId: string): Promise<EventDataCounts> {
  const data = await findEventData(db, eventId)
  return {
    matches: data.matches.length,
    assignments: data.assignments.length,
    observations: data.observations.length,
    drafts: getEventDraftKeys(eventId).length,
  }
}

async function deleteEventData(db: ScoutingDatabase, eventId: string): Promise<EventDataCounts> {
  const data = await findEventData(db, eventId)
  const drafts = getEventDraftKeys(eventId)
  const results = await Promise.allSettled([
    db.collections.matches.bulkRemove(data.matches),
    db.collections.assignments.bulkRemove(data.assignments),
    db.collections.scoutingData.bulkRemove(data.observations),
  ])
  const errors = results.flatMap((result) => result.status === 'rejected' ? [result.reason] : result.value.error)
  if (errors.length > 0) {
    throw new Error('Some event data could not be deleted. Try again to clear the remaining data.', { cause: errors })
  }

  drafts.forEach((key) => localStorage.removeItem(key))
  return {
    matches: data.matches.length,
    assignments: data.assignments.length,
    observations: data.observations.length,
    drafts: drafts.length,
  }
}

export function clearLocalEventData(db: ScoutingDatabase, eventId: string): Promise<EventDataCounts> {
  return runEventDataWrite(db, () => deleteEventData(db, eventId))
}

export async function removeLocalEvent({ db, eventId, deleteAssociatedData }: {
  db: ScoutingDatabase
  eventId: string
  deleteAssociatedData: boolean
}): Promise<EventDataCounts> {
  return runEventDataWrite(db, async () => {
    const deleted = deleteAssociatedData
      ? await deleteEventData(db, eventId)
      : { matches: 0, assignments: 0, observations: 0, drafts: 0 }

    // Keep the event available for a retry if removing its data fails.
    const event = await db.collections.events.findOne(eventId).exec()
    await event?.remove()

    const selection = useEventStore.getState()
    if (selection.currentEventId === eventId) selection.clearCurrentEvent()
    return deleted
  })
}
