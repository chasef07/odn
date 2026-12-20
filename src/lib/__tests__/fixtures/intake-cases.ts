import type { IntakeParseResult } from '@/lib/intake'

type Verdict = IntakeParseResult['kind']

const ACCEPT: Verdict = 'valid'
const RULE: Verdict = 'rule_failure'
const SHAPE: Verdict = 'shape_failure'

export const now = new Date('2026-06-15T12:00:00Z')
const iso = (date: Date) => date.toISOString().slice(0, 10)
const daysFromToday = (days: number) => {
  const date = new Date(now)
  date.setUTCDate(date.getUTCDate() + days)
  return iso(date)
}
const bornYearsAgo = (years: number, dayShift = 0) => {
  const date = new Date(now)
  date.setUTCFullYear(date.getUTCFullYear() - years)
  date.setUTCDate(date.getUTCDate() + dayShift)
  return iso(date)
}

const myself = {
  state: 'Virginia',
  recipient: 'myself',
  patientFirstName: 'John',
  patientLastName: 'Doe',
  patientDateOfBirth: '1990-01-01',
  email: 'john@example.com',
  phone: '(555) 123-4567',
  smsOptIn: true,
  notePurpose: 'work',
  firstDayOff: daysFromToday(-1),
  lastDayOff: daysFromToday(1),
  absenceReason: 'Feeling sick',
  symptoms: ['Fever or chills'],
  otherSymptomText: '',
  additionalInformation: '',
  offerCode: 'friends20',
  attribution: { first: {}, last: {} },
}
const someoneElse = {
  ...myself,
  recipient: 'someone_else',
  patientDateOfBirth: bornYearsAgo(10),
  guardianFirstName: 'Jane',
  guardianLastName: 'Doe',
  guardianDateOfBirth: '1980-01-01',
}

type Case = [label: string, draft: unknown, expected: Verdict]
export const cases: Case[] = []
const add = (label: string, draft: unknown, expected: Verdict) =>
  cases.push([label, draft, expected])

add('ui baseline myself', myself, ACCEPT)
add('ui baseline someone_else', someoneElse, ACCEPT)

add('patient turned 18 today', { ...myself, patientDateOfBirth: bornYearsAgo(18) }, ACCEPT)
add('patient turns 18 tomorrow', { ...myself, patientDateOfBirth: bornYearsAgo(18, 1) }, RULE)
add('patient born before 1900', { ...myself, patientDateOfBirth: '1899-12-31' }, RULE)
add('patient DOB not ISO', { ...myself, patientDateOfBirth: '01/01/1990' }, SHAPE)
add('patient DOB blank', { ...myself, patientDateOfBirth: '' }, SHAPE)
add('child patient DOB tomorrow', { ...someoneElse, patientDateOfBirth: daysFromToday(1) }, RULE)
add(
  'guardian turns 18 tomorrow',
  { ...someoneElse, guardianDateOfBirth: bornYearsAgo(18, 1) },
  RULE
)
add(
  'guardian names blank',
  { ...someoneElse, guardianFirstName: '  ', guardianLastName: ' ' },
  RULE
)
add('guardian DOB missing', { ...someoneElse, guardianDateOfBirth: '' }, RULE)

add(
  'absence starts 8 days ago',
  { ...myself, firstDayOff: daysFromToday(-8), lastDayOff: daysFromToday(-8) },
  RULE
)
add(
  'absence starts 7 days ago for 7 days',
  { ...myself, firstDayOff: daysFromToday(-7), lastDayOff: daysFromToday(-1) },
  ACCEPT
)
add(
  'absence 8 days long',
  { ...myself, firstDayOff: daysFromToday(0), lastDayOff: daysFromToday(7) },
  RULE
)
add(
  'absence reversed',
  { ...myself, firstDayOff: daysFromToday(0), lastDayOff: daysFromToday(-1) },
  RULE
)
add('absence invalid date', { ...myself, lastDayOff: '2026-13-01' }, SHAPE)

