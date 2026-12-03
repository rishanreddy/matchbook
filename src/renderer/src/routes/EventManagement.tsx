import type { ReactElement } from 'react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ActionIcon,
  Alert,
  Badge,
  Box,
  Button,
  Card,
  Checkbox,
  Grid,
  Group,
  Modal,
  Select,
  Skeleton,
  SimpleGrid,
  Stack,
  TextInput,
  Text,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core'
import { notify } from '../lib/utils/notify'
import {
  IconAlertTriangle,
  IconCalendarEvent,
  IconExternalLink,
  IconMapPin,
  IconPlus,
  IconSearch,
  IconTrash,
  IconTrophy,
  IconUsers,
  IconX,
} from '@tabler/icons-react'
import { getEvent, getEventMatches, getEventsByYear, getEventTeams } from '../lib/api/tba'
import { formatDateRange } from '../lib/utils/dates'
import type { TBAEvent } from '../types/tba'
import { useDatabaseStore } from '../stores/useDatabase'
import { RouteHelpModal } from '../components/RouteHelpModal'
import { notifyErrorWithRetry } from '../lib/utils/errorHandler'
import { logger } from '../lib/utils/logger'
import { handleError } from '../lib/utils/errorHandler'
import { useEventStore } from '../stores/useEventStore'
import type { EventDocType } from '../lib/db/schemas/events.schema'
import { clearLocalEventData, countEventData, removeLocalEvent, type EventDataCounts } from '../features/events/eventRemoval'
import { CustomEventForm } from '../features/events/CustomEventForm'
import { isCustomEventId } from '../features/events/customEvent'

function getYearOptions(currentYear: number): Array<{ value: string; label: string }> {
  return Array.from({ length: 7 }, (_, index) => {
    const year = currentYear - index
    const value = String(year)
    return { value, label: value }
  })
}

function getEventTypeIcon(eventTypeString: string): ReactElement {
  const lowerType = eventTypeString.toLowerCase()
  
  if (lowerType.includes('championship') || lowerType.includes('cmp')) {
    return <IconTrophy size={16} />
  }
  if (lowerType.includes('district')) {
    return <IconUsers size={16} />
  }
  if (lowerType.includes('regional')) {
    return <IconMapPin size={16} />
  }
  
  return <IconCalendarEvent size={16} />
}

function handleOpenTBA(eventKey: string): void {
  const url = `https://www.thebluealliance.com/event/${eventKey}`
  if (window.electronAPI?.openExternal) {
    void window.electronAPI.openExternal(url)
  } else {
    window.open(url, '_blank', 'noopener,noreferrer')
  }
}

