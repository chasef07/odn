import type { ChangeRequestKind, SupportCaseStatus } from '@/db/types'
import type { IntentTag } from '@/lib/email-agent/classify'
import type { NoteStatusExtraction } from '../extract'
import type { TemplateId } from '../templates'
import type { PlaygroundPatientKey } from './fixtures'

export type TurnExpectation = {
  tag: IntentTag | null
  actions: string[]
  reply: TemplateId | null
  queue: ChangeRequestKind | null
  status: SupportCaseStatus
}

export type ConversationTurn = {
  subject: string
  body: string
  expect: TurnExpectation
  extracted?: Partial<Record<keyof NoteStatusExtraction, string>>
}

export type Conversation = {
  id: string
  tag: IntentTag
  title: string
  patient: PlaygroundPatientKey | 'stranger'
  turns: ConversationTurn[]
}

export const CONVERSATIONS: Conversation[] = [
  {
    id: 'note-status-approved-resend-twice',
    tag: 'note_status',
    title: 'Approved patient asks for the note, then asks again',
    patient: 'approved',
    turns: [
      {
        subject: 'Where is my doctor note?',
        body: "Hi, I paid yesterday but I never got my doctor's note. Can you check?",
        expect: {
          tag: 'note_status',
          actions: ['resendNote'],
          reply: 'note_resent',
          queue: null,
          status: 'OPEN',
        },
      },
      {
        subject: 'Re: Where is my doctor note?',
        body: 'Still not in my inbox or spam. Could you send the note one more time?',
        expect: {
          tag: 'note_status',
          actions: ['resendNote'],
          reply: 'note_resent',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'note-status-pending-asks-twice',
    tag: 'note_status',
    title: 'Pending patient asks for an update twice',
    patient: 'pending',
    turns: [
      {
        subject: 'Status of my note',
        body: 'Has the doctor looked at my request yet? I need the note for work.',
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'awaiting_review',
          queue: null,
          status: 'OPEN',
        },
      },
      {
        subject: 'Re: Status of my note',
        body: "It's been a few hours. Any update on my doctor's note?",
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'awaiting_review',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'note-status-maybe-question-then-answer',
    tag: 'note_status',
    title: 'MAYBE patient gets the question again, then answers it',
    patient: 'maybe',
    turns: [
      {
        subject: 'My note',
        body: "Why don't I have my doctor's note yet? Is it still being reviewed?",
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'maybe_repeat',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: My note',
        body: 'I need just one note, for me as the caregiver, for work.',
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'note-status-denied-then-held',
    tag: 'note_status',
    title: 'Denied patient goes to review, a second ask is held on the same item',
    patient: 'denied',
    turns: [
      {
        subject: 'Doctor note status',
        body: 'Did my doctor note get approved? I have not heard anything.',
        expect: {
          tag: 'note_status',
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
      {
        subject: 'Re: Doctor note status',
        body: 'Can you tell me the status of my doctor note please?',
        expect: {
          tag: 'note_status',
          actions: [],
          reply: null,
          queue: null,
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'note-status-stranger-asked-for-reference',
    tag: 'note_status',
    title: 'Unknown sender is asked for a reference, and the reference does not match',
    patient: 'stranger',
    turns: [
      {
        subject: 'Doctor note',
        body: "Where's my doctor's note? I ordered one this morning.",
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'ask_reference',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Doctor note',
        body: 'My reference number is #ABCD1234. Where is the note?',
        extracted: { reference: 'ABCD1234' },
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'ask_reference',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
    ],
  },
]
