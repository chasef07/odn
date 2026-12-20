import type { PatientMailer } from '@/lib/email'
import { commitNoteCorrection } from '@/db/submissions'
import type { Submission } from '@/db/types'
import type { DateOnly } from '@/lib/dates'
import {
  NoteReissueManualReviewError,
  reissueApprovedNote,
  type Guardian,
  type NoteCorrection,
} from '@/lib/note-reissue'

export const REISSUE_PURPOSES = ['work', 'school', 'both', 'travel'] as const
export type ReissuePurpose = (typeof REISSUE_PURPOSES)[number]

export type ReissueNoteInput =
  | {
      submissionId: string
      kind: 'DOB'
      value: { dateOfBirth: DateOnly; guardian: Guardian | null }
    }
  | { submissionId: string; kind: 'PURPOSE'; value: { notePurpose: ReissuePurpose } }
  | { submissionId: string; kind: 'NAME_SPELLING'; value: { firstName: string; lastName: string } }
  | { submissionId: string; kind: 'DATES'; value: { firstDayOff: DateOnly; lastDayOff: DateOnly } }

export type ReissueNoteResult = { submissionId: string; verificationId: string }

export type ReissueNoteDeps = { sendPatientEmail: PatientMailer }

export async function reissueNote(
  input: ReissueNoteInput,
  { sendPatientEmail }: ReissueNoteDeps
): Promise<ReissueNoteResult> {
  const note = await reissueApprovedNote(input.submissionId, correctionFor(input), {
    commit: commitNoteCorrection,
    sendNote: sendPatientEmail,
    check: (submission) => checkPreconditions(input, submission),
  })
  return { submissionId: note.submissionId, verificationId: note.verificationId }
}

function correctionFor(input: ReissueNoteInput): NoteCorrection {
  switch (input.kind) {
    case 'DOB':
      return input.value.guardian
        ? { patientDateOfBirth: input.value.dateOfBirth, guardian: input.value.guardian }
        : { patientDateOfBirth: input.value.dateOfBirth }
    case 'PURPOSE':
      return { notePurpose: input.value.notePurpose, otherNotePurpose: null }
    case 'NAME_SPELLING':
      return { patientFirstName: input.value.firstName, patientLastName: input.value.lastName }
    case 'DATES':
      return input.value
  }
}

function checkPreconditions(input: ReissueNoteInput, submission: Submission): void {
  if (input.kind === 'PURPOSE' && !REISSUE_PURPOSES.includes(input.value.notePurpose)) {
    throw new NoteReissueManualReviewError(`Purpose ${input.value.notePurpose} cannot be reissued`)
  }
  if (
    input.kind === 'NAME_SPELLING' &&
    !isSpellingFix(
      { firstName: submission.patientFirstName, lastName: submission.patientLastName },
      input.value
    )
  ) {
    throw new NoteReissueManualReviewError('name change not a spelling fix')
  }
}

type Name = { firstName: string; lastName: string }

export function isSpellingFix(current: Name, corrected: Name): boolean {
  const parts: [string, string][] = [
    [current.firstName.trim(), corrected.firstName.trim()],
    [current.lastName.trim(), corrected.lastName.trim()],
  ]
  if (parts.some(([, next]) => next === '')) return false
  if (parts.every(([before, next]) => before === next)) return false
  return parts.every(([before, next]) => {
    const distance = editDistance(before.toLowerCase(), next.toLowerCase())
    return distance <= Math.max(1, Math.floor(Math.max(before.length, next.length) / 4))
  })
}

export function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
      }
    }
  }
  return d[a.length][b.length]
}
