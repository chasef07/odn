import { describe, expect, it } from 'vitest'
import { db } from '../pool'
import { sql } from '../sql'
import { insert, set } from '../table'
import { changeRequests, supportCaseMessages, supportCases } from '../tables'
import { openSupportCase } from '../support-case-lifecycle'
import { addCaseMessage, findSupportCase } from '../support-cases'
import {
  CLOSED_LIMIT,
  closedMetrics,
  countClosedCases,
  listActiveCases,
  listClosedCases,
  tagVolume,
} from '../support-inbox'
import { PASSED_TO_TEAM } from '../types'
import type { ChangeRequestStatus, JsonValue, SupportCase, SupportCaseStatus } from '../types'
import { seedSubmission } from './seed'

const base = new Date('2026-12-01T15:00:00.000Z')
const minutes = (n: number) => new Date(base.getTime() + n * 60000)

async function caseOf(
  email: string,
  change: { status?: SupportCaseStatus; createdAt?: Date; updatedAt?: Date; closedAt?: Date } = {}
): Promise<SupportCase> {
  const opened = await openSupportCase({
    channel: 'EMAIL',
    patientEmail: email,
    submissionId: null,
    at: change.createdAt ?? base,
  })
  const status = change.status ?? 'OPEN'
  await db.affected(
    sql`UPDATE support_cases SET ${set(supportCases, {
      status,
      closedAt: status === 'CLOSED' ? (change.closedAt ?? base) : null,
      updatedAt: change.updatedAt ?? base,
    })} WHERE id = ${opened.id}`
  )
  const found = await findSupportCase(opened.id)
  if (!found) throw new Error('no case')
  return found
}

async function message(
  caseId: string,
  sentAt: Date,
  change: { body?: string; outcome?: JsonValue | null; writtenBy?: string; createdAt?: Date } = {}
) {
  await db.affected(
    sql`${insert(supportCaseMessages, {
      caseId,
      direction: 'INBOUND',
      from: 'pat@example.com',
      subject: 'Hi',
      body: change.body ?? 'hello',
      sentAt,
      outcome: change.outcome ?? null,
      writtenBy: change.writtenBy ?? null,
      createdAt: change.createdAt ?? sentAt,
    })}`
  )
}

async function request(
  caseId: string,
  status: ChangeRequestStatus,
  createdAt: Date,
  kind: 'DATES' | 'REVIEW' = 'DATES',
  reason = 'r'
) {
  await db.affected(
    sql`${insert(changeRequests, {
      caseId,
      submissionId: null,
      kind,
      proposed: {},
      summary: 's',
      reason,
      status,
      createdAt,
    })}`
  )
}

