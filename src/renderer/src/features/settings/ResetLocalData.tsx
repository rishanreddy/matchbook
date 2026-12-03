import type { FormEvent, ReactElement } from 'react'
import { useState } from 'react'
import { Button, Group, Modal, Stack, Text, TextInput } from '@mantine/core'
import { IconTrash } from '@tabler/icons-react'
import { handleError } from '../../lib/utils/errorHandler'

export function ResetLocalData(): ReactElement | null {
  const [opened, setOpened] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [resetting, setResetting] = useState(false)
  const api = window.electronAPI
  if (!api) return null

  const confirmed = confirmation.trim().toUpperCase() === 'RESET'

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!api || !confirmed || resetting) return

    setResetting(true)
    try {
      await api.resetLocalData()
    } catch (error: unknown) {
      handleError(error, 'Reset Matchbook data')
      setResetting(false)
    }
  }

  function close(): void {
    if (resetting) return
    setOpened(false)
    setConfirmation('')
  }

  return (
    <>
      <Button
        color="danger"
        variant="light"
        leftSection={<IconTrash size={16} />}
        onClick={() => setOpened(true)}
      >
        Reset all local data
      </Button>
      <Modal
        opened={opened}
        onClose={close}
        title="Reset all local data?"
        centered
        closeOnClickOutside={!resetting}
        closeOnEscape={!resetting}
        withCloseButton={!resetting}
      >
        <form onSubmit={(event) => void submit(event)}>
          <Stack gap="md">
            <Text size="sm">
              This permanently deletes this laptop’s events, scouting entries, drafts, forms, assignments, queued sync uploads, and settings. Matchbook will reopen at first-time setup.
            </Text>
            <Text size="sm" c="slate.3">
              Other laptops and exported files keep their copies. To save a backup first, export one from Sync Data.
            </Text>
            <TextInput
              label="Type RESET to confirm"
              value={confirmation}
              onChange={(event) => setConfirmation(event.currentTarget.value)}
              autoComplete="off"
              disabled={resetting}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={close} disabled={resetting} data-autofocus>Cancel</Button>
              <Button type="submit" color="danger" disabled={!confirmed} loading={resetting}>Reset Matchbook</Button>
            </Group>
          </Stack>
        </form>
      </Modal>
    </>
  )
}