add('phone 10 digits with +1', { ...myself, phone: '+1 555 123 4567' }, ACCEPT)
add('phone too short', { ...myself, phone: '555123456' }, RULE)
add('phone as a number', { ...myself, phone: 5551234567 }, SHAPE)

add('state with spaces around it', { ...myself, state: ' Virginia ' }, ACCEPT)
add('state abbreviation rejected', { ...myself, state: 'CA' }, RULE)
add('state blank', { ...myself, state: '   ' }, SHAPE)

add('email with plus and uppercase', { ...myself, email: 'A.B+tag@Example.COM' }, ACCEPT)
add('email typo domain rejected', { ...myself, email: 'x@gmail.con' }, RULE)
add('email blank', { ...myself, email: '   ' }, SHAPE)
add('email as an array', { ...myself, email: ['a@b.com'] }, SHAPE)

add(
  'note purpose travel not for insurance',
  { ...myself, notePurpose: 'travel', travelInsuranceClaim: 'no' },
  ACCEPT
)
add(
  'note purpose travel for insurance',
  { ...myself, notePurpose: 'travel', travelInsuranceClaim: 'yes' },
  RULE
)
add('note purpose travel without answer', { ...myself, notePurpose: 'travel' }, RULE)
add(
  'note purpose other with text',
  { ...myself, notePurpose: 'other', otherNotePurpose: 'Gym' },
  ACCEPT
)
add('note purpose other without text', { ...myself, notePurpose: 'other' }, RULE)
add('note purpose legal', { ...myself, notePurpose: 'legal' }, RULE)
add('note purpose empty', { ...myself, notePurpose: '' }, SHAPE)

add(
  'last name with punctuation and unicode',
  { ...myself, patientLastName: "O'Brien-Muñoz" },
  ACCEPT
)
add('last name with digits', { ...myself, patientLastName: 'X Æ A-12' }, RULE)
add('last name only spaces', { ...myself, patientLastName: '   ' }, SHAPE)

add(
  'reason Other with text skips symptoms',
  { ...myself, absenceReason: 'Other', otherAbsenceReason: 'Moving', symptoms: [] },
  ACCEPT
)
add('reason Other without text', { ...myself, absenceReason: 'Other', symptoms: [] }, RULE)
add(
  "reason Doctor's appointment with type skips symptoms",
  { ...myself, absenceReason: "Doctor's appointment", appointmentType: 'Dentist', symptoms: [] },
  ACCEPT
)
add(
  "reason Doctor's appointment without type",
  { ...myself, absenceReason: "Doctor's appointment", symptoms: [] },
  RULE
)
add(
  'reason Taking care of someone without medical issue',
  { ...myself, absenceReason: 'Taking care of someone', symptoms: ['Parent'] },
  RULE
)
add(
  'reason Accident or injury without body part',
  { ...myself, absenceReason: 'Accident or injury', symptoms: ['Fall'] },
  RULE
)
add(
  'reason Feeling sick without symptoms',
  { ...myself, absenceReason: 'Feeling sick', symptoms: [] },
  RULE
)
add('reason free text', { ...myself, absenceReason: 'illness' }, RULE)
add('symptom Other without text', { ...myself, symptoms: ['Other'] }, RULE)
add(
  'symptom Other with text',
  { ...myself, symptoms: ['Other'], otherSymptomText: 'Dizzy' },
  ACCEPT
)
add('symptoms as a string', { ...myself, symptoms: 'Fever' }, SHAPE)

add('recipient invalid', { ...myself, recipient: 'pet' }, SHAPE)
add(
  'additional information 1001 chars',
  { ...myself, additionalInformation: 'x'.repeat(1001) },
  RULE
)
add('sms opt in as a string', { ...myself, smsOptIn: 'yes' }, SHAPE)
add('empty draft', {}, SHAPE)
