# Email support agent: spec

Status: draft for review. Owner: Kyle. Client: OnlineDoctorNote (ODN).

Source of the requirements: the client's "Final AI requests" Google Doc. AI phone calls and employer verification are out of scope for v1.

## 1. Goal

An AI agent answers every email to `hello@onlinedoctornote.com`, around the clock. It answers routine questions itself, runs a small set of approved workflows in the app, and queues everything that needs a doctor for Jason in the admin dashboard. It never claims an action happened unless the action succeeded.

Success means:

- Jason and staff stop working the Gmail inbox for routine requests.
- Every request that needs Jason arrives with the information he needs, so he decides without emailing the patient.
- No unsafe reply: no patient data sent to an unverified sender, no refund offered by the agent, no medical advice, no false "sent" or "done".

## 2. Decisions already made

| Decision      | Choice                                                                                                                                                           |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it is   | This repo, same Next.js app, same database, same Cloud Run services.                                                                                             |
| SDK           | Vercel AI SDK v7 (`ai`), already used by the data agent in `src/lib/agent`.                                                                                      |
| Model host    | Telnyx inference, covered by our BAA (to confirm it covers inference, see section 13).                                                                           |
| Launch mode   | Live from day one, no draft mode. Safety comes from guardrails (section 7) and an offline replay test (section 10) that must pass before each workflow turns on. |
| Support cases | Email and SMS share one support case model.                                                                                                                      |
| Refunds       | Only Jason, in the app, approves or denies a refund. The agent never offers or promises one. It collects the reason and queues the request.                      |
| Agent scope   | Approved FAQs plus approved tool workflows. Anything else is flagged for a human.                                                                                |
| SMS           | Stays the existing menu bot. We only add what the client spec asks: linking SMS and email cases, and closing one when the other resolves.                        |
| Under 18      | A note for a minor is reissued in the parent or guardian format once the guardian authorizes.                                                                    |

## 3. How it works

```
Gmail (hello@)
  └─ push notification (Google Pub/Sub) ──► POST /api/webhooks/gmail
                                               │ verify, fetch new messages, store once
                                               ▼
                                         support_messages ──► support case (new or existing)
                                               │
                                               ▼
                                         agent job (pg job table)
                                               │
        ┌──────────────────────────────────────┼─────────────────────────────────┐
        ▼                                      ▼                                 ▼
  1. safety check               2. agent loop (AI SDK, tools by stage)   3. reply check
  emergency → safety reply       read, verify, act, queue                 rules + model check
  + flag, stop                   ends in exactly one outcome tool         pass → send in Gmail thread
                                                                          fail → flag, send nothing
```

Steps for one inbound email:

1. **Ingest.** Gmail `users.watch` sends a Pub/Sub push to `/api/webhooks/gmail`. The route verifies the push token, reads `history.list` from the stored history id, fetches new messages, and stores each once by Gmail message id. Mail from our own sending addresses, bounces and auto-replies is stored but not answered.
2. **Attach to a case.** Same Gmail thread → same case. Otherwise the sender's email (and phone, for SMS) finds an open case for the same patient. Otherwise a new case.
3. **Queue a job.** One job per case at a time, so two emails in a row are read together, not answered twice.
4. **Safety check.** A small classifier call looks only for emergencies (self-harm, suicidal thoughts, active seizure, other emergencies). A hit sends the approved safety reply, flags the case as urgent, alerts the team, and stops.
5. **Agent loop.** `generateText` with tools, `stopWhen: stepCountIs(10)`, and `prepareStep` limiting tools to the case's stage (section 6). The system prompt holds the policy, the approved templates, the FAQ, today's date in ET and whether staff are online.
6. **One outcome.** The loop must end by calling exactly one outcome tool: `replyWithTemplate`, `replyFaq`, `askPatient`, or `flagForHuman`. Free text with no outcome tool is treated as a failure and flagged.
7. **Reply check, then send.** Section 7. A passing reply is sent through the Gmail API in the same thread, from `hello@`, and stored on the case.

