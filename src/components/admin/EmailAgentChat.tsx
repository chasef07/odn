'use client'

import { useState, useTransition, type FormEvent } from 'react'
import {
  seedPlaygroundTestPatients,
  sendPlaygroundMessage,
  type PlaygroundMessageInput,
  type SeedResult,
} from '@/app/admin/email-agent/actions'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  PLAYGROUND_PATIENTS,
  PLAYGROUND_PATIENT_KEYS,
  type PlaygroundPatientKey,
} from '@/lib/email-agent/playground/fixtures'
import type { PlaygroundMessage, PlaygroundTurn } from '@/lib/email-agent/playground/turn'
import { AgentTurn, PatientBubble } from './EmailAgentTurn'

const LAST_SYSTEM_EMAILS = ['none', 'maybe', 'approval', 'denial', 'payment', 'update'] as const
type LastSystemEmailChoice = (typeof LAST_SYSTEM_EMAILS)[number]
type Mode = PlaygroundMessageInput['mode']
type Entry = { message: PlaygroundMessage; turn: PlaygroundTurn }

const selectClass =
  'border-input h-9 w-full rounded-md border bg-transparent px-3 text-sm shadow-xs outline-none'

export function EmailAgentChat({ liveAllowed }: { liveAllowed: boolean }) {
  const [patient, setPatient] = useState<PlaygroundPatientKey | 'other'>('approved')
  const [typedFrom, setTypedFrom] = useState('')
  const [lastSystemEmail, setLastSystemEmail] = useState<LastSystemEmailChoice>('approval')
  const [mode, setMode] = useState<Mode>(liveAllowed ? 'live' : 'dry-run')
  const [subject, setSubject] = useState('')
  const [bodyText, setBodyText] = useState('')
  const [caseId, setCaseId] = useState<string | null>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [seed, setSeed] = useState<SeedResult | null>(null)
  const [pending, startTransition] = useTransition()

  const from = patient === 'other' ? typedFrom : PLAYGROUND_PATIENTS[patient].email
  const started = entries.length > 0

  function pickPatient(key: PlaygroundPatientKey | 'other') {
    setPatient(key)
    if (key === 'other') setMode('dry-run')
    if (key !== 'other') setLastSystemEmail(PLAYGROUND_PATIENTS[key].lastSystemEmail)
  }

  function newConversation() {
    setCaseId(null)
    setEntries([])
    setSubject('')
    setBodyText('')
  }

  function send(event: FormEvent) {
    event.preventDefault()
    const message: PlaygroundMessage = {
      from,
      subject,
      bodyText,
      lastSystemEmail: lastSystemEmail === 'none' ? null : lastSystemEmail,
    }
    startTransition(async () => {
      const turn = await sendPlaygroundMessage({ ...message, caseId, mode })
      setEntries((previous) => [...previous, { message, turn }])
      if (turn.ok) {
        setCaseId(turn.caseId)
        setBodyText('')
        if (subject.trim() !== '' && !/^re:/i.test(subject.trim())) setSubject(`Re: ${subject}`)
      }
    })
  }

  function seedPatients() {
    startTransition(async () => setSeed(await seedPlaygroundTestPatients()))
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 rounded-xl border bg-white p-4 shadow-sm sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="patient">Patient</Label>
          <select
            id="patient"
            className={selectClass}
            value={patient}
            disabled={started}
            onChange={(event) => pickPatient(event.target.value as PlaygroundPatientKey | 'other')}
          >
            {PLAYGROUND_PATIENT_KEYS.map((key) => (
              <option key={key} value={key}>
                {PLAYGROUND_PATIENTS[key].label}
              </option>
            ))}
            <option value="other">Type an address</option>
          </select>
          {patient === 'other' ? (
            <Input
              aria-label="From"
              value={typedFrom}
              disabled={started}
              onChange={(event) => setTypedFrom(event.target.value)}
              placeholder="Pat Example <pat.example@example.com>"
            />
          ) : (
            <p className="text-muted-foreground text-xs">{from}</p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="last-system-email">Last system email</Label>
          <select
            id="last-system-email"
            className={selectClass}
            value={lastSystemEmail}
            onChange={(event) => setLastSystemEmail(event.target.value as LastSystemEmailChoice)}
          >
            {LAST_SYSTEM_EMAILS.map((choice) => (
              <option key={choice} value={choice}>
                {choice}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="mode">Mode</Label>
          <select
            id="mode"
            className={selectClass}
            value={mode}
            disabled={started}
            onChange={(event) => setMode(event.target.value as Mode)}
          >
            <option value="dry-run">dry-run (nothing written, no history)</option>
            {liveAllowed && patient !== 'other' && (
              <option value="live">live (staging database, mail recorded)</option>
            )}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
          <Button type="button" variant="outline" onClick={newConversation} disabled={pending}>
            New conversation
          </Button>
          {liveAllowed && (
            <Button type="button" variant="outline" onClick={seedPatients} disabled={pending}>
              Seed test patients
            </Button>
          )}
          <span className="text-muted-foreground text-xs">
            {caseId ? `Case ${caseId}` : mode === 'live' ? 'No case yet' : 'Dry-run: no case'}
          </span>
          {seed && (
            <span className={seed.ok ? 'text-xs text-green-800' : 'text-xs text-red-800'}>
              {seed.ok ? `Seeded ${seed.patients.length} test patients` : seed.error}
            </span>
          )}
        </div>
        {mode === 'dry-run' && (
          <p className="text-muted-foreground text-xs sm:col-span-3">
            Dry-run stores nothing, so each message is judged without the earlier ones.
          </p>
        )}
      </div>

      <div className="space-y-3">
        {entries.map((entry, index) => (
          <div key={index} className="space-y-2">
            <PatientBubble message={entry.message} />
            <AgentTurn turn={entry.turn} />
          </div>
        ))}
      </div>

      <form onSubmit={send} className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
        <Input
          aria-label="Subject"
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          placeholder="Subject"
        />
        <Textarea
          aria-label="Message"
          rows={4}
          value={bodyText}
          onChange={(event) => setBodyText(event.target.value)}
          placeholder="Write as the patient…"
          required
        />
        <Button type="submit" disabled={pending || from.trim() === ''}>
          {pending ? 'Working…' : 'Send as patient'}
        </Button>
      </form>
    </div>
  )
}