describe('listActiveCases', () => {
  it('lists unclosed cases, last updated first', async () => {
    const older = await caseOf('a@example.com', { updatedAt: minutes(1) })
    const newer = await caseOf('b@example.com', { status: 'NEEDS_HUMAN', updatedAt: minutes(2) })
    await caseOf('c@example.com', { status: 'CLOSED' })

    expect((await listActiveCases()).map((found) => found.id)).toEqual([newer.id, older.id])
  })

  it('keeps a closed case listed while it holds an unsent reply', async () => {
    const unsent = await caseOf('a@example.com', { status: 'CLOSED', updatedAt: minutes(1) })
    await caseOf('b@example.com', { status: 'CLOSED', updatedAt: minutes(2) })
    await db.affected(
      sql`UPDATE support_cases SET ${set(supportCases, {
        draftSubject: 'Re: Hi',
        draftBody: 'The doctor declined.',
        draftedAt: minutes(1),
        draftTemplateId: 'decision_refund_declined',
      })} WHERE id = ${unsent.id}`
    )

    expect((await listActiveCases()).map((found) => found.id)).toEqual([unsent.id])
  })

  it('carries the case, its latest message and the outcome of its latest agent turn', async () => {
    const found = await caseOf('a@example.com')
    const other = await caseOf('b@example.com')
    await message(found.id, minutes(1), { body: 'first', outcome: { turn: 1 } })
    await message(found.id, minutes(2), { body: 'second', outcome: { turn: 2 } })
    await message(found.id, minutes(3), { body: 'tie, older', createdAt: minutes(3) })
    await message(found.id, minutes(3), { body: 'tie, newer', createdAt: minutes(4) })
    await message(other.id, minutes(9), { body: 'other case', outcome: { turn: 9 } })

    const rows = (await listActiveCases()).filter((listed) => listed.id === found.id)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({
      ...found,
      lastFrom: 'pat@example.com',
      lastDirection: 'INBOUND',
      lastBody: 'tie, newer',
      lastSentAt: minutes(3),
      lastOutcome: { turn: 2 },
      decisions: 0,
      oldestDecisionAt: null,
      handOffs: 0,
      reviewReason: null,
    })
  })

  it("keeps showing the patient's words after the line that the team has them", async () => {
    const found = await caseOf('a@example.com')
    await message(found.id, minutes(1), { body: 'It is about my order' })
    await addCaseMessage({
      caseId: found.id,
      direction: 'OUTBOUND',
      from: 'Support',
      subject: 'Re: Hi',
      body: 'The team has it.',
      sentAt: minutes(2),
      outcome: null,
      templateId: PASSED_TO_TEAM,
    })

    expect(await listActiveCases()).toEqual([
      expect.objectContaining({ lastDirection: 'INBOUND', lastBody: 'It is about my order' }),
    ])
  })

  it('takes the later of two agent turns sent at the same time', async () => {
    const found = await caseOf('a@example.com')
    await message(found.id, minutes(1), { outcome: { turn: 1 }, createdAt: minutes(1) })
    await message(found.id, minutes(1), { outcome: { turn: 2 }, createdAt: minutes(2) })

    const rows = await listActiveCases()
    expect(rows).toHaveLength(1)
    expect(rows[0].lastOutcome).toEqual({ turn: 2 })
  })

  it('counts only the pending decisions of that case, not hand-offs or ones waiting on the patient, and dates the oldest', async () => {
    const found = await caseOf('a@example.com')
    const other = await caseOf('b@example.com')
    await request(found.id, 'APPROVED', minutes(1))
    await request(found.id, 'NEEDS_INFO', minutes(3))
    await request(found.id, 'PENDING', minutes(5))
    await request(found.id, 'PENDING', minutes(4))
    await request(found.id, 'DECLINED', minutes(2))
    await request(found.id, 'PENDING', minutes(0), 'REVIEW')
    await request(found.id, 'PENDING', minutes(1), 'REVIEW')
    await request(found.id, 'PENDING', minutes(2), 'REVIEW')
    await request(found.id, 'APPROVED', minutes(0), 'REVIEW')
    await request(other.id, 'PENDING', minutes(0), 'REVIEW')
    await request(other.id, 'NEEDS_INFO', minutes(0), 'REVIEW')
    await request(other.id, 'PENDING', minutes(0))

    const [row] = (await listActiveCases()).filter((listed) => listed.id === found.id)

    expect(row).toMatchObject({ decisions: 2, oldestDecisionAt: minutes(4), handOffs: 3 })
  })

  it("carries the reason of the case's newest pending hand-off", async () => {
    const found = await caseOf('a@example.com')
    const other = await caseOf('b@example.com')
    await request(found.id, 'PENDING', minutes(1), 'REVIEW', 'older hand-off')
    await request(found.id, 'PENDING', minutes(3), 'REVIEW', 'newest hand-off')
    await request(found.id, 'APPROVED', minutes(5), 'REVIEW', 'handled hand-off')
    await request(found.id, 'PENDING', minutes(6), 'DATES', 'a decision')
    await request(other.id, 'PENDING', minutes(9), 'REVIEW', 'other case')

    const [row] = (await listActiveCases()).filter((listed) => listed.id === found.id)

    expect(row.reviewReason).toBe('newest hand-off')
  })

  it('finds a case by part of the email in any case, by case id or by order reference', async () => {
    const byEmail = await caseOf('Pat.Smith@Example.com')
    const byOrder = await caseOf('kim@example.com')
    await caseOf('lee@example.com')
    const order = await seedSubmission(
      { status: 'APPROVED', refund: 'none' },
      { id: 'abcd1234-0000-4000-8000-000000000000', email: 'KIM@example.com' }
    )
    await seedSubmission(
      { status: 'APPROVED', refund: 'none' },
      { id: 'ffff1234-0000-4000-8000-000000000000', email: 'someone@example.com' }
    )
    const ids = async (search: string) => (await listActiveCases(search)).map((found) => found.id)

    expect(await ids('pat.smith')).toEqual([byEmail.id])
    expect(await ids(byOrder.id.slice(0, 8).toUpperCase())).toEqual([byOrder.id])
    expect(await ids(order.id.slice(0, 8).toUpperCase())).toEqual([byOrder.id])
    expect(await ids(`#${byOrder.id.slice(0, 8)}`)).toEqual([byOrder.id])
    expect(await ids(`Ref: ${order.id.slice(0, 8)}`)).toEqual([byOrder.id])
    expect(await ids('FFFF1234')).toEqual([])
    expect(await ids('  ')).toHaveLength(3)
  })
})