Follow-ups run on a cron route: a case waiting on the patient for 24 hours gets one follow-up, and every submission still in MAYBE gets a reminder by email (and SMS when opted in) every 24 hours, as the client asks.

### Business hours

The agent replies at any hour. Outside business hours a reply that needs staff or Jason adds the line "Our staff is offline until {next opening}." Hours live in one config in `src/lib`, using `src/lib/dates.ts` for ET.

## 4. Request catalog

"Auto" means the agent finishes it alone. "Queue" means the agent collects what is needed, tells the patient it is under review, and creates a queue item. "Flag" means a human handles it.

| Request                                                   | Handling         | Agent does                                                                                                                                                                                             |
| --------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| General questions: services, process, hours               | Auto             | Answers from the approved FAQ only. No answer in the FAQ → flag.                                                                                                                                       |
| Missing note, note issued                                 | Auto             | Verifies the patient, resends the original note with the same MRN and QR code. A new email address requires the full identity check first.                                                             |
| Missing note, awaiting review                             | Auto             | Says it is awaiting physician review, plus the offline line out of hours.                                                                                                                              |
| Note in MAYBE, patient has not answered                   | Auto             | Repeats the original maybe question.                                                                                                                                                                   |
| Note in MAYBE, patient answers                            | Queue            | Summarizes the answer onto the submission, which returns to Jason's maybe review (client: "pops up in Changes for Review as a summary").                                                               |
| Change issue or evaluation date                           | Auto             | Sends the approved "cannot modify" template.                                                                                                                                                           |
| Excuse a date more than 7 days before request             | Auto             | Compares with the request date and sends the "cannot excuse" template.                                                                                                                                 |
| DOB wrong                                                 | Auto             | Collects the correct DOB, reissues the note. A DOB under 18 switches to the guardian flow: asks for the guardian's full name and DOB, then reissues in the guardian format.                            |
| Purpose to work, school or travel                         | Auto             | Reissues the note with the new purpose.                                                                                                                                                                |
| Name misspelled                                           | Auto             | Reissues with the corrected spelling. A change that is not a spelling fix (a different person) → flag. See open question Q1.                                                                           |
| Accommodations or restrictions after issue                | Auto             | Sends the "not able to include" template and asks whether they still want the note. If they want a refund → refund request below.                                                                      |
| Copy of a previous note                                   | Auto             | Same as missing note, issued.                                                                                                                                                                          |
| Already told we cannot help (denied)                      | Auto             | Restates the decision politely. A refund ask → refund request below.                                                                                                                                   |
| Extension                                                 | Queue            | Asks the reason, confirms symptoms continue, which day changes (first, last, both), and the exact dates. Then queues a date change.                                                                    |
| Dates completely wrong                                    | Queue            | Collects the correct first and last day, warns that a new note voids the original and it can no longer be verified, then queues.                                                                       |
| Diagnosis added or changed                                | Queue            | Sends the HIPAA recommendation. Only if the patient still wants it, records their authorization and queues.                                                                                            |
| Refund request (any reason)                               | Queue            | Asks the reason (no longer needed, denied and wants changes, denied and wants money back, duplicate charge, other), says a refund voids the note, and queues for Jason. Never says one will be issued. |
| Employer or school declined the note                      | Auto, then queue | Sends the "did they give feedback" template to try to fix the note first. A change → change request. Still wants money back → refund request.                                                          |
| Stripe receipt                                            | Flag             | Template not decided yet (Q4).                                                                                                                                                                         |
| Amazon form or other doctor form                          | Queue            | Asks for the form as a PDF attachment, then creates a form request. Other form types get the "cannot assist" reply once the client confirms which (Q3).                                                |
| Duplicate submission (same first, last, DOB)              | Auto             | Asks whether it was intentional (template pending, Q4).                                                                                                                                                |
| Emergency (self-harm, seizure, other)                     | Flag             | Safety reply first, urgent flag, team alert.                                                                                                                                                           |
| Employer verification                                     | Flag             | Out of scope for v1.                                                                                                                                                                                   |
| Anything else, technical problems, suspected altered note | Flag             | Acknowledges receipt and flags.                                                                                                                                                                        |

