import type { ScoutingDatabase } from '../../lib/db/collections'

const pendingWrites = new WeakMap<ScoutingDatabase, Promise<unknown>>()

/** Finish a received transfer before taking the snapshot for a local event deletion. */
export async function runEventDataWrite<T>(db: ScoutingDatabase, write: () => Promise<T>): Promise<T> {
  const previous = pendingWrites.get(db) ?? Promise.resolve()
  const pending = previous.then(write, write)
  pendingWrites.set(db, pending)

  try {
    return await pending
  } finally {
    if (pendingWrites.get(db) === pending) pendingWrites.delete(db)
  }
}