export function EventManagement(): ReactElement {
  const db = useDatabaseStore((state) => state.db)
  const currentYear = new Date().getFullYear()
  const fallbackYear = currentYear
  const yearOptions = getYearOptions(currentYear)
  const [selectedYear, setSelectedYear] = useState<string>(String(fallbackYear))
  const [events, setEvents] = useState<TBAEvent[]>([])
  const [storedEvents, setStoredEvents] = useState<EventDocType[]>([])
  const [searchQuery, setSearchQuery] = useState<string>('')
  const [selectedEventType, setSelectedEventType] = useState<string>('all')
  const [importedEventKeys, setImportedEventKeys] = useState<Set<string>>(new Set())
  const [isFetchingEvents, setIsFetchingEvents] = useState<boolean>(false)
  const [importingEventKeys, setImportingEventKeys] = useState<Set<string>>(new Set())
  const currentEventId = useEventStore((state) => state.currentEventId)
  const setCurrentEvent = useEventStore((state) => state.setCurrentEvent)
  const clearCurrentEvent = useEventStore((state) => state.clearCurrentEvent)
  const [showCustomEventForm, setShowCustomEventForm] = useState(false)
  const createButton = useRef<HTMLButtonElement>(null)
  const [pendingAction, setPendingAction] = useState<{
    kind: 'clear' | 'remove'
    event: Pick<EventDocType, 'id' | 'name'>
    counts: EventDataCounts
  } | null>(null)
  const [deleteAssociatedData, setDeleteAssociatedData] = useState<boolean>(false)
  const [isRemoving, setIsRemoving] = useState<boolean>(false)

  const closeCustomEventForm = (): void => {
    setShowCustomEventForm(false)
    requestAnimationFrame(() => createButton.current?.focus())
  }

  const useCreatedEvent = (event: EventDocType): void => {
    setCurrentEvent(event.id, event.season)
    closeCustomEventForm()
    notify({ color: 'green', title: 'Event created', message: `${event.name} is now the active event.` })
  }

  const eventTypeOptions = [
    { value: 'all', label: 'All types' },
    ...Array.from(new Set(events.map((event) => event.event_type_string).filter(Boolean)))
      .sort((a, b) => a.localeCompare(b))
      .map((eventType) => ({ value: eventType, label: eventType })),
  ]

  const normalizedSearch = searchQuery.trim().toLowerCase()
  const filteredEvents = events.filter((event) => {
    const location = [event.city, event.state_prov, event.country].filter(Boolean).join(' ')
    const matchesSearch =
      normalizedSearch.length === 0
      || [event.name, event.short_name, event.key, location]
        .filter((value): value is string => Boolean(value))
        .some((value) => value.toLowerCase().includes(normalizedSearch))
    const matchesType = selectedEventType === 'all' || event.event_type_string === selectedEventType

    return matchesSearch && matchesType
  })
  const hasActiveFilters = normalizedSearch.length > 0 || selectedEventType !== 'all'

  const getTbaApiKey = (): string => localStorage.getItem('tba_api_key')?.trim() ?? ''

  const isApiKeyMissing = getTbaApiKey().length === 0

  const storedEventIds = useMemo(() => new Set(storedEvents.map((event) => event.id)), [storedEvents])

  useEffect(() => {
    if (!db) {
      setStoredEvents([])
      return
    }

    const subscription = db.collections.events.find().$.subscribe({
      next: (documents) => {
        const nextEvents = documents
          .map((document) => document.toJSON())
          .sort((left, right) => right.season - left.season || right.startDate.localeCompare(left.startDate))
        setStoredEvents(nextEvents)
      },
      error: (error: unknown) => handleError(error, 'Observe locally saved events'),
    })

    return () => subscription.unsubscribe()
  }, [db])

  const updateImportedStatus = async (fetchedEvents: TBAEvent[]): Promise<void> => {
    if (!db || fetchedEvents.length === 0) {
      return
    }

    const importedKeys = new Set<string>()
    await Promise.all(
      fetchedEvents.map(async (event) => {
        const existing = await db.collections.events.findOne(event.key).exec()
        if (existing) {
          importedKeys.add(event.key)
        }
      }),
    )

    setImportedEventKeys(importedKeys)
  }

  const handleRequestAction = async (kind: 'clear' | 'remove', event: Pick<EventDocType, 'id' | 'name'>): Promise<void> => {
    if (!db) {
      return
    }

    try {
      const counts = await countEventData(db, event.id)
      setDeleteAssociatedData(false)
      setPendingAction({ kind, event, counts })
    } catch (error: unknown) {
      handleError(error, 'Count local event data')
    }
  }

  const handleConfirmAction = async (): Promise<void> => {
    if (!db || !pendingAction || isRemoving) {
      return
    }

    const { kind, event: { id: eventKey, name } } = pendingAction
    const clearOnly = kind === 'clear'
    const deleteData = clearOnly || isCustomEventId(eventKey) || deleteAssociatedData
    setIsRemoving(true)

    try {
      const deleted = clearOnly
        ? await clearLocalEventData(db, eventKey)
        : await removeLocalEvent({ db, eventId: eventKey, deleteAssociatedData: deleteData })
      if (!clearOnly) {
        setImportedEventKeys((prev) => {
          const next = new Set(prev)
          next.delete(eventKey)
          return next
        })
      }

      const title = clearOnly ? 'Event data cleared' : 'Event removed'
      logger.info(title, { eventKey, deleteData, ...deleted })
      notify({
        color: 'green',
        title,
        message: clearOnly
          ? `You can start scouting ${name} again.`
          : deleteData ? `Removed ${name} and its data from this laptop.` : `Removed ${name} from the event list. Its data is still on this laptop.`,
      })

      setPendingAction(null)
    } catch (error: unknown) {
      handleError(error, clearOnly ? 'Clear event data' : 'Remove event')
    } finally {
      setIsRemoving(false)
    }
  }

  const handleFetchEvents = async (): Promise<void> => {
    const tbaApiKey = getTbaApiKey()
    if (!tbaApiKey) {
      notify({
        color: 'yellow',
        title: 'TBA API key required',
        message: 'Set your API key in Settings before fetching events.',
      })
      return
    }

    setIsFetchingEvents(true)
    const startedAt = Date.now()
    logger.info('Event fetch started', { year: selectedYear })
    try {
      const parsedYear = Number(selectedYear)
      const fetchedEvents = await getEventsByYear(parsedYear, tbaApiKey)
      setEvents(fetchedEvents)
      await updateImportedStatus(fetchedEvents)
      logger.info('Event fetch completed', {
        year: parsedYear,
        eventCount: fetchedEvents.length,
        elapsedMs: Date.now() - startedAt,
      })
      notify({
        color: 'green',
        title: 'Events fetched',
        message: `Loaded ${fetchedEvents.length} events for ${parsedYear}.`,
      })
    } catch (error: unknown) {
      logger.error('Event fetch failed', { year: selectedYear, elapsedMs: Date.now() - startedAt, error }, 'events')
      notifyErrorWithRetry(error, 'Retry Fetch', () => {
        void handleFetchEvents()
      }, 'Event fetch')
    } finally {
      setIsFetchingEvents(false)
    }
  }

  const handleImportEvent = async (event: TBAEvent): Promise<void> => {
    if (!db) {
      notify({
        color: 'red',
        title: 'Database unavailable',
        message: 'Please wait for database initialization and try again.',
      })
      return
    }

    const tbaApiKey = getTbaApiKey()
    if (!tbaApiKey) {
      notify({
        color: 'yellow',
        title: 'TBA API key required',
        message: 'Set your API key in Settings before importing events.',
      })
      return
    }

    setImportingEventKeys((prev) => new Set(prev).add(event.key))
    const startedAt = Date.now()
    logger.info('Event import started', { eventKey: event.key })
    try {
      const alreadyImported = await db.collections.events.findOne(event.key).exec()
      const [eventDetails, matches, teams] = await Promise.all([
        getEvent(event.key, tbaApiKey),
        getEventMatches(event.key, tbaApiKey),
        getEventTeams(event.key, tbaApiKey).catch(() => null),
      ])

      const now = new Date().toISOString()

      const sortedMatches = [...matches].sort((a, b) => a.match_number - b.match_number)
      const importedMatchKeys = new Set(sortedMatches.map((match) => match.key))

      await Promise.all(
        sortedMatches.map(async (match) => {
          await db.collections.matches.upsert({
            key: match.key,
            eventId: eventDetails.key,
            matchNumber: match.match_number,
            compLevel: match.comp_level,
            predictedTime: match.predicted_time
              ? new Date(match.predicted_time * 1000).toISOString()
              : new Date(0).toISOString(),
            redAlliance: match.alliances.red.team_keys,
            blueAlliance: match.alliances.blue.team_keys,
            createdAt: now,
          })
        }),
      )

      const existingMatchDocs = await db.collections.matches.find({ selector: { eventId: eventDetails.key } }).exec()
      const staleMatchDocs = existingMatchDocs.filter((doc) => !importedMatchKeys.has(doc.primary))
      await Promise.all(staleMatchDocs.map(async (doc) => await doc.remove()))

      const staleMatchKeys = new Set(staleMatchDocs.map((doc) => doc.primary))
      if (staleMatchKeys.size > 0) {
        const staleAssignmentDocs = await db.collections.assignments.find({ selector: { eventKey: eventDetails.key } }).exec()
        await Promise.all(
          staleAssignmentDocs
            .filter((doc) => staleMatchKeys.has(doc.toJSON().matchKey))
            .map(async (doc) => await doc.remove()),
        )
      }

      await db.collections.events.upsert({
        id: eventDetails.key,
        name: eventDetails.short_name ?? eventDetails.name,
        season: eventDetails.year,
        startDate: eventDetails.start_date,
        endDate: eventDetails.end_date,
        syncedAt: now,
        createdAt: alreadyImported?.toJSON().createdAt ?? now,
      })

      setImportedEventKeys((prev) => new Set(prev).add(event.key))
      logger.info('Event import completed', {
        eventKey: eventDetails.key,
        matchCount: sortedMatches.length,
        staleMatchesRemoved: staleMatchDocs.length,
        teamCount: teams?.length ?? 0,
        teamsAvailable: teams !== null,
        elapsedMs: Date.now() - startedAt,
      })
      notify({
        color: 'green',
        title: alreadyImported ? 'Event re-synced' : 'Event imported',
        message: `${alreadyImported ? 'Updated' : 'Imported'} ${sortedMatches.length} matches, removed ${staleMatchDocs.length} stale matches, and ${teams ? `fetched ${teams.length} teams` : 'skipped team list fetch'} for ${eventDetails.short_name ?? eventDetails.name}.`,
      })
    } catch (error: unknown) {
      logger.error('Event import failed', { eventKey: event.key, elapsedMs: Date.now() - startedAt, error }, 'events')
      notifyErrorWithRetry(error, 'Retry Import', () => {
        void handleImportEvent(event)
      }, 'Event import')
    } finally {
      setImportingEventKeys((prev) => {
        const next = new Set(prev)
        next.delete(event.key)
        return next
      })
    }
  }

  const clearingEvent = pendingAction?.kind === 'clear'
  const removingCustomEvent = pendingAction?.kind === 'remove' && isCustomEventId(pendingAction.event.id)
  const counts = pendingAction?.counts

  return (
    <Stack gap="xl" className="container-wide">
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <Title order={2} c="slate.0" data-tour="event-management" style={{ letterSpacing: '-0.02em' }}>
          Event Management
        </Title>
        <RouteHelpModal
          title="Set up an event"
          description="Create a custom event offline or import a match schedule from The Blue Alliance."
          steps={[
            { title: 'Create an event', description: 'Enter a name and season. Scouts enter match and team numbers on the scouting screen.' },
            { title: 'Import an event', description: 'Fetch events by season and import your match schedule.' },
            { title: 'Choose the active event', description: 'Use any saved event to switch where new scouting is recorded.' },
          ]}
          tips={[
            { text: 'Set your TBA API key in Settings before importing.' },
            { text: 'Re-importing updates stale matches and assignments safely.' },
          ]}
          tooltipLabel="How event setup works"
          color="frc-blue"
        />
      </Group>

      <Card p="lg" radius="lg" className="surface-card">
        <Stack gap="md">
          <Group justify="space-between" align="flex-start" wrap="wrap" gap="xs">
            <Box>
              <Title order={3} size="h4" c="slate.0">
                Events on this laptop
              </Title>
              <Text size="sm" c="slate.4" mt={4}>
                Create a custom event or switch between saved events.
              </Text>
            </Box>
            <Group gap="sm">
              {currentEventId && (
                <Button variant="default" size="xs" leftSection={<IconX size={14} />} onClick={clearCurrentEvent}>
                  Clear active event
                </Button>
              )}
              <Button
                ref={createButton}
                leftSection={<IconPlus size={16} />}
                onClick={() => setShowCustomEventForm(true)}
                disabled={!db || showCustomEventForm}
                aria-expanded={showCustomEventForm}
                aria-controls={showCustomEventForm ? 'custom-event-form' : undefined}
              >
                Create custom event
              </Button>
            </Group>
          </Group>

          {showCustomEventForm && db && (
            <CustomEventForm db={db} onCancel={closeCustomEventForm} onCreated={useCreatedEvent} />
          )}
          {storedEvents.length > 0 && <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
            {storedEvents.map((event) => {
              const isCurrent = currentEventId === event.id
              const custom = isCustomEventId(event.id)
              const dates = event.startDate && event.endDate ? formatDateRange(event.startDate, event.endDate) : null
              const busy = isRemoving || importingEventKeys.has(event.id)

              return (
                <Card key={event.id} p="md" radius="md" withBorder>
                  <Stack gap="sm">
                    <Group justify="space-between" align="flex-start" wrap="nowrap">
                      <Text fw={600} c="slate.0" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                        {event.name}
                      </Text>
                      {isCurrent && <Badge color="green" variant="light">Current event</Badge>}
                    </Group>
                    {!custom && <Text size="xs" c="slate.4" className="mono-number">{event.id}</Text>}
                    <Text size="sm" c="slate.2">
                      {custom && 'Custom event · '}{event.season} season{dates && ` · ${dates}`}
                    </Text>
                    <Group gap="xs" wrap="wrap">
                      <Button
                        variant={isCurrent ? 'default' : 'filled'}
                        onClick={() => isCurrent ? clearCurrentEvent() : setCurrentEvent(event.id, event.season)}
                      >
                        {isCurrent ? 'Unselect event' : 'Use this event'}
                      </Button>
                      <Button
                        variant="default"
                        onClick={() => void handleRequestAction('clear', event)}
                        aria-label={`Clear event data for ${event.name}`}
                        disabled={busy}
                      >
                        Clear event data
                      </Button>
                      <Button
                        variant="light"
                        color="red"
                        leftSection={<IconTrash size={16} />}
                        onClick={() => void handleRequestAction('remove', event)}
                        aria-label={`Remove ${event.name}`}
                        disabled={busy}
                      >
                        Remove event
                      </Button>
                    </Group>
                  </Stack>
                </Card>
              )
            })}
          </SimpleGrid>}
        </Stack>
      </Card>

      <Card
        p="xl"
        radius="lg"
        style={{
          background: 'linear-gradient(145deg, rgba(21, 28, 40, 0.8) 0%, rgba(15, 21, 32, 0.9) 100%)',
          border: '1px solid rgba(148, 163, 184, 0.14)',
          boxShadow: '0 4px 16px rgba(0, 0, 0, 0.3), 0 0 0 1px rgba(255, 255, 255, 0.02) inset',
          transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        }}
        className="hover:border-[rgba(154, 166, 182, 0.22)] hover:shadow-[0_8px_24px_rgba(0,0,0,0.4),0_0_0_1px_rgba(255,255,255,0.04)_inset,0_0_32px_rgba(154, 166, 182, 0.08)]"
      >
        <Stack gap="lg">
          <Group gap="xs" align="center">
            <Box
              style={{
                width: '4px',
                height: '18px',
                background: 'linear-gradient(180deg, var(--accent), #0d7de6)',
                borderRadius: '2px',
                boxShadow: '0 0 8px rgba(154, 166, 182, 0.4)',
              }}
            />
            <Text fw={700} c="slate.0" size="lg" style={{ letterSpacing: '-0.01em' }}>
              Import Events from TBA
            </Text>
          </Group>
          
          <Text size="sm" c="slate.4" style={{ marginTop: '-0.5rem' }}>
            {isApiKeyMissing
              ? 'Add a Blue Alliance API key in Settings to fetch and import schedules.'
              : 'Fetch events by season, then import the schedules you need.'}
          </Text>

          <Box
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: '1rem',
              alignItems: 'flex-end',
            }}
          >
            <Select
              label="Season Year"
              description="Most recent seasons are listed first"
              data={yearOptions}
              value={selectedYear}
              onChange={(value) => setSelectedYear(value ?? String(fallbackYear))}
              w="100%"
            />
            <Box style={{ display: 'flex', justifyContent: 'flex-end', width: '100%' }}>
              <Tooltip label="Fetch available events from The Blue Alliance">
                <Button
                  onClick={() => void handleFetchEvents()}
                  loading={isFetchingEvents}
                  size="md"
                  fw={700}
                  style={{
                    width: '100%',
                    maxWidth: 260,
                    letterSpacing: '0.01em',
                    transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                  }}
                  className="active:scale-[0.97]"
                >
                  Fetch Events
                </Button>
              </Tooltip>
            </Box>
          </Box>
        </Stack>
      </Card>

      <Group align="flex-end" wrap="wrap" grow style={{ gap: '1rem' }}>
        <TextInput
          label="Search events"
          placeholder="Search events by name, key, or location..."
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.currentTarget.value)}
          leftSection={<IconSearch size={16} />}
          rightSection={searchQuery.length > 0 ? (
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label="Clear search"
              onClick={() => setSearchQuery('')}
              style={{ transition: 'all 0.2s ease' }}
              className="hover:bg-slate-700"
            >
              <IconX size={16} />
            </ActionIcon>
          ) : undefined}
        />
        <Select
          label="Event type"
          data={eventTypeOptions}
          value={selectedEventType}
          onChange={(value) => setSelectedEventType(value ?? 'all')}
        />
      </Group>

      {hasActiveFilters && (
        <Text size="sm" c="slate.4" fw={500}>
          Showing {filteredEvents.length} of {events.length} events
        </Text>
      )}

      {isFetchingEvents ? (
        <Grid>
          {['a', 'b', 'c', 'd'].map((placeholder) => (
            <Grid.Col key={placeholder} span={{ base: 12, md: 6 }}>
              <Card
                withBorder
                radius="md"
                p="lg"
                style={{
                  background: 'rgba(21, 28, 40, 0.4)',
                  borderColor: 'rgba(148, 163, 184, 0.1)',
                }}
              >
                <Skeleton height={120} radius="md" />
              </Card>
            </Grid.Col>
          ))}
        </Grid>
      ) : events.length === 0 ? (
        <Card
          p="xl"
          radius="lg"
          style={{
            background: 'linear-gradient(145deg, rgba(21, 28, 40, 0.6) 0%, rgba(15, 21, 32, 0.7) 100%)',
            border: '1px solid rgba(148, 163, 184, 0.1)',
            textAlign: 'center',
          }}
        >
          <Stack gap="md" align="center">
            <ThemeIcon size={64} radius="xl" variant="light" color="slate">
              <IconCalendarEvent size={32} />
            </ThemeIcon>
            <Box>
              <Text fw={600} size="lg" c="slate.1" mb="xs">
                No Events Fetched
              </Text>
              <Text size="sm" c="slate.4">
                Select a year and click "Fetch Events" to load events from The Blue Alliance.
              </Text>
            </Box>
          </Stack>
        </Card>
      ) : filteredEvents.length === 0 ? (
        <Card
          p="xl"
          radius="lg"
          style={{
            background: 'linear-gradient(145deg, rgba(21, 28, 40, 0.6) 0%, rgba(15, 21, 32, 0.7) 100%)',
            border: '1px solid rgba(148, 163, 184, 0.1)',
            textAlign: 'center',
          }}
        >
          <Stack gap="md" align="center">
            <ThemeIcon size={64} radius="xl" variant="light" color="slate">
              <IconSearch size={32} />
            </ThemeIcon>
            <Box>
              <Text fw={600} size="lg" c="slate.1" mb="xs">
                No Matching Events
              </Text>
              <Text size="sm" c="slate.4">
                Try adjusting your search or filter to find events.
              </Text>
            </Box>
          </Stack>
        </Card>
      ) : (
        <Grid>
          {filteredEvents.map((event) => {
            const isImported = importedEventKeys.has(event.key) || storedEventIds.has(event.key)
            const isImporting = importingEventKeys.has(event.key)
            const location = [event.city, event.state_prov, event.country].filter(Boolean).join(', ')

            return (
              <Grid.Col key={event.key} span={{ base: 12, md: 6 }}>
                <Card
                  p="lg"
                  radius="md"
                  h="100%"
                  style={{
                    background: 'linear-gradient(145deg, rgba(21, 28, 40, 0.7) 0%, rgba(15, 21, 32, 0.85) 100%)',
                    border: '1px solid rgba(148, 163, 184, 0.12)',
                    boxShadow: '0 2px 12px rgba(0, 0, 0, 0.25)',
                    transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                  }}
                  className="hover:border-[rgba(154, 166, 182, 0.3)] hover:shadow-[0_4px_20px_rgba(0,0,0,0.35)] hover:-translate-y-1"
                >
                  <Stack gap="md">
                    {/* Header with title and TBA link */}
                    <Group justify="space-between" align="flex-start" wrap="nowrap">
                      <Box style={{ flex: 1, minWidth: 0 }}>
                        <Text fw={700} size="lg" lineClamp={2} c="slate.0" style={{ letterSpacing: '-0.01em' }}>
                          {event.short_name ?? event.name}
                        </Text>
                      </Box>
                      <Tooltip label="View on The Blue Alliance">
                        <ActionIcon
                          variant="subtle"
                          color="frc-blue"
                          size="lg"
                          onClick={() => handleOpenTBA(event.key)}
                          aria-label={`Open ${event.key} on TBA`}
                          style={{
                            transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                          }}
                          className="hover:bg-[rgba(154, 166, 182, 0.15)] active:scale-95"
                        >
                          <IconExternalLink size={20} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>

                    {/* Badges row */}
                    <Group gap="xs" wrap="wrap">
                      {isImported && (
                        <Badge
                          color="green"
                          variant="light"
                          leftSection={<Text size="xs">✓</Text>}
                          style={{
                            fontWeight: 600,
                            boxShadow: '0 2px 6px rgba(16, 185, 129, 0.2)',
                          }}
                        >
                          Imported
                        </Badge>
                      )}
                      <Badge
                        color="blue"
                        variant="light"
                        leftSection={getEventTypeIcon(event.event_type_string)}
                        style={{ fontWeight: 600 }}
                      >
                        {event.event_type_string}
                      </Badge>
                      {event.week !== undefined && (
                        <Badge color="cyan" variant="light" style={{ fontWeight: 600 }}>
                          Week {event.week}
                        </Badge>
                      )}
                      {event.district && (
                        <Badge color="grape" variant="light" style={{ fontWeight: 600 }}>
                          {event.district.abbreviation}
                        </Badge>
                      )}
                    </Group>

                    {/* Event details */}
                    <Stack gap="xs">
                      <Group gap="xs" wrap="nowrap">
                        <Text size="sm" c="slate.4" className="mono-number">
                          {event.key}
                        </Text>
                      </Group>
                      <Text size="sm" fw={600} c="slate.1">
                        {formatDateRange(event.start_date, event.end_date)}
                      </Text>
                      {location && (
                        <Text size="sm" c="slate.4" lineClamp={1}>
                          {location}
                        </Text>
                      )}
                    </Stack>

                    <Group mt="xs" gap="xs" wrap="nowrap">
                      <Button
                        onClick={() => void handleImportEvent(event)}
                        loading={isImporting}
                        disabled={pendingAction?.event.id === event.key}
                        variant={isImported ? 'default' : 'filled'}
                        style={{ flex: 1 }}
                      >
                        {isImported ? 'Re-sync' : 'Import event'}
                      </Button>
                      {isImported && (
                        <Tooltip label="Remove this event from this laptop">
                          <ActionIcon
                            variant="default"
                            size="lg"
                            onClick={() => void handleRequestAction('remove', { id: event.key, name: event.short_name ?? event.name })}
                            disabled={isImporting || isRemoving}
                            aria-label={`Remove ${event.short_name ?? event.name}`}
                          >
                            <IconTrash size={18} />
                          </ActionIcon>
                        </Tooltip>
                      )}
                    </Group>
                  </Stack>
                </Card>
              </Grid.Col>
            )
          })}
        </Grid>
      )}

      <Modal
        opened={pendingAction !== null}
        onClose={() => { if (!isRemoving) setPendingAction(null) }}
        title={clearingEvent ? 'Clear event data?' : 'Remove this event?'}
        centered
        closeOnClickOutside={!isRemoving}
        closeOnEscape={!isRemoving}
        withCloseButton={!isRemoving}
      >
        <Stack gap="md">
          <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
            <strong>{pendingAction?.event.name}</strong>{' '}
            {clearingEvent ? 'stays in your event list so you can scout it again.' : 'will be removed from this laptop’s event list.'}
          </Text>

          <Stack gap={4}>
            <Text size="sm" c="slate.3">
              {counts?.matches ?? 0} scheduled {counts?.matches === 1 ? 'match' : 'matches'}
            </Text>
            <Text size="sm" c="slate.3">
              {counts?.assignments ?? 0} scout {counts?.assignments === 1 ? 'assignment' : 'assignments'}
            </Text>
            <Text size="sm" c="slate.3">
              {counts?.observations ?? 0} scouting {counts?.observations === 1 ? 'entry' : 'entries'}
            </Text>
            <Text size="sm" c="slate.3">
              {counts?.drafts ?? 0} unsaved {counts?.drafts === 1 ? 'draft' : 'drafts'}
            </Text>
          </Stack>

          {!clearingEvent && !removingCustomEvent && <Checkbox
            checked={deleteAssociatedData}
            onChange={(check) => setDeleteAssociatedData(check.currentTarget.checked)}
            label="Also delete all associated data"
            description="Delete the local records listed above."
            disabled={isRemoving}
          />}

          {clearingEvent || removingCustomEvent || deleteAssociatedData ? (
            <Alert color="red" variant="light" icon={<IconAlertTriangle size={16} />}>
              This permanently deletes the listed data from this laptop. Other laptops keep their copies and can send them again. Export a backup in Sync Data first if you need a copy.
            </Alert>
          ) : (
            <Text size="sm" c="slate.4">
              You can still review the entries in Review Entries or Analysis and re-import the event later.
            </Text>
          )}

          <Group justify="flex-end" gap="sm">
            <Button variant="default" onClick={() => setPendingAction(null)} disabled={isRemoving}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={isRemoving}
              onClick={() => void handleConfirmAction()}
            >
              {clearingEvent ? 'Clear event data' : removingCustomEvent || deleteAssociatedData ? 'Remove event and data' : 'Remove event'}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  )
}