After Jason decides a queued item, the agent sends the matching template: approved ("The doctor is sending an updated note now"), denied (the decline template plus "if you no longer need the note, let us know"), or "needs more info" (asks Jason's question and returns the answer to his queue). When a change is declined and the patient then asks for a refund, that refund still goes to Jason's queue. This differs from the client doc, which says to refund without approval; the decision in section 2 wins.

## 5. Notes: resend, reissue, void

Today every reissue creates a new `note_verifications` row (new MRN and QR code) and revokes the old ones. PDFs are not stored; they are re-rendered.

| Action  | Used for                                              | MRN and QR      | Old note    |
| ------- | ----------------------------------------------------- | --------------- | ----------- |
| Resend  | Missing note, copy of a note                          | Same active one | Still valid |
| Reissue | DOB, purpose, name, approved date or diagnosis change | New             | Revoked     |
| Void    | Approved refund                                       | None            | Revoked     |

Work needed:

- **Resend** is new: render the PDF from the submission and its active verification without creating one. `scripts/resend-approval-by-email.ts` is close to this.
- **Reissue** reuses the SMS automation path (`regenerateApprovedSubmission` in `src/lib/sms-support-automation.ts`), generalized so the agent and Jason's approvals both call it. It keeps the under-18 guard.
- **Void with refund** is new. Today a refund only happens while denying a note. An approved note needs a new transition in `src/db/submission-lifecycle.ts` (the only writer of `status` and refund columns) that revokes the verification and records the refund, run from Jason's approval.
- Every patient-facing confirmation is sent only after the action returns success. A failure leaves the case open and flagged with the error.

## 6. Tools

Tools are plain TypeScript functions in `src/lib/email-agent/tools.ts`. Each checks its own preconditions in code; the prompt is not the guard. `prepareStep` hides tools the case cannot use yet.

| Stage          | Tools available                                                                                                                               |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Unverified     | `findCaseHistory`, `searchFaq`, `verifyPatient`, outcome tools                                                                                |
| Verified       | the above, plus `getSubmissionStatus`, `resendNote`, `reissueNote`, `proposeChange`, `requestRefund`, `submitMaybeReply`, `createFormRequest` |
| Human takeover | none; the agent does not run                                                                                                                  |

Read and identity:

- `verifyPatient(firstName, lastName, dob)` matches against submissions linked to the sender. Returns only `verified`, `not_verified` or `ambiguous`, never patient data. Like the voice agent's verify tool. Sender address on file alone verifies status questions; resending to an address not on file needs the full check.
- `getSubmissionStatus()` returns status, dates, purpose and what was sent when, for the verified submission only.
- `findCaseHistory()` returns this case's messages across email and SMS.
- `searchFaq(query)` returns approved FAQ entries.

Actions (run immediately):

- `resendNote()` and `reissueNote(kind, value)` with `kind` in DOB, PURPOSE, NAME_SPELLING. Both refuse unless the submission is APPROVED.

Queue (create an item, change nothing):

- `proposeChange(kind, details, summary)` for DATES, EXTENSION, DIAGNOSIS.
- `requestRefund(reason, details)`.
- `submitMaybeReply(summary)`.
- `createFormRequest(attachmentId, details)`.

Outcome (exactly one ends the loop):

- `replyWithTemplate(templateId, slots)`: the normal reply. Slots are typed per template.
- `replyFaq(text, faqIds)`: free text, allowed only when it cites FAQ entries.
- `askPatient(question)`: a clarifying question; the case waits on the patient.
- `flagForHuman(reason, summary)`: sends an acknowledgement template and flags.

## 7. Guardrails

1. **Safety check first** (section 3, step 4), separate from the main loop.
2. **Tools enforce policy in code**: identity, submission status, under-18, the 7-day rule, and "no refund without Jason".
3. **Tools by stage** (section 6).
4. **Typed replies.** Most replies are approved templates with typed slots. Free text is limited to FAQ answers and clarifying questions.
5. **Reply check before send.** Rules: no "sent", "updated", "refunded" or "processed" wording unless a matching tool succeeded in this run; no refund offer; no patient data to an unverified sender; no diagnosis or medical advice; length limit. Then a second, cheaper model call grades the reply against the policy. Either failure → flag, send nothing.
6. **Kill switches.** Each workflow in section 4 can be turned off without a deploy (a settings row). Off → those emails are flagged.
7. **Human takeover.** A pause button per case. While paused the agent does not reply; staff reply from the case page.
8. **Rate limits.** At most N agent replies per case per day; a loop between our address and an auto-responder stops and flags.
9. **Audit.** Every model call, tool call, reply check and sent message is stored on the case.

## 8. Data model

Proposed tables, each with a lifecycle module in `src/db` written in the same pattern as `src/db/sms-support-lifecycle.ts` (named steps, guarded `UPDATE`, typed refusals, database tests):

- `support_cases`: one per patient issue, any channel. Replaces `sms_support_tickets`: status (OPEN, WAITING_PATIENT, WAITING_DOCTOR, NEEDS_HUMAN, PAUSED, CLOSED), urgent flag, linked submission, verified state, summary, flag reason. The SMS bot's menu state moves to a column on the case.
- `support_messages`: every inbound and outbound message on a case, with channel (EMAIL, SMS), Gmail message and thread ids or the `sms_messages` row.
- `support_jobs`: the agent's job queue, generalized from `sms_support_jobs`.
- `change_requests`: the Changes for Review queue. Kind (DATES, EXTENSION, DIAGNOSIS, REFUND, MAYBE_REPLY), the proposed values, AI summary, status (PENDING, NEEDS_INFO, APPROVED, DECLINED, APPLIED, FAILED), decided by and when.
- `form_requests`: the Forms queue. Stored PDF, status (REQUESTED, RECEIVED, COMPLETED, SENT), requested, completed and sent times.
- `gmail_sync`: the mailbox's last history id and watch expiry.

Merging `sms_support_tickets` into `support_cases` means updating the SMS code, its tests and the `local/sms-lifecycle-owner` lint rule, which names the old tables. That is a migration project of its own (phase 1).

Form PDFs are the first files we store. They need a private GCS bucket. Open question for the CTO: the bucket and its retention.

## 9. Dashboard work

Agent-related:

- **Changes for Review**: works like the pending review queue. Shows the original intake form with a callout box at the top (the requested change, the reason, the AI summary). Buttons: Approve, Decline, Request more info. Approve runs the reissue or the void and refund, then the agent emails the patient.
- **Forms**: the PDF, the email thread, prefilled patient basics. Jason completes the form, uploads it, and marks it sent to the patient and employer; it is emailed through Resend.
- **Flagged**: everything the agent could not resolve, urgent first.
- **Case page**: the conversation across email and SMS, the agent's actions, the pause button, and a reply box.

Independent of the agent, can ship first:

- New maybe reasons: Seizures and Fever, with the client's questions (`src/lib/maybe-reasons.ts`).
- New approval options: approve with suicidal-thoughts resources (stays flagged for follow-up), approve with 60-day warning, approve with ER warning.

## 10. Model and evaluation

- **Benchmark that fits**: τ²-bench (an agent following a policy, with tools, talking to a customer). Public open-weight scores conflict across sites, so we decide on our own test set.
- **Candidates on Telnyx**: GLM-5.3 (already used by the data agent) and Kimi K3 for the main loop; GLM-5.3 Flash or Qwen3.8-27B for the safety check and reply check.
- **Test set**: about 200 real past email threads from the client, covering every row of section 4, each labelled with the expected outcome tool, template and queue item. A replay harness runs each thread against stubbed tools and scores outcome, tool calls, and reply check.
- **Simulated patients**: τ²-style. A model plays the patient for multi-turn cases (extension, refund, under-18) to test the questions the agent asks.
- **Gate**: a workflow turns on only when its rows pass the agreed bar (Q7), with zero unsafe replies. The test runs in CI on prompt or tool changes.

## 11. Phases

| Phase | Ships                                                                                                                                                                      |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Maybe reasons and approval options (section 9). Gmail ingestion and storage, no replies. Replay harness and test set.                                                      |
| 1     | `support_cases` model, SMS migrated onto it. Agent live for FAQ, status, resend, date-policy templates, MAYBE replies and reminders, emergencies, Flagged queue, takeover. |
| 2     | Auto reissues (DOB, purpose, name, guardian). Changes for Review with dates, extensions, diagnosis and refunds, plus void with refund. 24-hour follow-ups.                 |
| 3     | Forms queue and form storage. SMS and email case linking and auto-close.                                                                                                   |

## 12. Open questions for the client

- Q1. Name changes: the client lists them as automatic. Only a spelling fix is automatic here; a different name is flagged. OK?
- Q2. Identity: first name, last name and DOB are printed on the note. Enough to resend to a new address?
- Q3. Forms: which form types besides Amazon? Which get the "cannot assist" reply? Should we prefill them? Who sends the completed form to the employer, and how?
- Q4. Missing templates: duplicate submission, Stripe receipt, emergency safety reply, flag acknowledgement, guardian authorization.
- Q5. Emergencies: who is alerted, how, and after hours?
- Q6. Business hours and holidays, and the exact offline wording.
- Q7. The accuracy bar before a workflow goes live.
- Q8. MAYBE reminders every 24 hours: is there a limit, or do they stop after some days?

## 13. Needed from Kyle

- [ ] About 200 past email threads covering every request type (the test set).
- [ ] Google Workspace: a service account with access to `hello@onlinedoctornote.com` and a Pub/Sub topic in `acuity-health-prod`.
- [ ] Confirmation that the Telnyx BAA covers the inference API, not only voice and SMS.
- [ ] Business hours.
- [ ] Client answers to section 12.
- [ ] CTO review of sections 5 and 8.

## Appendix: the same agent on a general-purpose harness

What if, instead of the design above, we ran a general-purpose agent, like a Grok bot, an OpenClaw-style bot, or the Claude Agent SDK, that watches the inbox and decides what to do on its own?

What it would look like:

- A separate long-running service, outside the app.
- The policy as a prose file (skills or a playbook) instead of the catalog in section 4 and typed templates.
- Gmail access through the harness's own connector.
- The app's actions exposed to it as tools, most likely an MCP server. Because only `src/db` may touch the database, that means new authenticated API routes in this app for every tool.
- The bot reads, reasons, calls tools and sends replies in one open-ended loop.

What we would gain:

- Faster first prototype. Policy edits are prose, not code.
- Handles odd emails more gracefully.

What we would lose or still have to build:

- The tools, queues, dashboard columns, resend and void, and case model are the same work either way. They are most of this project. The harness is the thin part.
- Guardrails move into the prompt unless the tools enforce them, so the tools need the same checks as section 6 anyway.
- A reply check before send is harder: most harnesses send through their own connector.
- Harder to test: open-ended loops give less repeatable results, so the replay gate in section 10 is weaker.
- Another service to deploy and watch, and for Grok or any hosted model outside Telnyx, another vendor handling patient data and needing a BAA.

Recommendation: build on the AI SDK in the app. Keep the tools as plain functions with their checks inside, so that if we want a general-purpose harness later, wrapping them in an MCP server is a small step.
