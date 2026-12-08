import type { ChangeRequestKind, SupportCaseStatus } from '@/db/types'
import type { IntentTag } from '@/lib/email-agent/classify'
import type { NoteStatusExtraction } from '../extract'
import type { CorrectionExtraction } from '../extract-correction'
import type { ReplyDetails } from '../extract-reply'
import type { FaqId } from '../faq'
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
  extracted?: Partial<
    Record<keyof NoteStatusExtraction | keyof CorrectionExtraction | keyof ReplyDetails, string>
  >
  faqIds?: FaqId[]
}

export const DAYS_AGO = /\{daysAgo:(\d+)\}/g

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
  {
    id: 'issue-date-explained',
    tag: 'issue_or_eval_date',
    title: 'Patient asks why the note shows its issue date',
    patient: 'approved',
    turns: [
      {
        subject: 'Date on my note',
        body: 'Why does my note show today as the issue date instead of the day I was sick?',
        expect: {
          tag: 'issue_or_eval_date',
          actions: [],
          reply: 'cannot_modify',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'eval-date-explained-twice',
    tag: 'issue_or_eval_date',
    title: 'Patient asks about the evaluation date, then asks again',
    patient: 'approved',
    turns: [
      {
        subject: 'Evaluation date',
        body: 'What is the evaluation date on my note? My manager is confused by it.',
        expect: {
          tag: 'issue_or_eval_date',
          actions: [],
          reply: 'cannot_modify',
          queue: null,
          status: 'OPEN',
        },
      },
      {
        subject: 'Re: Evaluation date',
        body: 'So the evaluation date is just when the doctor looked at it, not my sick day?',
        expect: {
          tag: 'issue_or_eval_date',
          actions: [],
          reply: 'cannot_modify',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'over-7-days-eight-days-back',
    tag: 'date_over_7_days',
    title: 'First day 8 days before the request: cannot be excused',
    patient: 'approved',
    turns: [
      {
        subject: 'Older absence',
        body: 'Can my note also excuse me starting {daysAgo:8}?',
        extracted: { firstDay: '{daysAgo:8}' },
        expect: {
          tag: 'date_over_7_days',
          actions: [],
          reply: 'cannot_excuse',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'over-7-days-seven-days-back',
    tag: 'date_over_7_days',
    title: 'First day exactly 7 days back is inside the limit, so it goes to review',
    patient: 'approved',
    turns: [
      {
        subject: 'Older absence',
        body: 'Can my note cover me starting {daysAgo:7}?',
        extracted: { firstDay: '{daysAgo:7}' },
        expect: {
          tag: 'date_over_7_days',
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'accommodations-light-duty',
    tag: 'accommodations',
    title: 'Approved patient asks for light duty on the note',
    patient: 'approved',
    turns: [
      {
        subject: 'Light duty',
        body: 'Can the note say I am on light duty and cannot lift anything heavy?',
        expect: {
          tag: 'accommodations',
          actions: [],
          reply: 'not_able_to_include',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
    ],
  },
  {
    id: 'accommodations-work-from-home',
    tag: 'accommodations',
    title: 'Pending patient asks to add work from home',
    patient: 'pending',
    turns: [
      {
        subject: 'Work from home',
        body: 'Please add to my note that I need to work from home this week.',
        expect: {
          tag: 'accommodations',
          actions: [],
          reply: 'not_able_to_include',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
    ],
  },
  {
    id: 'denied-followup-restates-reason',
    tag: 'denied_followup',
    title: 'Denied patient asks why and gets the reason restated',
    patient: 'denied',
    turns: [
      {
        subject: 'Why denied?',
        body: 'Why was my request for a doctor note denied?',
        expect: {
          tag: 'denied_followup',
          actions: [],
          reply: 'denied_restate',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'denied-followup-on-approved',
    tag: 'denied_followup',
    title: 'Approved patient thinks they were denied, so it goes to review',
    patient: 'approved',
    turns: [
      {
        subject: 'Denied?',
        body: 'I got an email saying my note was denied. Why?',
        expect: {
          tag: 'denied_followup',
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'duplicate-two-requests',
    tag: 'duplicate_submission',
    title: 'Patient with two requests is asked which were intended',
    patient: 'duplicate',
    turns: [
      {
        subject: 'Charged twice?',
        body: 'I think I submitted my doctor note request twice by accident.',
        expect: {
          tag: 'duplicate_submission',
          actions: [],
          reply: 'duplicate_check',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
    ],
  },
  {
    id: 'duplicate-only-one-on-record',
    tag: 'duplicate_submission',
    title: 'Patient with one request says they paid twice, so it goes to review',
    patient: 'approved',
    turns: [
      {
        subject: 'Paid twice',
        body: 'I think I submitted my request twice. Can you check?',
        expect: {
          tag: 'duplicate_submission',
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'duplicate-unknown-sender',
    tag: 'duplicate_submission',
    title: 'Unknown sender asks about a duplicate and is asked for a reference',
    patient: 'stranger',
    turns: [
      {
        subject: 'Double request',
        body: 'Did I submit two requests? I am not sure the first one went through.',
        expect: {
          tag: 'duplicate_submission',
          actions: [],
          reply: 'ask_reference',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
    ],
  },
  {
    id: 'general-question-faq-match',
    tag: 'general_question',
    title: 'Question answered word for word from the FAQ',
    patient: 'stranger',
    turns: [
      {
        subject: 'Question',
        body: 'How quickly will I get my note after I submit the form?',
        faqIds: ['delivery_time'],
        expect: {
          tag: 'general_question',
          actions: [],
          reply: 'faq_answer',
          queue: null,
          status: 'OPEN',
        },
      },
    ],
  },
  {
    id: 'general-question-no-match',
    tag: 'general_question',
    title: 'Question with no FAQ answer goes to review',
    patient: 'stranger',
    turns: [
      {
        subject: 'Question',
        body: 'Can I bring my dog to your office?',
        faqIds: [],
        expect: {
          tag: 'general_question',
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
]
