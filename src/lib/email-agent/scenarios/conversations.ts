import type { ChangeRequestKind, SupportCaseStatus } from '@/db/types'
import type { IntentTag } from '@/lib/email-agent/classify'
import type { NoteStatusExtraction } from '../extract'
import type { CorrectionExtraction } from '../extract-correction'
import type { EmailChange } from '../extract-email-change'
import type { ReplyDetails } from '../extract-reply'
import type { RequestDetails } from '../extract-request'
import type { EmailAttachment } from '../types'
import type { Language, TemplateId } from '../templates'
import type { PlaygroundPatientKey } from './fixtures'
import type { PlaygroundMessage } from './turn'

export type TurnExpectation = {
  tag: IntentTag | null
  actions: string[]
  reply: TemplateId | null
  queue: ChangeRequestKind | null
  status: SupportCaseStatus
  knowledgeGap?: boolean
  replyStartsWith?: string
}

export type ConversationTurn = {
  subject: string
  body: string
  expect: TurnExpectation
  extracted?: Partial<
    Record<
      | keyof NoteStatusExtraction
      | keyof CorrectionExtraction
      | keyof ReplyDetails
      | keyof RequestDetails
      | keyof EmailChange,
      string
    >
  >
  classified?: { tag: IntentTag; probability: number }
  knowledge?: {
    answered?: number
    answerable?: boolean
    entryIds?: string[]
    language?: Language
    reply?: string
  }
  clarifyingQuestion?: string
  addsNothing?: number
  noteUnwanted?: number
  attachments?: EmailAttachment[]
  decideBefore?: 'approve' | 'decline'
  teamReplyBefore?: string
  newThread?: boolean
}

export const DAYS_AGO = /\{daysAgo:(-?\d+)\}/g