describe('listClosedCases and countClosedCases', () => {
  it('lists only closed cases, last closed first, and counts them', async () => {
    const first = await caseOf('a@example.com', { status: 'CLOSED', closedAt: minutes(1) })
    const second = await caseOf('b@example.com', { status: 'CLOSED', closedAt: minutes(2) })
    await caseOf('c@example.com', { status: 'OPEN' })

    expect((await listClosedCases()).map((found) => found.id)).toEqual([second.id, first.id])
    expect(await countClosedCases()).toBe(2)
    expect(await countClosedCases('b@')).toBe(1)
    expect((await listClosedCases('b@')).map((found) => found.id)).toEqual([second.id])
  })

  it(`lists at most ${CLOSED_LIMIT}`, async () => {
    for (let n = 0; n <= CLOSED_LIMIT; n++) {
      await caseOf(`p${n}@example.com`, { status: 'CLOSED', closedAt: minutes(n) })
    }

    expect(await listClosedCases()).toHaveLength(CLOSED_LIMIT)
    expect(await countClosedCases()).toBe(CLOSED_LIMIT + 1)
  })
})

describe('closedMetrics', () => {
  it('counts cases closed since the window began, those closed without Jason, and the median time to close', async () => {
    const since = minutes(60)
    const agentOnly = await caseOf('a@example.com', {
      status: 'CLOSED',
      createdAt: minutes(0),
      closedAt: minutes(60),
    })
    await message(agentOnly.id, minutes(1))
    const withRequest = await caseOf('b@example.com', {
      status: 'CLOSED',
      createdAt: minutes(0),
      closedAt: minutes(120),
    })
    await request(withRequest.id, 'APPROVED', minutes(1))
    const withJasonReply = await caseOf('c@example.com', {
      status: 'CLOSED',
      createdAt: minutes(0),
      closedAt: minutes(600),
    })
    await message(withJasonReply.id, minutes(2), { writtenBy: 'doc@example.com' })
    await caseOf('d@example.com', {
      status: 'CLOSED',
      createdAt: minutes(0),
      closedAt: minutes(59),
    })
    await caseOf('e@example.com', { status: 'OPEN' })

    expect(await closedMetrics(since)).toEqual({
      closed: 3,
      closedByAgent: 1,
      medianCloseSeconds: 7200,
    })
  })

  it('judges each closed case by its own requests and messages', async () => {
    const withRequest = await caseOf('a@example.com', { status: 'CLOSED' })
    await request(withRequest.id, 'APPROVED', minutes(1))
    const withJasonReply = await caseOf('b@example.com', { status: 'CLOSED' })
    await message(withJasonReply.id, minutes(2), { writtenBy: 'doc@example.com' })
    await caseOf('c@example.com', { status: 'CLOSED' })
    await caseOf('d@example.com', { status: 'CLOSED' })

    expect(await closedMetrics(base)).toMatchObject({ closed: 4, closedByAgent: 2 })
  })

  it('has no median when nothing closed', async () => {
    expect(await closedMetrics(base)).toEqual({
      closed: 0,
      closedByAgent: 0,
      medianCloseSeconds: null,
    })
  })
})

describe('tagVolume', () => {
  it('counts agent turns since the window began by classified tag, busiest first', async () => {
    const found = await caseOf('a@example.com')
    const turn = (tag: string | null) => ({ intent: tag === null ? null : { tag } })
    await message(found.id, minutes(10), { outcome: turn('note_status') })
    await message(found.id, minutes(11), { outcome: turn('note_status') })
    await message(found.id, minutes(12), { outcome: turn('refund_request') })
    await message(found.id, minutes(13), { outcome: turn('general_question') })
    await message(found.id, minutes(14), { outcome: turn(null) })
    await message(found.id, minutes(15))
    await message(found.id, minutes(16), {
      outcome: { intent: { tag: 'general_question' }, workflow: { tag: 'refund_request' } },
    })
    await message(found.id, minutes(1), { outcome: turn('refund_request') })

    expect(await tagVolume(minutes(10))).toEqual([
      { tag: 'note_status', turns: 2 },
      { tag: 'refund_request', turns: 2 },
      { tag: 'general_question', turns: 1 },
      { tag: 'none', turns: 1 },
    ])
  })
})
