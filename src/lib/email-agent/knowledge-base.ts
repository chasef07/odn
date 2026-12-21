import { FAQ_ENTRIES, type FaqEntry } from '@/lib/faq'

export type KnowledgeEntry = FaqEntry

const SITE_FAQ_PROMISING_REFUNDS = ['acceptance']

const EMAIL_ONLY_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'about_odn',
    question: 'Do you have an office I can visit?',
    answer:
      'OnlineDoctorNote is a telehealth service. Everything is done virtually: you submit your request online and a licensed doctor reviews it. There is no office to visit.',
  },
  {
    id: 'licensing',
    question: 'Is the doctor licensed in my state?',
    answer:
      'Yes. The doctor who signs your note is fully licensed in the state on your order, the state you were in when you made your request. The doctor is physically based in Florida, which is why you may see a Florida address.',
  },
  {
    id: 'restrictions',
    question: 'Does my note have any restrictions?',
    answer:
      'If your note does not list any restrictions, there are none, and you can return to normal activities.',
  },
  {
    id: 'issue_date',
    question: 'Can the doctor change the evaluation date or the issue date on my note?',
    answer:
      'The doctor cannot modify the date of evaluation or the issue date because the note is based on when the request was made and when the medical chart was created. Patients often delay seeking care until symptoms worsen, so this is not unusual. Your employer or school can verify the note by scanning its QR code.',
  },
  {
    id: 'how_far_back',
    question: 'How far back can my note go?',
    answer: 'Our guidelines do not permit us to authorize a note more than 7 days in the past.',
  },
  {
    id: 'consecutive_days',
    question: 'Can my note cover days that are not in a row?',
    answer: 'No. The dates on a note always need to be consecutive.',
  },
  {
    id: 'future_date',
    question: 'Can I get a note for a future date?',
    answer:
      "We can't issue a note for a future date. Please email us on the day of your absence. If your absence is for a planned procedure, or you are off over the weekend and need the following Monday excused, reply with the details and our team will review it.",
  },
  {
    id: 'employer_forms',
    question: 'My employer sent me forms. Which ones do you fill out?',
    answer:
      "We complete the Own Health Condition form, and that's the form we ask you to send us. We generally don't fill out the Leave as an Accommodation form, which is for disabilities. The authorization to obtain and disclose information form should be filled out by you, not by us. A Return to Work (RTW) form isn't needed: all of its information is on the Own Health Condition form. If you only have the RTW form, please send us the Own Health Condition form instead.",
  },
  {
    id: 'return_date',
    question: 'When can I return, and can the return wording change?',
    answer:
      "Your note says you may return after the last excused day. For example, 'after the 9th' means you can return on the 10th. This wording can't be changed.",
  },
  {
    id: 'verification',
    question: 'How can my employer or school verify my note?',
    answer:
      'Your employer or school can verify the note by scanning the QR code. We will never provide any personal health information without your written request.',
  },
  {
    id: 'send_to_employer',
    question: 'Can you send my note to my employer?',
    answer:
      'We are not able to send the note directly to your employer. You can forward the email or the PDF.',
  },
  {
    id: 'local_clinic',
    question: 'Is there a clinic near me?',
    answer: 'We are a national telehealth company and do not have local walk-in clinics.',
  },
  {
    id: 'note_format',
    question: "Can you change the note's format, wording or address?",
    answer:
      "We're not able to change the note's format or wording. We have issued over 100,000 notes in this format.",
  },
  {
    id: 'what_notes_cover',
    question: 'What absences can a note cover?',
    answer:
      "Notes are for absences due to a current medical condition. We can't issue notes for vacation, travel, family events, legal purposes or pets.",
  },
  {
    id: 'under_18',
    question: 'Can I get a note if I am under 18?',
    answer:
      'A parent or guardian needs to email us from their own email address authorizing the note, including their full name and date of birth.',
  },
  {
    id: 'new_request',
    question: 'Can I make a new request after a denial?',
    answer:
      "You will need to create a new request. All requests require a doctor's review and approval.",
  },
  {
    id: 'real_company',
    question: 'Is this legit?',
    answer: 'We are a real telehealth company with real doctors.',
  },
]

export const KNOWLEDGE_BASE: readonly KnowledgeEntry[] = [
  ...FAQ_ENTRIES.filter((entry) => !SITE_FAQ_PROMISING_REFUNDS.includes(entry.id)),
  ...EMAIL_ONLY_ENTRIES,
]

export const ADDED_ENTRY_PREFIX = 'added_'

export function withAddedEntries(
  added: readonly { id: string; question: string; answer: string }[]
): KnowledgeEntry[] {
  return [
    ...KNOWLEDGE_BASE,
    ...added.map(({ id, question, answer }) => ({
      id: `${ADDED_ENTRY_PREFIX}${id}`,
      question,
      answer,
    })),
  ]
}

export function knowledgeBaseText(entries: readonly KnowledgeEntry[] = KNOWLEDGE_BASE): string {
  return entries
    .map((entry) => `[${entry.id}]\nQ: ${entry.question}\nA: ${entry.answer}`)
    .join('\n\n')
}