export type Conversation = {
  id: string
  tag: IntentTag
  title: string
  patient: PlaygroundPatientKey | 'stranger'
  lastSystemEmail?: PlaygroundMessage['lastSystemEmail']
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
          status: 'CLOSED',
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
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'note-status-bare-nudge',
    tag: 'note_status',
    title: 'Pending patient follows up with only question marks: a status answer, not a question',
    patient: 'pending',
    turns: [
      {
        subject: 'Status',
        body: 'Just checking in on my request.',
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'awaiting_review',
          queue: null,
          status: 'CLOSED',
        },
      },
      {
        subject: 'Re: Status',
        body: '??',
        classified: { tag: 'note_status', probability: 0.47 },
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'still_reviewing',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'note-status-pending-asks-twice',
    tag: 'note_status',
    title: 'Pending patient asks for an update three times: two answers, then quiet',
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
          status: 'CLOSED',
        },
      },
      {
        subject: 'Re: Status of my note',
        body: "It's been a few hours. Any update on my doctor's note?",
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'still_reviewing',
          queue: null,
          status: 'CLOSED',
        },
      },
      {
        subject: 'Re: Status of my note',
        body: 'Hello? Any update?',
        expect: {
          tag: 'note_status',
          actions: [],
          reply: null,
          queue: null,
          status: 'CLOSED',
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
          tag: 'maybe_reply',
          actions: [],
          reply: 'maybe_repeat',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: My note',
        body: 'I need just one note, for me as the caregiver, for work.',
        extracted: { maybeAnswerSummary: 'One note, for the patient as caregiver, for work' },
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'queued_maybe_reply',
          queue: 'MAYBE_REPLY',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'note-status-denied-then-held',
    tag: 'note_status',
    title: 'Denied patient goes to review; a second ask says it is still with the team',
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
          reply: 'request_pending',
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
          reply: 'reference_not_found',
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
          status: 'CLOSED',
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
          status: 'CLOSED',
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
          status: 'CLOSED',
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
          status: 'CLOSED',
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
          status: 'CLOSED',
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
          status: 'CLOSED',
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
          status: 'CLOSED',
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
        extracted: { aboutIssueDate: 'true' },
        expect: {
          tag: 'issue_or_eval_date',
          actions: [],
          reply: 'cannot_modify',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'eval-date-explained-twice',
    tag: 'issue_or_eval_date',
    title: 'Patient asks about the evaluation date, then asks again, which goes to review',
    patient: 'approved',
    turns: [
      {
        subject: 'Evaluation date',
        body: 'What is the evaluation date on my note? My manager is confused by it.',
        extracted: { aboutIssueDate: 'true' },
        expect: {
          tag: 'issue_or_eval_date',
          actions: [],
          reply: 'cannot_modify',
          queue: null,
          status: 'CLOSED',
        },
      },
      {
        subject: 'Re: Evaluation date',
        body: 'So the evaluation date is just when the doctor looked at it, not my sick day?',
        extracted: { aboutIssueDate: 'true' },
        expect: {
          tag: 'issue_or_eval_date',
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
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
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'over-7-days-seven-days-back',
    tag: 'date_over_7_days',
    title: 'First day exactly 7 days back is inside the limit, so it is a date correction',
    patient: 'approved',
    turns: [
      {
        subject: 'Older absence',
        body: 'Can my note cover me starting {daysAgo:7}?',
        extracted: { firstDay: '{daysAgo:7}' },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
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
          status: 'CLOSED',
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
    id: 'general-question-kb-answer',
    tag: 'general_question',
    title: 'Question answered by GLM from the knowledge base',
    patient: 'stranger',
    turns: [
      {
        subject: 'Question',
        body: 'How quickly will I get my note after I submit the form?',
        knowledge: { answered: 0.95 },
        expect: {
          tag: 'general_question',
          actions: [],
          reply: 'kb_answer',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'general-question-office-visit',
    tag: 'general_question',
    title: 'Asks to visit an office; GLM answers from About ODN that everything is virtual',
    patient: 'stranger',
    turns: [
      {
        subject: 'Question',
        body: 'Can I bring my dog to your office?',
        classified: { tag: 'general_question', probability: 0.5 },
        knowledge: { answered: 0.9 },
        expect: {
          tag: 'general_question',
          actions: [],
          reply: 'kb_answer',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'general-question-licensing',
    tag: 'general_question',
    title: 'Patient asks whether the doctor is licensed in their state; GLM answers from the chart',
    patient: 'approved',
    turns: [
      {
        subject: 'Licensing',
        body: 'Is the doctor licensed in my state? My note shows a Florida address.',
        knowledge: { answered: 0.9 },
        expect: {
          tag: 'general_question',
          actions: [],
          reply: 'kb_answer',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'general-question-knowledge-gap',
    tag: 'general_question',
    title: 'Question the knowledge base cannot answer is handed off and recorded as a gap',
    patient: 'stranger',
    turns: [
      {
        subject: 'Paying',
        body: 'Can I pay for a note with PayPal?',
        knowledge: { answered: 0.05 },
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
  {
    id: 'snapshot-pending-kb-answer-without-status',
    tag: 'general_question',
    title: 'Pending patient asks a policy question; GLM sees the snapshot but states no status',
    patient: 'pending',
    turns: [
      {
        subject: 'Insurance',
        body: 'Do you take insurance? I want to know before I order another note.',
        knowledge: { answered: 0.9, entryIds: ['insurance'] },
        expect: {
          tag: 'general_question',
          actions: [],
          reply: 'kb_answer',
          queue: null,
          status: 'CLOSED',
          knowledgeGap: false,
        },
      },
    ],
  },
  {
    id: 'general-question-clinic-near-me',
    tag: 'general_question',
    title: 'Asks for a clinic nearby; the reply uses only the local clinic entry',
    patient: 'stranger',
    turns: [
      {
        subject: 'Clinic',
        body: 'Is there a clinic near me in Dallas where I can be seen in person?',
        knowledge: {
          answered: 0.9,
          entryIds: ['local_clinic'],
          reply: 'We are a national telehealth company and do not have local walk-in clinics.',
        },
        expect: {
          tag: 'general_question',
          actions: [],
          reply: 'kb_answer',
          queue: null,
          status: 'CLOSED',
          knowledgeGap: false,
        },
      },
    ],
  },
  {
    id: 'general-question-not-in-kb',
    tag: 'general_question',
    title: 'A question the knowledge base does not cover is handed off as a gap, not improvised',
    patient: 'stranger',
    turns: [
      {
        subject: 'Your doctors',
        body: 'What are the names of the doctors who work for you, and where did they go to medical school?',
        knowledge: { answerable: false },
        expect: {
          tag: 'general_question',
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
          knowledgeGap: true,
        },
      },
    ],
  },
  {
    id: 'spanish-question-spanish-greeting',
    tag: 'general_question',
    title: 'A Spanish question gets a Spanish greeting and sign-off',
    patient: 'stranger',
    turns: [
      {
        subject: 'Pregunta',
        body: 'Hola, ¿tienen una clínica cerca de mí en Miami donde me puedan atender en persona?',
        knowledge: {
          answered: 0.9,
          entryIds: ['local_clinic'],
          language: 'es',
          reply: 'Somos una empresa nacional de telemedicina y no tenemos clínicas locales.',
        },
        expect: {
          tag: 'general_question',
          actions: [],
          reply: 'kb_answer',
          queue: null,
          status: 'CLOSED',
          replyStartsWith: 'Hola,',
        },
      },
    ],
  },
  {
    id: 'accommodations-no-restrictions',
    tag: 'accommodations',
    title: 'Asks for a note saying no restrictions; the doctor decides, not the refusal',
    patient: 'approved',
    turns: [
      {
        subject: 'Return to work',
        body: 'My employer needs the note to say I can return to work with no restrictions. Can you add that?',
        expect: {
          tag: 'accommodations',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'team-reply-goes-to-team',
    tag: 'refund',
    title: "A reply to a team member's offer is read with the whole thread: a refund goes to Jason",
    patient: 'approved',
    turns: [
      {
        subject: 'Insurance',
        body: 'Do you take insurance?',
        knowledge: { answered: 0.9, entryIds: ['insurance'] },
        expect: {
          tag: 'general_question',
          actions: [],
          reply: 'kb_answer',
          queue: null,
          status: 'CLOSED',
        },
      },
      {
        subject: 'Re: Insurance',
        body: 'Refund please, I no longer need the note.',
        teamReplyBefore:
          'Hi, this is Jason from OnlineDoctorNote. We cannot help with insurance. Otherwise, we can issue a refund.',
        classified: { tag: 'refund', probability: 0.99 },
        extracted: { refundRequest: 'asks', refundReason: 'no_longer_needed' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_refund',
          queue: 'REFUND',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'maybe-answer-without-maybe-email-flag',
    tag: 'maybe_reply',
    title:
      'MAYBE patient answers the question; the snapshot routes it with no MAYBE email on the thread',
    patient: 'maybe',
    lastSystemEmail: null,
    turns: [
      {
        subject: 'Re: Your request',
        body: 'Both please, one for me and one for my son.',
        extracted: {
          maybeAnswerSummary: 'Both: a caregiver note for work and a school note for the child',
        },
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'queued_maybe_reply',
          queue: 'MAYBE_REPLY',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'note-status-wrong-reference',
    tag: 'note_status',
    title: 'Known patient gives a reference that is not theirs; we say it did not match',
    patient: 'approved',
    turns: [
      {
        subject: 'Order #FFFF0000',
        body: 'Where is my note for order #FFFF0000?',
        extracted: { reference: 'FFFF0000' },
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'reference_not_found',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
    ],
  },
  {
    id: 'clarify-then-clear',
    tag: 'note_status',
    title: 'Unclear email gets one clarifying question, then a clear answer runs its workflow',
    patient: 'pending',
    turns: [
      {
        subject: 'Hello',
        body: 'Hi, quick thing about what I sent you.',
        classified: { tag: 'other', probability: 0.99 },
        knowledge: { answerable: false },
        clarifyingQuestion: 'Could you tell us a little more about what you need help with?',
        expect: {
          tag: null,
          actions: [],
          reply: 'clarify',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Hello',
        body: 'Sorry! I wanted to know if the doctor has reviewed my note request yet.',
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'awaiting_review',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'clarify-then-still-unclear',
    tag: 'note_status',
    title: 'Still unclear after the clarifying question, so it goes to Jason',
    patient: 'pending',
    turns: [
      {
        subject: 'Hello',
        body: 'Hi, quick thing about what I sent you.',
        classified: { tag: 'other', probability: 0.99 },
        knowledge: { answerable: false },
        clarifyingQuestion: 'Could you tell us a little more about what you need help with?',
        expect: {
          tag: null,
          actions: [],
          reply: 'clarify',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Hello',
        body: 'You know, the thing from before.',
        classified: { tag: 'other', probability: 0.99 },
        knowledge: { answerable: false },
        expect: {
          tag: null,
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'extension-missing-then-given',
    tag: 'extension',
    title: 'Extension asked with no reason, then reason, symptoms and new last day',
    patient: 'approved',
    turns: [
      {
        subject: 'Extend my note',
        body: 'Can you extend my doctor note please?',
        expect: {
          tag: 'extension',
          actions: [],
          reply: 'ask_extension_reason',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Extend my note',
        body: 'I still have the flu and I am still sick. I need the note to run through {daysAgo:-2}.',
        extracted: {
          extensionReason: 'Still has the flu',
          symptomsContinue: 'true',
          dayToChange: 'last',
          lastDay: '{daysAgo:-2}',
        },
        expect: {
          tag: 'extension',
          actions: [],
          reply: 'queued_extension',
          queue: 'EXTENSION',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'extension-update-after-decision',
    tag: 'extension',
    title: '"Any update?" after the extension is approved creates no second request',
    patient: 'approved',
    turns: [
      {
        subject: 'Extension',
        body: 'I still have the flu and am still sick. Please extend my note through {daysAgo:-2}.',
        extracted: {
          extensionReason: 'Still has the flu',
          symptomsContinue: 'true',
          dayToChange: 'last',
          lastDay: '{daysAgo:-2}',
        },
        expect: {
          tag: 'extension',
          actions: [],
          reply: 'queued_extension',
          queue: 'EXTENSION',
          status: 'WAITING_DOCTOR',
        },
      },
      {
        subject: 'Re: Extension',
        body: 'Any update on extending my note?',
        extracted: {
          extensionReason: 'Still has the flu',
          symptomsContinue: 'true',
          dayToChange: 'last',
          lastDay: '{daysAgo:-2}',
        },
        decideBefore: 'approve',
        expect: {
          tag: 'extension',
          actions: [],
          reply: 'request_approved',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'dates-wrong-missing-then-given',
    tag: 'dates_wrong',
    title: 'Wrong dates without the right ones, then the right ones',
    patient: 'approved',
    turns: [
      {
        subject: 'Wrong dates',
        body: 'The dates on my doctor note are wrong.',
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'ask_correct_dates',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Wrong dates',
        body: 'It should be {daysAgo:3} through {daysAgo:2}.',
        extracted: { firstDay: '{daysAgo:3}', lastDay: '{daysAgo:2}' },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'dates-wrong-update-while-pending',
    tag: 'dates_wrong',
    title: '"Any update?" while the dates request is pending is held with no second request',
    patient: 'approved',
    turns: [
      {
        subject: 'Dates on my note',
        body: 'My note has the wrong dates. I was out {daysAgo:3} through {daysAgo:2}.',
        extracted: { firstDay: '{daysAgo:3}', lastDay: '{daysAgo:2}' },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
      {
        subject: 'Re: Dates on my note',
        body: 'Any update on fixing my dates?',
        extracted: { firstDay: '{daysAgo:3}', lastDay: '{daysAgo:2}' },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'request_pending',
          queue: null,
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'diagnosis-consent-after-privacy',
    tag: 'diagnosis_change',
    title:
      'Consent in the first email does not count; only a yes after the privacy message queues it',
    patient: 'approved',
    turns: [
      {
        subject: 'Add diagnosis',
        body: 'Please add my diagnosis, strep throat, to my note. I authorize you to include it.',
        extracted: {
          diagnosis: 'strep throat',
          diagnosisAuthorized: 'true',
          authorizationQuote: 'I authorize you to include it',
        },
        expect: {
          tag: 'diagnosis_change',
          actions: [],
          reply: 'diagnosis_privacy',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Add diagnosis',
        body: 'Yes',
        extracted: { diagnosis: 'strep throat', diagnosisAuthorized: 'true' },
        expect: {
          tag: 'diagnosis_change',
          actions: [],
          reply: 'queued_diagnosis',
          queue: 'DIAGNOSIS',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'diagnosis-declined-after-privacy',
    tag: 'diagnosis_change',
    title: 'Patient decides against the diagnosis after the privacy message',
    patient: 'approved',
    turns: [
      {
        subject: 'Diagnosis on note',
        body: 'Can you put migraine on my doctor note?',
        extracted: { diagnosis: 'migraine' },
        expect: {
          tag: 'diagnosis_change',
          actions: [],
          reply: 'diagnosis_privacy',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Diagnosis on note',
        body: 'No, leave it off then.',
        extracted: { diagnosis: 'migraine', diagnosisAuthorized: 'false' },
        expect: {
          tag: 'diagnosis_change',
          actions: [],
          reply: 'diagnosis_not_added',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'refund-missing-then-given',
    tag: 'refund',
    title: 'Refund asked with no reason, then a reason; no reply promises a refund',
    patient: 'approved',
    turns: [
      {
        subject: 'Refund',
        body: 'I want a refund.',
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'ask_refund_reason',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Refund',
        body: 'I do not need the note anymore, I went back to work early.',
        extracted: { refundRequest: 'asks', refundReason: 'no_longer_needed' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_refund',
          queue: 'REFUND',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'refund-after-denial',
    tag: 'refund',
    title: 'Denied patient asks for their money back; the denial already started the refund',
    patient: 'denied',
    turns: [
      {
        subject: 'Money back',
        body: 'My request was denied, so I want my money back.',
        extracted: { refundRequest: 'asks', refundReason: 'denied_wants_money_back' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'refund_already_started',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'maybe-reply-missing-then-given',
    tag: 'maybe_reply',
    title: 'MAYBE patient replies without the answer, then answers',
    patient: 'maybe',
    turns: [
      {
        subject: 'Re: Your request',
        body: 'I got your email about my note.',
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'maybe_repeat',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Your request',
        body: 'Just one note, for me as the caregiver, for work.',
        extracted: { maybeAnswerSummary: 'One note, for the patient as caregiver, for work' },
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'queued_maybe_reply',
          queue: 'MAYBE_REPLY',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'maybe-reply-on-approved',
    tag: 'maybe_reply',
    title: 'An answer from a patient who is not MAYBE goes to review',
    patient: 'approved',
    turns: [
      {
        subject: 'Answer',
        body: 'Here is my answer to your question: my symptoms started on Monday.',
        extracted: { maybeAnswerSummary: 'Symptoms started on Monday' },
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
    id: 'employer-declined-new-dates',
    tag: 'employer_declined',
    title: 'Employer rejected the note; asked why, patient gives new dates',
    patient: 'approved',
    turns: [
      {
        subject: 'Note not accepted',
        body: 'My employer would not accept my doctor note.',
        expect: {
          tag: 'employer_declined',
          actions: [],
          reply: 'employer_feedback',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Note not accepted',
        body: 'They said it has to cover {daysAgo:3} through {daysAgo:2} instead.',
        extracted: {
          employerFeedback: 'Note has to cover different days',
          employerNextStep: 'change_dates',
          firstDay: '{daysAgo:3}',
          lastDay: '{daysAgo:2}',
        },
        expect: {
          tag: 'employer_declined',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'employer-declined-other-change',
    tag: 'employer_declined',
    title: 'School rejected the note; patient asks for another change',
    patient: 'approved',
    turns: [
      {
        subject: 'School said no',
        body: 'My school did not accept my note.',
        expect: {
          tag: 'employer_declined',
          actions: [],
          reply: 'employer_feedback',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: School said no',
        body: 'They want it to say I cannot do gym class. Can you add that?',
        extracted: {
          employerFeedback: 'School wants a gym restriction',
          employerNextStep: 'other_change',
          requestedChange: 'Say the patient cannot do gym class',
        },
        expect: {
          tag: 'employer_declined',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'form-missing-then-attached',
    tag: 'form',
    title: 'Form asked without the PDF, then the PDF arrives',
    patient: 'approved',
    turns: [
      {
        subject: 'FMLA form',
        body: 'Can the doctor fill out my FMLA form?',
        extracted: { formType: 'FMLA' },
        expect: {
          tag: 'form',
          actions: [],
          reply: 'ask_form_pdf',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: FMLA form',
        body: 'Here is the form.',
        extracted: { formType: 'FMLA' },
        attachments: [
          { id: 'att-fmla-1', filename: 'fmla-form.pdf', contentType: 'application/pdf' },
        ],
        expect: {
          tag: 'form',
          actions: [],
          reply: 'queued_form',
          queue: 'FORM',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'form-attached-first',
    tag: 'form',
    title: 'Form arrives with the first email',
    patient: 'approved',
    turns: [
      {
        subject: 'Form for my job',
        body: 'Please complete the attached FMLA form for my job.',
        extracted: { formType: 'FMLA' },
        attachments: [
          { id: 'att-fmla-1', filename: 'fmla-form.pdf', contentType: 'application/pdf' },
        ],
        expect: {
          tag: 'form',
          actions: [],
          reply: 'queued_form',
          queue: 'FORM',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'under-18-review',
    tag: 'under_18',
    title: 'Patient says they are under 18, which goes to review',
    patient: 'under18',
    turns: [
      {
        subject: 'Age question',
        body: 'I am only 16. Is my doctor note still okay to use?',
        expect: {
          tag: 'under_18',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'under-18-update-while-pending',
    tag: 'under_18',
    title: '"Any update?" while the under-18 review is pending creates no second request',
    patient: 'under18',
    turns: [
      {
        subject: 'My age',
        body: 'I should have said I am 16, not an adult.',
        expect: {
          tag: 'under_18',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
      {
        subject: 'Re: My age',
        body: 'Any update?',
        expect: {
          tag: 'under_18',
          actions: [],
          reply: 'request_pending',
          queue: null,
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'maybe-visit-medical-history',
    tag: 'maybe_reply',
    title:
      'MAYBE question about a multi-day visit gets medical history, which is queued as the answer',
    patient: 'maybeVisit',
    turns: [
      {
        subject: 'Re: Your doctor note request',
        body: 'It was a check up on my LEEP procedure. I was still cramping and bleeding the next day so I stayed home.',
        extracted: {
          maybeAnswerSummary: 'Check-up after a LEEP procedure; cramping and bleeding the next day',
        },
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'queued_maybe_reply',
          queue: 'MAYBE_REPLY',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'maybe-one-day-short-answer',
    tag: 'maybe_reply',
    title: 'MAYBE allowed one day; a bare date is queued as the answer',
    patient: 'maybeOneDay',
    turns: [
      {
        subject: 'Re: Your doctor note request',
        body: 'just today {daysAgo:0}',
        extracted: { maybeAnswerSummary: 'Just today, {daysAgo:0}' },
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'queued_maybe_reply',
          queue: 'MAYBE_REPLY',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'maybe-over-day-limit',
    tag: 'maybe_reply',
    title: 'MAYBE allowed one day and the patient asks for three: queued, and told the limit',
    patient: 'maybeOneDay',
    turns: [
      {
        subject: 'Re: Your doctor note request',
        body: 'Can we do {daysAgo:2} to {daysAgo:0}?',
        extracted: {
          firstDay: '{daysAgo:2}',
          lastDay: '{daysAgo:0}',
          maybeAnswerSummary: 'Asks for {daysAgo:2} to {daysAgo:0}',
        },
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'queued_maybe_over_limit',
          queue: 'MAYBE_REPLY',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'maybe-answer-then-refund',
    tag: 'refund',
    title: 'The answer waits with Jason, then the patient wants their money back',
    patient: 'maybeOneDay',
    turns: [
      {
        subject: 'Re: Your doctor note request',
        body: 'Just {daysAgo:0} is fine.',
        extracted: {
          firstDay: '{daysAgo:0}',
          lastDay: '{daysAgo:0}',
          maybeAnswerSummary: 'One day, {daysAgo:0}',
        },
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'queued_maybe_reply',
          queue: 'MAYBE_REPLY',
          status: 'WAITING_DOCTOR',
        },
      },
      {
        subject: 'Re: Your doctor note request',
        body: 'This is taking hours. Can I please get my refund back',
        extracted: {
          refundRequest: 'asks',
          newestAsksRefund: 'true',
          refundReason: 'other',
          refundDetails: 'It is taking hours.',
        },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_refund',
          queue: 'REFUND',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'date-of-service',
    tag: 'issue_or_eval_date',
    title: 'A request to change the date of service gets the issue-date answer',
    patient: 'approved',
    turns: [
      {
        subject: 'My note',
        body: 'Can you make the date of service say {daysAgo:3}?',
        extracted: { aboutIssueDate: 'true' },
        expect: {
          tag: 'issue_or_eval_date',
          actions: [],
          reply: 'cannot_modify',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'maybe-reviewing-status',
    tag: 'note_status',
    title: 'MAYBE email only said the doctor needs more time; a status ask gets a reviewing reply',
    patient: 'maybeReviewing',
    turns: [
      {
        subject: 'My note',
        body: 'Any update on my doctor note?',
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'still_reviewing',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'maybe-reviewing-date-change',
    tag: 'dates_wrong',
    title: 'MAYBE email only said the doctor needs more time; a date change is still queued',
    patient: 'maybeReviewing',
    turns: [
      {
        subject: 'Change my dates',
        body: 'Can you change my dates to {daysAgo:3} through {daysAgo:2}?',
        extracted: { firstDay: '{daysAgo:3}', lastDay: '{daysAgo:2}' },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'queued_while_reviewing',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'note-status-waiting-on-team-form',
    tag: 'note_status',
    title: 'A team member promised a form; a resend ask in a new thread still gets the note',
    patient: 'approved',
    turns: [
      {
        subject: 'FMLA form',
        body: 'Can the doctor fill out my FMLA form?',
        extracted: { formType: 'FMLA' },
        expect: {
          tag: 'form',
          actions: [],
          reply: 'ask_form_pdf',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Doctor note',
        body: "Can you send me my doctor's note again?",
        teamReplyBefore:
          'Hi, this is Jason. We got your FMLA form by fax and the doctor will complete it this week.',
        newThread: true,
        expect: {
          tag: 'note_status',
          actions: ['resendNote'],
          reply: 'note_resent',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'dates-new-absence',
    tag: 'dates_wrong',
    title: 'New dates after a gap past the note end go to Jason, not to a new request',
    patient: 'approved',
    turns: [
      {
        subject: 'Change my dates',
        body: 'I have not used the note yet. Can you change it to {daysAgo:-3} through {daysAgo:-5} instead?',
        extracted: { firstDay: '{daysAgo:-3}', lastDay: '{daysAgo:-5}' },
        classified: { tag: 'dates_wrong', probability: 0.9 },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'employer-declined-wants-condition',
    tag: 'employer_declined',
    title: 'Employer wants the condition stated: the diagnosis path, no feedback question',
    patient: 'approved',
    turns: [
      {
        subject: 'Note not accepted',
        body: "My employer won't accept my note. They said it has to state my medical condition.",
        extracted: {
          employerFeedback: 'The note has to state the medical condition.',
          employerNextStep: 'add_diagnosis',
        },
        expect: {
          tag: 'employer_declined',
          actions: [],
          reply: 'diagnosis_privacy',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
    ],
  },
  {
    id: 'employer-declined-condition-same-dates',
    tag: 'employer_declined',
    title:
      'Job denied the note for not stating the condition; the dates it restates are the note dates',
    patient: 'approved',
    turns: [
      {
        subject: 'Note denied by my job',
        body: "My job denied my note from {daysAgo:1} to {daysAgo:0} because it didn't state the reason/condition for my absence. Can you send an updated note that states the condition?",
        extracted: {
          employerFeedback: 'The note did not state the reason or condition for the absence.',
          employerNextStep: 'change_dates',
          firstDay: '{daysAgo:1}',
          lastDay: '{daysAgo:0}',
        },
        expect: {
          tag: 'employer_declined',
          actions: [],
          reply: 'diagnosis_privacy',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Note denied by my job',
        body: 'Yes, I authorize you to add it. Please put influenza on the note.',
        extracted: {
          diagnosis: 'influenza',
          diagnosisAuthorized: 'true',
          authorizationQuote: 'I authorize you to add it',
        },
        expect: {
          tag: 'employer_declined',
          actions: [],
          reply: 'queued_diagnosis',
          queue: 'DIAGNOSIS',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'refund-note-never-arrived',
    tag: 'refund',
    title: 'A refund because the note never arrived resends the note and queues the refund',
    patient: 'approved',
    turns: [
      {
        subject: 'Refund',
        body: "I'd like a refund. I paid but I never received my doctor's note.",
        classified: { tag: 'refund', probability: 0.9 },
        expect: {
          tag: 'refund',
          actions: ['resendNote'],
          reply: 'queued_refund_resent',
          queue: 'REFUND',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'accommodations-employer-no-work-restrictions',
    tag: 'accommodations',
    title: 'Employer wording for no work restrictions goes to the doctor, not the refusal',
    patient: 'approved',
    turns: [
      {
        subject: 'Return to work note',
        body: 'My employer says the note must state that I am cleared to return with no work restrictions. Please update it.',
        expect: {
          tag: 'accommodations',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'team-question-date-answer',
    tag: 'dates_wrong',
    title: "Dates that answer a team member's question go to Jason as a date change",
    patient: 'approved',
    turns: [
      {
        subject: 'Wrong dates',
        body: 'My note has the wrong dates.',
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'ask_correct_dates',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Wrong dates',
        body: '{daysAgo:2} and {daysAgo:1}.',
        teamReplyBefore: 'Hi, this is Jason. Which days were you actually out of work?',
        extracted: { firstDay: '{daysAgo:2}', lastDay: '{daysAgo:1}' },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'duplicate-stranger-reference-not-asked-again',
    tag: 'duplicate_submission',
    title: 'Unknown sender gives the reference we asked for; we never ask for it a second time',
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
      {
        subject: 'Re: Double request',
        body: 'My reference number is #ABCD1234.',
        extracted: { reference: 'ABCD1234' },
        expect: {
          tag: 'duplicate_submission',
          actions: [],
          reply: 'reference_not_found',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Double request',
        body: 'That is the reference from my confirmation email, #ABCD1234. Please check again.',
        extracted: { reference: 'ABCD1234' },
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
    id: 'accommodations-still-wants-note',
    tag: 'accommodations',
    title: 'Told we cannot add light duty, the patient still wants the note, so the case resolves',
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
      {
        subject: 'Re: Light duty',
        body: "Okay, I'd still like the note.",
        classified: { tag: 'other', probability: 0.99 },
        knowledge: { answerable: false },
        expect: {
          tag: 'accommodations',
          actions: [],
          reply: 'note_kept',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'accommodations-prefers-refund',
    tag: 'accommodations',
    title: 'Told we cannot add light duty, the patient picks the refund we offered',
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
      {
        subject: 'Re: Light duty',
        body: 'Then I would prefer a refund, I no longer need the note.',
        classified: { tag: 'refund', probability: 0.95 },
        extracted: { refundRequest: 'asks', refundReason: 'no_longer_needed' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_refund',
          queue: 'REFUND',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'clarify-then-two-unclear-answers',
    tag: 'note_status',
    title: 'Two unclear answers after our clarifying question never get a second one',
    patient: 'pending',
    turns: [
      {
        subject: 'Hello',
        body: 'Hi, quick thing about what I sent you.',
        classified: { tag: 'other', probability: 0.99 },
        knowledge: { answerable: false },
        clarifyingQuestion: 'Could you tell us a little more about what you need help with?',
        expect: {
          tag: null,
          actions: [],
          reply: 'clarify',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Hello',
        body: 'You know, the thing from before.',
        classified: { tag: 'other', probability: 0.99 },
        knowledge: { answerable: false },
        expect: {
          tag: null,
          actions: [],
          reply: null,
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
      {
        subject: 'Re: Hello',
        body: 'Also, the other thing I mentioned.',
        classified: { tag: 'other', probability: 0.99 },
        knowledge: { answerable: false },
        expect: {
          tag: null,
          actions: [],
          reply: null,
          queue: null,
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'maybe-not-asking-for-refund',
    tag: 'maybe_reply',
    title: 'MAYBE patient says they are NOT asking for a refund; it stays an answer for the doctor',
    patient: 'maybeOneDay',
    turns: [
      {
        subject: 'Re: Your request',
        body: "I'm not asking for a refund. I just want to know why it can only be one day. {daysAgo:1} works.",
        extracted: {
          refundRequest: 'not_asking',
          maybeAnswerSummary: 'Accepts one day, {daysAgo:1}',
        },
        expect: {
          tag: 'maybe_reply',
          actions: [],
          reply: 'queued_maybe_reply',
          queue: 'MAYBE_REPLY',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'refund-reason-in-first-email',
    tag: 'refund',
    title: 'A reason outside our list is still a reason, so nothing is asked',
    patient: 'approved',
    turns: [
      {
        subject: 'Refund',
        body: 'I would like a refund. My manager made me come in anyway so the note was no use.',
        extracted: {
          refundRequest: 'asks',
          refundReason: 'other',
          refundDetails: 'Had to work anyway',
        },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_refund',
          queue: 'REFUND',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'refund-just-money-back',
    tag: 'refund',
    title: 'Patient only wants the money back: queued at once with no question',
    patient: 'approved',
    turns: [
      {
        subject: 'Refund',
        body: "I don't want another note or anything else. Just give me my money back.",
        extracted: { refundRequest: 'insists' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_refund',
          queue: 'REFUND',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'refund-not-accepted-offer-then-refund',
    tag: 'refund',
    title: 'Note not accepted: help is offered once, then the refund is queued',
    patient: 'approved',
    turns: [
      {
        subject: 'Refund request',
        body: "My job didn't accept the note, so I would like a refund please.",
        classified: { tag: 'refund', probability: 0.9 },
        extracted: { refundRequest: 'asks', refundReason: 'not_accepted' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'employer_feedback',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Refund request',
        body: "They didn't give a reason. I would still like the refund.",
        extracted: { refundRequest: 'insists', refundReason: 'not_accepted' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_refund',
          queue: 'REFUND',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'refund-not-accepted-takes-help',
    tag: 'refund',
    title:
      'Note not accepted for a stated reason: the patient takes the help instead of the refund',
    patient: 'approved',
    turns: [
      {
        subject: 'Refund',
        body: "HR rejected my note because the dates don't match my shifts. Can I get a refund?",
        classified: { tag: 'refund', probability: 0.9 },
        extracted: {
          refundRequest: 'asks',
          refundReason: 'not_accepted',
          employerFeedback: 'The dates do not match the shifts',
        },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'offer_note_help',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Refund',
        body: 'If the doctor can change it that works. It needs to say {daysAgo:3} through {daysAgo:2}.',
        extracted: {
          refundRequest: 'asks',
          refundReason: 'not_accepted',
          employerFeedback: 'The dates do not match the shifts',
          employerNextStep: 'change_dates',
          firstDay: '{daysAgo:3}',
          lastDay: '{daysAgo:2}',
        },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'dates-entered-wrong-longer',
    tag: 'dates_wrong',
    title: 'Patient entered the wrong dates and gives both: a date change, no extension questions',
    patient: 'approved',
    turns: [
      {
        subject: 'Wrong dates on note',
        body: 'I made a mistake when I filled out the form. My note should say {daysAgo:3} through {daysAgo:-1}, those are the days I am out.',
        extracted: { dateChange: 'correction', firstDay: '{daysAgo:3}', lastDay: '{daysAgo:-1}' },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'extension-new-symptoms',
    tag: 'extension',
    title: 'More days for new symptoms stays an extension',
    patient: 'approved',
    turns: [
      {
        subject: 'Need more days',
        body: 'The dates were right but I got worse last night and now have a high fever. Can you extend my note through {daysAgo:-2}?',
        extracted: {
          dateChange: 'more_time',
          extensionReason: 'Got worse, high fever',
          symptomsContinue: 'true',
          dayToChange: 'last',
          lastDay: '{daysAgo:-2}',
        },
        expect: {
          tag: 'extension',
          actions: [],
          reply: 'queued_extension',
          queue: 'EXTENSION',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'note-status-how-long',
    tag: 'note_status',
    title: 'How long does it take: a status answer, not a review item',
    patient: 'pending',
    turns: [
      {
        subject: 'How long',
        body: 'How long does it usually take to get the note? I paid this morning.',
        expect: {
          tag: 'note_status',
          actions: [],
          reply: 'awaiting_review',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'note-status-only-one-order-fits',
    tag: 'note_status',
    title: 'Two orders, one denied: the approved note is resent without asking which',
    patient: 'secondTry',
    turns: [
      {
        subject: 'My note',
        body: "I never got my doctor's note. Can you send it again?",
        expect: {
          tag: 'note_status',
          actions: ['resendNote'],
          reply: 'note_resent',
          queue: null,
          status: 'CLOSED',
        },
      },
    ],
  },
  {
    id: 'wrong-email-new-address',
    tag: 'wrong_email',
    title: 'Patient gives a corrected address: an item for Jason, nothing changed or sent to it',
    patient: 'approved',
    turns: [
      {
        subject: 'Wrong email',
        body: 'I think I typed my email wrong on the order. My correct email is fake.approved.new@example.com, please send the note there.',
        extracted: { correctEmail: 'fake.approved.new@example.com' },
        expect: {
          tag: 'wrong_email',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'refund-withdrawn',
    tag: 'refund',
    title: 'A patient who takes the refund back and keeps the note gets no refund queued',
    patient: 'approved',
    turns: [
      {
        subject: 'Refund',
        body: 'Can I get a refund please?',
        extracted: { refundRequest: 'asks' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'ask_refund_reason',
          queue: null,
          status: 'WAITING_PATIENT',
        },
      },
      {
        subject: 'Re: Refund',
        body: 'It took a while, but please do not void the note. I still want to keep it.',
        extracted: { refundRequest: 'not_asking', refundReason: 'other' },
        expect: {
          tag: 'refund',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'wrong-email-while-dates-pending',
    tag: 'wrong_email',
    title: 'A corrected address reaches Jason while a dates request still waits',
    patient: 'approved',
    turns: [
      {
        subject: 'Dates on my note',
        body: 'My note has the wrong dates. I was out {daysAgo:3} through {daysAgo:2}.',
        classified: { tag: 'dates_wrong', probability: 0.95 },
        extracted: { firstDay: '{daysAgo:3}', lastDay: '{daysAgo:2}' },
        expect: {
          tag: 'dates_wrong',
          actions: [],
          reply: 'queued_dates',
          queue: 'DATES',
          status: 'WAITING_DOCTOR',
        },
      },
      {
        subject: 'Re: Dates on my note',
        body: 'Also, my email on the order is wrong. The right one is fake.approved.new@example.com.',
        extracted: { correctEmail: 'fake.approved.new@example.com' },
        expect: {
          tag: 'wrong_email',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'wrong-email-order-elsewhere',
    tag: 'wrong_email',
    title: 'Unknown sender says the order has a mistyped address: Jason checks it is theirs',
    patient: 'stranger',
    turns: [
      {
        subject: 'Wrong email on my order',
        body: 'I put approved.playground@example.com on my order by mistake. This is my right email, can you send my note here?',
        extracted: {
          correctEmail: 'stranger.playground@example.com',
          wrongEmail: 'approved.playground@example.com',
        },
        expect: {
          tag: 'wrong_email',
          actions: [],
          reply: 'queued_review',
          queue: 'REVIEW',
          status: 'WAITING_DOCTOR',
        },
      },
    ],
  },
  {
    id: 'not-patient-sales-pitch',
    tag: 'not_patient',
    title: 'A sales pitch gets no reply, no draft and no item',
    patient: 'stranger',
    turns: [
      {
        subject: 'Grow your clinic',
        body: 'Hi team, we help telehealth companies rank first on Google. Book a free 15 minute strategy call with our agency this week and get 20% off your first campaign. Unsubscribe here.',
        classified: { tag: 'not_patient', probability: 0.97 },
        expect: { tag: null, actions: [], reply: null, queue: null, status: 'CLOSED' },
      },
    ],
  },
  {
    id: 'not-patient-bank-alert',
    tag: 'not_patient',
    title: 'A bank alert gets no reply, no draft and no item',
    patient: 'stranger',
    turns: [
      {
        subject: 'Your statement is ready',
        body: 'Your December business checking statement is now available. Sign in to online banking to view it. This is an automated message, please do not reply.',
        classified: { tag: 'not_patient', probability: 0.97 },
        expect: { tag: null, actions: [], reply: null, queue: null, status: 'CLOSED' },
      },
    ],
  },
]
