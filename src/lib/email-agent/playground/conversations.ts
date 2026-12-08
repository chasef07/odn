import type { ChangeRequestKind, SupportCaseStatus } from '@/db/types'
import type { IntentTag } from '@/lib/email-agent/classify'
import type { NoteStatusExtraction } from '../extract'
import type { CorrectionExtraction } from '../extract-correction'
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
  extracted?: Partial<Record<keyof NoteStatusExtraction | keyof CorrectionExtraction, string>>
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
  {
    id: 'change-dob-happy-path',
    tag: 'change_dob',
    title: 'Approved patient gives the right date of birth and gets a new note',
    patient: 'approved',
    turns: [
      {
        subject: 'Wrong birthday on my note',
        body: 'The date of birth on my doctor note is wrong. It should be 01/25/1990, not 01/15/1990.',
        extracted: { newDateOfBirth: '1990-01-25' },
        expect: {
          tag: 'change_dob',
          actions: ['reissueNote'],
          reply: 'note_reissued',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'change-dob-missing-then-given',
    tag: 'change_dob',
    title: 'Patient asks for a DOB fix without the date, then gives it',
    patient: 'approved',
    turns: [
      {
        subject: 'Birthday is wrong',
        body: 'My birthday is wrong on the note you sent me. Can you fix it?',
        expect: {
          tag: 'change_dob',
          actions: [],
          reply: 'ask_new_dob',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Birthday is wrong',
        body: 'It should be January 25, 1990.',
        extracted: { newDateOfBirth: '1990-01-25' },
        expect: {
          tag: 'change_dob',
          actions: ['reissueNote'],
          reply: 'note_reissued',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'change-dob-under-18-guardian',
    tag: 'change_dob',
    title: 'Corrected DOB makes the patient a minor, so the agent asks for a guardian first',
    patient: 'under18',
    turns: [
      {
        subject: 'Date of birth correction',
        body: 'The date of birth on my note is wrong. My real date of birth is 04/20/2010.',
        extracted: { newDateOfBirth: '2010-04-20' },
        expect: {
          tag: 'change_dob',
          actions: [],
          reply: 'ask_guardian',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Date of birth correction',
        body: 'My mom is my guardian: Fakemom Teen, born 02/02/1980.',
        extracted: {
          newDateOfBirth: '2010-04-20',
          guardianFirstName: 'Fakemom',
          guardianLastName: 'Teen',
          guardianDateOfBirth: '1980-02-02',
        },
        expect: {
          tag: 'change_dob',
          actions: ['reissueNote'],
          reply: 'note_reissued',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'change-purpose-happy-path',
    tag: 'change_purpose',
    title: 'Patient switches the note from work to school',
    patient: 'approved',
    turns: [
      {
        subject: 'Note purpose',
        body: 'Can you change my doctor note so it is for school instead of work?',
        extracted: { newPurpose: 'school' },
        expect: {
          tag: 'change_purpose',
          actions: ['reissueNote'],
          reply: 'note_reissued',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'change-purpose-missing-then-given',
    tag: 'change_purpose',
    title: 'Patient asks for a purpose change, then says which',
    patient: 'approved',
    turns: [
      {
        subject: 'Change my note',
        body: 'I need the purpose on my doctor note changed please.',
        expect: {
          tag: 'change_purpose',
          actions: [],
          reply: 'ask_new_purpose',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Change my note',
        body: 'Please make it for travel.',
        extracted: { newPurpose: 'travel' },
        expect: {
          tag: 'change_purpose',
          actions: ['reissueNote'],
          reply: 'note_reissued',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'name-correction-happy-path',
    tag: 'name_correction',
    title: 'Patient fixes a one-letter spelling of their last name',
    patient: 'approved',
    turns: [
      {
        subject: 'Name spelled wrong',
        body: 'My last name is spelled wrong on the note. It is Aproved, with one p.',
        extracted: { correctedLastName: 'Aproved' },
        expect: {
          tag: 'name_correction',
          actions: ['reissueNote'],
          reply: 'note_reissued',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'name-correction-missing-then-given',
    tag: 'name_correction',
    title: 'Patient says the name is wrong, then spells it',
    patient: 'approved',
    turns: [
      {
        subject: 'Wrong name on note',
        body: 'My name is misspelled on my doctor note.',
        expect: {
          tag: 'name_correction',
          actions: [],
          reply: 'ask_corrected_name',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Wrong name on note',
        body: 'My first name is Fayke, with a y.',
        extracted: { correctedFirstName: 'Fayke' },
        expect: {
          tag: 'name_correction',
          actions: ['reissueNote'],
          reply: 'note_reissued',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
]
