export function scoutingDraftPrefix(eventId: string | null): string {
  return `scout_draft_${eventId ?? 'none'}_`
}

export function getEventDraftKeys(eventId: string): string[] {
  const prefix = scoutingDraftPrefix(eventId)
  const keys: string[] = []
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key?.startsWith(prefix)) keys.push(key)
  }
  return keys
}
