import type { FormEvent, ReactElement } from 'react'
import { useState } from 'react'
import { Button, Group, Stack, Text, TextInput } from '@mantine/core'
import type { ScoutingDatabase } from '../../lib/db/collections'
import type { EventDocType } from '../../lib/db/schemas/events.schema'
import { handleError } from '../../lib/utils/errorHandler'
import { createCustomEvent, MAX_EVENT_NAME_LENGTH, MAX_EVENT_SEASON, MIN_EVENT_SEASON } from './customEvent'

export function CustomEventForm({ db, onCreated, onCancel }: {
  db: ScoutingDatabase
  onCreated: (event: EventDocType) => void
  onCancel: () => void
}): ReactElement {
  const [name, setName] = useState('')
  const [season, setSeason] = useState(String(new Date().getFullYear()))
  const [attempted, setAttempted] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const seasonYear = Number(season)
  const validSeason = /^\d{4}$/.test(season) && seasonYear >= MIN_EVENT_SEASON && seasonYear <= MAX_EVENT_SEASON

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setAttempted(true)
    if (isSaving || !name.trim() || !validSeason) return

    setIsSaving(true)
    try {
      const saved = await createCustomEvent({ db, name, season: seasonYear })
      onCreated(saved.toJSON())
    } catch (error: unknown) {
      handleError(error, 'Create custom event')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form id="custom-event-form" onSubmit={(event) => void submit(event)} noValidate>
      <Stack gap="sm">
        <Text size="sm" c="slate.3">For BunnyBots and other custom events, scouts enter match and team numbers by hand.</Text>
        <Group align="flex-start" gap="sm">
          <TextInput
            label="Event name"
            placeholder="e.g. BunnyBots"
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            maxLength={MAX_EVENT_NAME_LENGTH}
            error={attempted && !name.trim() ? 'Enter an event name.' : undefined}
            style={{ flex: '1 1 14rem' }}
            autoFocus
            required
            disabled={isSaving}
          />
          <TextInput
            label="Season year"
            value={season}
            onChange={(event) => setSeason(event.currentTarget.value)}
            inputMode="numeric"
            maxLength={4}
            error={attempted && !validSeason ? `Enter a year from ${MIN_EVENT_SEASON} to ${MAX_EVENT_SEASON}.` : undefined}
            style={{ flex: '1 1 8rem' }}
            required
            disabled={isSaving}
          />
        </Group>
        <Group gap="sm">
          <Button type="submit" loading={isSaving}>Create and use event</Button>
          <Button variant="default" onClick={onCancel} disabled={isSaving}>Cancel</Button>
        </Group>
      </Stack>
    </form>
  )
}
