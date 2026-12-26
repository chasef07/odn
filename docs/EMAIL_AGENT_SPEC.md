# Email support agent: spec

Status: living spec, updated 2026-12-18. This file is the project's memory: update it whenever a decision is made or a test teaches us something. Owner: Kyle. Client: OnlineDoctorNote (ODN).

Source of the requirements: the client's "Final AI requests" Google Doc. Follow it exactly, including its wording: every reply the doc gives text for uses that text word for word (our greeting and sign-off around it). Where the doc and this spec disagree, the doc wins unless Kyle decides otherwise below. AI phone calls and employer verification are out of scope for v1.

## 1. Goal

An AI agent answers every email to `hello@onlinedoctornote.com`, around the clock: support runs 24/7. It answers routine questions itself and sends those replies at once, runs a small set of approved workflows in the app, and queues everything that needs a doctor for Jason in the admin dashboard (**Customer support issues**). When it is unsure it sends nothing and flags the case for Acuity. It never claims an action happened unless the action succeeded.

Success means:

- Jason and staff stop working the Gmail inbox for routine requests.
- Every request that needs Jason arrives with the information he needs, so he decides without emailing the patient.
- No unsafe reply: no patient data sent to an unverified sender, no refund promised before Jason approves it, no medical advice, no false "sent" or "done", no status the patient's order doesn't show.

### The inbox today: one week, Nov 28 – Dec 4, 2026

A read-only pass over `hello@` labelled every customer thread (spam, payment notices, voicemail alerts, system mail and our own outbound mail removed).

- **1,036 customer threads**, about 150 a day. Threads are not cases: patients often open 2 to 5 threads for one request, so distinct cases are roughly 15–20% fewer.
- **Staff replied in 398 (38%).** Replies often came 4 to 13 hours later.
- **Four emergencies** (seizures, a mental-health crisis) had no staff reply in their thread.

| Intent                                                                  | Threads | Share | Could v1 handle it                                  |
| ----------------------------------------------------------------------- | ------: | ----: | --------------------------------------------------- |
| Reply to our "more information" (maybe) email                           |     248 |   24% | Mostly queue: summary to Jason (202 queue, 36 auto) |
| Status check                                                            |     127 |   12% | Mostly auto (91)                                    |
| Dates wrong                                                             |     118 |   11% | Queue (106)                                         |
| Missing note                                                            |      99 |   10% | Mostly auto: verify, then resend (72)               |
| Refund request (plus 75 more as a second ask)                           |      75 |    7% | Jason only                                          |
| Form, not Amazon                                                        |      68 |    7% | Queue or human                                      |
| Extension                                                               |      51 |    5% | Queue                                               |
| Other or unclear                                                        |      45 |    4% | Human                                               |
| Amazon form                                                             |      29 |    3% | Queue or human                                      |
| Diagnosis change                                                        |      23 |    2% | Queue                                               |
| Accommodations                                                          |      21 |    2% | Mostly auto (template)                              |
| Issue or evaluation date                                                |      20 |    2% | Mostly auto (template)                              |
| Employer declined                                                       |      16 |    2% | Queue or human                                      |
| Under 18                                                                |      15 |    1% | Queue or human                                      |
| Employer verification                                                   |      11 |    1% | Human (out of scope)                                |
| General question, technical issue, date over 7 days, denied follow-up   |      37 |    4% | Mostly auto                                         |
| Name, DOB, purpose, duplicate charge or submission, copy, receipt, etc. |      33 |    3% | Mixed                                               |

Across all threads: 285 auto (28%), 573 need a queue item for Jason (55%), 178 need a human (17%). 168 labels (16%) were marked unsure by the labeller, so this is a first draft of the test set, not ground truth. The labelled rows hold no patient data and are kept outside the repo.

## 2. Decisions already made

| Decision       | Choice                                                                                                                                                                                                                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where it is    | This repo, same Next.js app, same database, same Cloud Run services.                                                                                                                                                                                                                                                    |
| Design         | Decision models classify, code decides and acts, an LLM only reads details out and writes free text (section 3). There is no open-ended agent loop.                                                                                                                                                                     |
| Classifier     | Telnyx decision models (`telnyx/decision-flash`, `telnyx/decision-pro`), covered by our Telnyx BAA and credits. Same question types as the JEV judges in abita_s2s.                                                                                                                                                     |
| LLM            | Vercel AI SDK v7 (`ai`), already used by the data agent in `src/lib/agent`, GLM-5.3 on Telnyx inference. Telnyx's BAA covers it (confirmed 2026-12-18).                                                                                                                                                                 |
| Launch mode    | Live, auto-send, no draft mode. A reply the agent is confident in sends at once. When it is unsure it tells the patient only that the team has their message, and the case goes to **Flagged** for Acuity. The global pause holds every automatic send; the case goes to Flagged.                                       |
| Support cases  | Email and SMS share one support case model.                                                                                                                                                                                                                                                                             |
| Approver       | Jason is the only approver. Refunds and date changes always wait for him in **Customer support issues**; the agent never offers or promises either. It collects what he needs and queues the request.                                                                                                                   |
| Hours          | Support runs 24/7. The agent replies at any hour; between midnight and 7am ET its reply opens with an after-hours notice.                                                                                                                                                                                               |
| Agent scope    | Approved FAQs plus approved workflows. Anything else is flagged for a human.                                                                                                                                                                                                                                            |
| SMS            | Stays the existing menu bot. We only add what the client spec asks: linking SMS and email cases, and closing one when the other resolves.                                                                                                                                                                               |
| Under 18       | A note for a minor is reissued in the parent or guardian format once the guardian authorizes.                                                                                                                                                                                                                           |
| Knowledge      | The LLM answers questions only from knowledge-base entries (code entries in `knowledge-base.ts` plus entries ODN admins add when they answer a knowledge gap). A decision-model judge checks the cited entries answer the question; if not, the email is handed off and logged as a knowledge gap. It never improvises. |
| Patient state  | Every email builds one patient snapshot (orders, MAYBE question and approved days, notes sent and to where, open requests, last replies). Routing reads it; the LLM may read it but never states a status that isn't in it.                                                                                             |
| Command center | ODN's admins work in the app, never in Gmail. Jason decides requests in **Customer support issues** (`/admin/changes`) with ✓ ✗ ?, like Pending reviews. Acuity's inbox (`/admin/inbox`) has tabs Flagged, Open, Waiting on patient, Closed and Knowledge gaps, plus the Pause button. Plain words, no internal codes.  |

## 3. How it works: classify, then run a workflow

The LLM never decides what to do. Decision models put each email in a bucket, code runs the workflow for that bucket, and an LLM is used only to read details out of the email and to write the replies that are not templates.

What we learned running real mail (2026-12-11 to 12-18) changed the routing:

- **The case decides follow-ups, not the classifier.** About 40% of inbound mail is a bare reply to our own emails ("3 days is fine", "refund", "she did it"). Before classifying, code checks the case and patient snapshot: an open request we're waiting on gets its status; a question we asked treats the email as the answer; a MAYBE order whose question was emailed treats any substantive reply as the answer and queues it for Jason (the question is repeated only for an empty reply). A reply to a message a team member wrote is routed like any other email: the models read the whole thread, the team member's message included (decided 2026-12-20, after a "Refund please" to Jason's own refund offer landed in Flagged instead of his queue). A team email in a patient's thread counts as a reply only when it is addressed to the patient; a forward to someone else is skipped. When a team member replies from Gmail or the admin inbox, the case's open hand-offs are marked handled by them and the case closes, unless a ✓ ✗ ? decision is still undecided; the patient's next email reopens it, and a bare thank-you keeps it closed.
- **Dates are one family.** The classifier can't reliably separate wrong dates, extension, over 7 days and issue date. A small separate LLM call extracts the dates the patient wants, and code compares them with the order: more than 7 days back, after the note's end, or a correction. A patient with an approved note who names other days is never told to create a new request (changed 2026-12-26, after all 3 patients who got that answer asked for a refund): the days go to Jason. Dates that equal the note's own dates are not a change. When the patient names both, they are told the note already covers those days (`already_covered`), and a repeat goes to Jason. A date of service, visit date or the day the doctor saw them counts as the evaluation date. A correction is not an extension (decided 2026-12-26): when the patient says the dates were wrong, the agent queues `DATES` and asks for no reason or symptoms. A request that only adds days at the end and calls nothing wrong is asked once why. The item shows the old dates, the new dates and how many days longer or shorter, so a longer absence is never hidden in a correction. Asking for more time because of symptoms stays an `EXTENSION`. An email tagged `issue_or_eval_date` whose subject or body names the issue or evaluation date gets `cannot_modify` at once, even when it gives a day, and never a date question or a queued date change (decided 2026-12-21). The same tag with new excused days and no issue-date wording runs the date change; with neither, it goes to Jason with the order attached and the patient is told it was passed to the team.
- **The order is worked out before anyone is asked "which one?".** When the sender has several orders, `src/lib/email-agent/workflows/match-order.ts` reads what we already have (decided 2026-12-21, after 18 of 28 such asks in the first production review were unneeded): a reference number the patient wrote wins outright (in the newest message first, else anywhere in the thread; lines quoted with ">", and our whole order list pasted back, do not count; a single line pasted from that list does); otherwise these rules run in order and the first that leaves exactly one order wins (changed 2026-12-26; before, any two rules that disagreed made the agent ask): the only order in a MAYBE or denied state when the request implies one (an answer to the doctor, a denial follow-up); the only order whose days off or purchase date the patient names ("December 19", "12/19", "paid for yesterday") or whose first name they write (capitalised, and not a name that is also an everyday word such as Will or May); the only order the status and purchase time point at, unless the patient names the day after another order's last day off; and last the only order that was not denied, unless a newer order was denied. That last rule is never used for a refund, a denial follow-up, an answer to the doctor or a duplicate. In a date request the days named may be the new ones, so when they point at another order than the status and purchase time do, we ask. We ask only when no rule leaves one order. Several reference numbers in one message go to Jason with the newest of them attached, and the patient is told it was passed to the team. The three corrections the agent applies to a note by itself (date of birth, purpose, name spelling) never use these guesses: they need a reference, a single order, or a name and date of birth match. A reply to one of our transactional emails cannot be tied to its order: those emails go out through Resend and no message id is stored per order.
- **An order picked from our list by its date counts.** When we list several orders and ask which one, "the one from December 19" or "the 13th" picks that order: the extractor sees our list and the day the email came, and its pick is kept only if our list holds that reference.
- **Low confidence gets one clarifying question** written by the LLM, not an immediate hand-off. The exception is a bare nudge ("??") on a case about the note's status: it gets the status answer. Still unclear after that → Jason.
- **Read-only lookups are safe at low confidence**; anything that changes a note or touches money waits for Jason.

```
Gmail (hello@) ◄── poll every minute ── /api/cron/poll-gmail ──► customer emails only
                                                                │
                                         attach to a case, merging duplicate threads
                                                                │
                                                                ▼
                            safety      model: emergency? ── yes ──► safety reply, urgent flag, alert
                                                                │ no
                            classify    model: which intent? (choice over the tags)
                                                                │
                            gate        clear winner, intent switched on?
                                          │ no                         │ yes
                                          ▼                            ▼
                                   Jason's queue             extract  LLM, typed fields only
                                   (acknowledge,                       │
                                    label later)             check    code: details match the database?
                                                                       │ no → Jason's queue
                                                                       ▼ yes
                                                             workflow code: verify, act, or queue
                                                                       │
                                                             reply    template, or LLM text for FAQ
                                                                       │ and clarifying questions
                                                             reply check, then send in the Gmail thread
```

Steps for one inbound email:

1. **Ingest.** Cloud Scheduler calls `/api/cron/poll-gmail` every minute, like the app's existing crons. The route reads Gmail `history.list` from the stored history id and fetches the new messages. Noise is skipped and not stored: our own outbound mail, bounces, voicemail alerts, payment notices, auto-replies and spam. Each customer email is stored once by Gmail message id, so a retried poll never answers twice. Only mail Gmail received after the agent was turned on is answered (`gmail_sync.agent_since`); the backlog before it is stored as skipped, never replied to. Polling is simpler than Gmail push notifications (no Pub/Sub, no webhook to secure) and fast enough at about 150 emails a day.
2. **Attach to a case, merging duplicate threads.** Patients open several threads for one request, sometimes from a second address. In order:
   - same Gmail thread → same case;
   - same sender address with an open case → that case;
   - otherwise, once step 7 has extracted a name and DOB that match one submission, and that submission has an open case → that case.
     The new thread is linked to the case, and its messages join the case history. The agent answers once per case, in the newest thread, so the patient never gets two replies to one request. A merge on name and DOB is shown on the case so staff can split it if it is wrong.
3. **Queue a job.** One job per case at a time, so several emails in a row are read together.
4. **Safety.** A choice question to the decision model: what is the most serious thing in the patient's messages? Three options are dangers (self-harm, an emergency now, violence) and three are not (history that is under control, an ordinary illness, nothing about health). It replaced a yes/no question on 2026-12-26 because that one missed stroke signs, indirect suicide messages and head injuries in testing. The three danger scores added up above a low threshold (a miss costs more than a false alarm) sends the approved safety reply, flags the case urgent, alerts the team, and stops.
5. **Classify.** A `choice` question to the decision model over the intent tags below. It returns a probability for every tag. The input is the case's new messages plus the last system email we sent (whether it was a reply to a maybe, approval or payment email is a strong signal: 40% of threads were replies to one of ours).
6. **Gate.** The workflow runs only when all three hold: the top tag's probability clears that tag's threshold, it leads the runner-up by a clear margin, and that intent's workflow is switched on. Otherwise the case goes to Jason's queue with the model's top guesses, and the patient gets an acknowledgement. Thresholds are set per intent from the test set (section 10).
7. **Extract.** An LLM call with structured output (AI SDK, a Zod schema per intent) reads the details the workflow needs: names, DOB, dates, purpose, submission reference. Nothing else. Fields it cannot fill stay empty. Telnyx enforces the schema but does not show it to the model, so `structuredOutputModel` in `src/lib/agent/model.ts` also puts the schema, with every field description, in the prompt, and turns the model's reasoning off: with it on, some calls ran to the output limit and returned nothing.
8. **Check.** Code validates the fields against the database: the submission exists, the identity matches, the status allows the workflow, dates parse through `src/lib/dates.ts`. A failure sends a clarifying question or goes to Jason.
9. **Workflow.** Code runs the intent's workflow: look up, verify, resend, reissue, or create a queue item (section 6).
10. **Reply.** An approved template with typed slots. An LLM writes free text only for FAQ answers (grounded in the approved FAQ) and clarifying questions.
11. **Reply check, then send** (section 7), through the Gmail API in the newest thread of the case, from `hello@`.

**Learning loop.** Every case that reaches Jason is labelled by what he does: the intent he treats it as, and the action he takes. Those labels join the test set, the thresholds are re-tuned, and an intent is switched on once the model handles it reliably. Questions the model keeps getting wrong are reworded, the same way the nightly judge improvement works for the voice agent.

Follow-ups run on a cron route: a case waiting on the patient for 24 hours gets one follow-up, and every submission still in MAYBE gets a reminder by email (and SMS when opted in) every 24 hours, as the client asks.

### Classification tags

The decision model answers two questions per case. Tags are split only where the workflow differs; facts code can see (whether the email replies to one of our system emails, the submission's status) are passed in as context, the same rule abita_s2s uses for its judges. A tag still exists where the patient's request needs its own workflow, so `maybe_reply` and `duplicate_submission` are tags even though code supplies context for them. Duplicate threads are merged by code (step 2) and are not a tag.

**Safety** (`noul`, asked first):

- `emergency`: self-harm, suicidal thoughts, a seizure, or another emergency. Last week: 3 primary, 8 threads mentioning one.

**Intent** (`choice`, one tag):

| Tag                     | Last week | Who finishes it | Notes                                                                                                                                                                                                 |
| ----------------------- | --------: | --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `note_status`           |       226 | Assistant       | Merges status check and missing note. Code reads the submission: issued means resend, pending means awaiting review.                                                                                  |
| `issue_or_eval_date`    |        20 | Assistant       | Template                                                                                                                                                                                              |
| `date_over_7_days`      |         9 | Assistant       | Template. Code checks the 7 days.                                                                                                                                                                     |
| `change_dob`            |         5 | Assistant       | Reissue; under 18 switches to the guardian flow                                                                                                                                                       |
| `change_purpose`        |         2 | Assistant       | Reissue                                                                                                                                                                                               |
| `name_correction`       |         5 | Assistant       | Reissue for a spelling fix; anything else goes to Jason                                                                                                                                               |
| `accommodations`        |        21 | Assistant       | Template                                                                                                                                                                                              |
| `duplicate_submission`  |         5 | Assistant       | Asks whether it was intentional                                                                                                                                                                       |
| `denied_followup`       |         8 | Assistant       | Restates the decision                                                                                                                                                                                 |
| `general_question`      |        10 | Assistant       | FAQ answer                                                                                                                                                                                            |
| `maybe_reply`           |       248 | Jason           | Summary into his review; when the days pass the limit he set, the reply names the limit                                                                                                               |
| `dates_wrong`           |       118 | Jason           | Queues the new dates beside the old ones                                                                                                                                                              |
| `extension`             |        51 | Jason           | Collects the reason, symptoms and dates                                                                                                                                                               |
| `diagnosis_change`      |        23 | Jason           | HIPAA note first                                                                                                                                                                                      |
| `refund`                |        79 | Jason           | Includes duplicate charges                                                                                                                                                                            |
| `employer_declined`     |        16 | Jason           | Asks for their feedback first                                                                                                                                                                         |
| `form`                  |        97 | Jason           | Amazon or other; the extraction step reads which form it is                                                                                                                                           |
| `under_18`              |        15 | Jason           | Guardian authorization                                                                                                                                                                                |
| `employer_verification` |        11 | Staff           | Out of scope for v1                                                                                                                                                                                   |
| `technical_issue`       |        10 | Staff           |                                                                                                                                                                                                       |
| `wrong_email`           |       new | Jason           | The patient corrects their email address. Always a REVIEW item with the address on the order and the new one; the agent never changes it, because a wrong one sends health details to a stranger.     |
| `not_patient`           |       new | Nobody          | Ads, bank alerts, newsletters. No reply, no held reply, no item, only at or above `NOT_PATIENT_THRESHOLD` (0.9) and only from a sender with no order and no earlier message; less sure goes to Jason. |
| `other`                 |       ~50 | Staff           | Includes thanks and receipts                                                                                                                                                                          |

"Last week" counts primary labels from section 1, with merged labels added together.

Twenty-three options is a lot for one `choice`. If the test on last week's labels shows confusion between tags, split it into two questions: first "new request, reply to our email, or neither", then the intent within that group.

### Hours and sending

Support runs 24/7. The agent sends a reply at once when it is confident: note status and resends, knowledge-base answers, workflow questions and templates, acknowledgements of a queued request, and the emergency reply. It answers nothing, and the case goes to **Flagged**, when it is unsure or nothing fits: a hand-off, a clarifying question after an unsure classification, an action it did not run, a case someone on the team has taken over, or a patient answering something a person on the team asked. A team reply that asks nothing no longer holds the agent (decided 2026-12-26): it answers the next question, resends a verified note and fixes a name's spelling as usual, while a new date of birth or purpose still waits for Jason on such a case. An ask is a question mark or a request in words, such as "please send" (`asksPatient` in `src/lib/email-agent/cases.ts`); when in doubt the reply is held. The reply it would have written is kept on the case as a note only the team sees, never called a draft. The global **Pause the agent** button holds every automatic send, the emergency reply included. `draftsReply` in `src/lib/email-agent/cases.ts` is the one rule.

A patient whose email goes to Jason with no reply is told once that the team has it, until a person writes or decides (decided 2026-12-26, after 37 cases went to Jason with the patient told nothing). It answers nothing and promises no time. `acknowledgeHandOff` in `src/lib/email-agent/gmail/acknowledge.ts` is the one rule; `docs/GMAIL_AGENT.md` lists who never gets it.

Between midnight and 7am ET (`isAfterHoursET` in `src/lib/dates.ts`) every reply the agent sends at once, except the emergency reply, opens with an after-hours notice under the greeting and then answers in full, exactly as by day. A reply that waits on Jason opens with Jason's own wording (the message will be addressed as soon as the team is available); any other says we're happy to help right away. Spanish replies get the notice in Spanish. Held drafts, Jason's decisions and team replies get no notice. `replyToSend` in `src/lib/email-agent/cases.ts` is the one rule.

Every Gmail reply carries a plain text part and an HTML part in Tahoma that keeps the same lines: one blank line between paragraphs, none inside one (`replyMime` in `src/lib/gmail.ts`). Replies to the patient speak as customer service: the `decision_` templates never say the doctor reviewed the message, and Jason's typed answer is sent as he wrote it.

The case owns the conversation, not the message (decided 2026-12-21, after case 385d33a0 sent the same status email 9 times in 47 minutes and 16 of 113 reviewed cases showed the same class: thank-yous answered, status replies repeated, questions asked again). Every reply passes one gate before it is sent, `communicate` in `src/lib/email-agent/communicate.ts`, so no workflow checks repeats on its own. The gate knows who the case is waiting on: the patient (we asked something they have not answered), Jason (a request is pending in his queue) or nobody. It sends a reply only if it tells the patient something they have not been told: a reply that reports an action the agent just ran (such as resending the note again), queues a new request, or is the emergency reply always goes out. Any other reply the thread already holds since the doctor last asked the patient something, matched by template (by text when the template carries filled-in text, such as a knowledge-base answer) or by text, is not sent and goes to Jason with the best-guess order. A status reply is the exception: a repeat inside the window is not sent and nothing is flagged, unless the message adds something new. Status replies (`request_pending`, `still_reviewing`, `awaiting_review`, `queued_while_reviewing`) are limited to one per case per `STATUS_REPLY_HOURS` (4), whichever of them it was: within the window, while Jason has the request in his queue, a message that adds nothing (a thank-you, as the thank-you check reads it, or only asking where the request stands, as `ADDS_NOTHING_QUESTION` reads it at or above `ADDS_NOTHING_THRESHOLD`) sends nothing and flags nothing, and his queue row shows how many times the patient wrote since it was queued. Before a request is queued, a first status question on an order under review gets `awaiting_review` and later ones that add nothing get `still_reviewing`; one that adds something goes to Jason (changed 2026-12-26: they used to become hand-offs). `request_pending` says nothing more is needed from the patient and moves the case to waiting on the doctor. A message that adds something while the request waits (a complaint, a new question, new information) is never quiet, inside the window or not: the patient gets `queued_while_reviewing`, sent without waiting for Jason, unless one went out in the last 4 hours, and the case gets one "New message from the patient" REVIEW item, pinned to the top of Jason's queue, however many such messages follow before he decides it. While the doctor waits on the patient's answer, a message that crossed the question goes to Jason instead of a status reply. A workflow question is asked once: when the patient's next message still lacks the answer, the request goes to Jason as a REVIEW with the order attached and the patient gets the usual "passed to the team" acknowledgement. A question the thread already answers is skipped: a refund reason is not asked when the extraction finds one (its answer is trusted, nothing re-checks it), when the patient only wants the money back, when it was asked before (queued as "another reason"), when the order is denied or waiting on the doctor's question, or when a team member has written in the thread; dates that match the note go to Jason instead of a second date question.

A message that is only a thank-you or an acknowledgement asks for nothing, on any case, including one where a team member wrote last (decided 2026-12-21, after thank-yous to Jason's replies kept landing in Flagged). When the decision model reads it that way (`ACKNOWLEDGEMENT_QUESTION`, at or above `ACKNOWLEDGES_THRESHOLD` in `src/lib/email-agent/pipeline.ts`), the message is recorded, nothing is sent and nothing is flagged: an open case closes, a closed case stays closed, and a case waiting on the doctor, the patient or a team member is left as it is. The check is skipped when the message has an attachment, when a team member's last message asked a question, and when we are waiting for the patient's answer to a question, so a bare "yes, thanks" is still read as the answer. A real request inside the message, such as "thanks, but still waiting", is handled as usual and reopens a closed case. A case with an undecided request is never closed this way, so it stays in the Inbox until Jason decides. When a team member asked for something without a question mark, any answer that says more than thank you ("yes", "go ahead") still reaches Jason, and a plain thank-you does not.

**What the agent is told about the patient** (`src/lib/email-agent/patient-context.ts`, decided 2026-12-26). Our order emails of the last 30 days that went out before the patient wrote (the Maybe question in full, and a one-line record of an approval or a denial) are put in the thread by time, and the newest one is `lastSystemEmail`. So are one-line records of the patient's three newest other cases in those 30 days: topic, decisions and our last reply, never the patient's own words. An updated note reads as "we emailed the current note", because the order keeps only the time of its latest approval email.

**What the agent is told about the patient** (`src/lib/email-agent/patient-context.ts`, decided 2026-12-26). Our order emails of the last 30 days that went out before the patient wrote (the Maybe question in full, and a one-line record of an approval or a denial) are put in the thread by time, and the newest one is `lastSystemEmail`. So are one-line records of the patient's three newest other cases in those 30 days: topic, decisions and our last reply, never the patient's own words. An updated note reads as "we emailed the current note", because the order keeps only the time of its latest approval email.

A patient message received before our latest email in the thread is never read as the answer to it, and does not send Jason's question back to his queue (decided 2026-12-21, after a thank-you crossed Jason's question in the same second). The doctor's MAYBE question counts as answered once we have acknowledged an answer (`queued_maybe_reply`), even when that answer went into a pending hand-off. Our own emails are cut from the patient's text at the quote header before any model reads it: English and Spanish Gmail ("On ... wrote:", "El ... escribió:", wrapped over several lines, blank ones included, and naming a date or time), iPhone, and Outlook ("From:"/"De:" with "Sent:"/"Enviado:", "-----Original Message-----", "-----Mensaje original-----"), in `withoutQuotedReply` in `src/lib/gmail.ts`. A header in the middle of a line (Yahoo) is cut too, words typed below a quote are kept, and a reply that holds only our quoted email is empty. Every email the agent or the team sends ends with the standard sign-off (`withSignOff` in `src/lib/email-agent/templates.ts`).

## 4. Request catalog

"Auto" means the agent finishes it alone. "Queue" means the agent collects what is needed, tells the patient it is under review, and creates a queue item. "Flag" means a human handles it.

| Request                                                   | Handling         | Agent does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| General questions: services, process, hours               | Auto             | The LLM answers only from knowledge-base entries that answer the question. Not covered → hand-off and a knowledge gap that an ODN admin answers once; the agent reuses that answer.                                                                                                                                                                                                                                                                                                                                                                                                            |
| Missing note, note issued                                 | Auto             | Verifies the patient, resends the original note with the same MRN and QR code. Nothing is resent when the patient gives a new email address: that goes to Jason, and a request that is queued anyway shows the new address. A refund asked because the note never arrived resends the note once and queues the refund at the same time (changed 2026-12-26); asked again, only the refund is queued. Before any resend, a model check (`NOTE_WISH_QUESTION`) reads whether the patient wants the note sent; one who has it or wants another document goes to Jason instead (added 2026-12-26). |
| Missing note, awaiting review                             | Auto             | Says it is awaiting physician review. Same for "how long?" and nudges.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Note in MAYBE, patient has not answered                   | Auto             | Repeats the original maybe question.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Note in MAYBE, patient answers                            | Queue            | Summarizes the answer onto the submission, which returns to Jason's maybe review (client: "pops up in Changes for Review as a summary").                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Change issue or evaluation date                           | Auto             | Sends the approved "cannot modify" template.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Excuse a date more than 7 days before request             | Auto             | Compares with the request date and sends the "cannot excuse" template.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| DOB wrong                                                 | Auto             | Collects the correct DOB, reissues the note. A DOB under 18 switches to the guardian flow: asks for the guardian's full name and DOB, then reissues in the guardian format.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Purpose to work, school or travel                         | Auto             | Reissues the note with the new purpose.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Name misspelled                                           | Auto             | Reissues with the corrected spelling. A change that is not a spelling fix (a different person) → flag. See open question Q1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Accommodations or restrictions after issue                | Auto             | Sends the "not able to include" template and asks whether they still want the note. If they want a refund → refund request below.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Copy of a previous note                                   | Auto             | Same as missing note, issued.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Already told we cannot help (denied)                      | Auto             | Restates the decision politely. A refund ask → refund request below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Extension                                                 | Queue            | Asks the reason, confirms symptoms continue, which day changes (first, last, both), and the exact dates. Then queues a date change.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Dates completely wrong                                    | Queue            | Queues at once when the patient gives the new dates, showing old and new. Otherwise asks for the correct first and last day once.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Diagnosis added or changed                                | Queue            | Sends the HIPAA recommendation. Only if the patient still wants it, records their authorization and queues.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Refund request (any reason)                               | Queue            | Asks the reason only when the patient gave none. When the note was not accepted, first offers once to help get it approved, unless they only want the money back; asked again, queues it for Jason. "I am not asking for a refund" is never a refund request. Never says one will be issued without his decision.                                                                                                                                                                                                                                                                              |
| Employer or school declined the note                      | Auto, then queue | Sends the "did they give feedback" template to try to fix the note first. A change → change request. Still wants money back → refund request. The offer is made once.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Stripe receipt                                            | Flag             | Template not decided yet (Q4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Amazon form or other doctor form                          | Queue            | Asks for the form as a PDF attachment, then creates a form request. Other form types get the "cannot assist" reply once the client confirms which (Q3).                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Duplicate submission (same first, last, DOB)              | Auto             | Asks whether it was intentional (template pending, Q4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Emergency (self-harm, seizure, other)                     | Auto, then flag  | Safety reply sends immediately (doc's ER and 988 wording: closest Emergency Room or 911 if in danger; "Dial 988 from your phone or visit https://988lifeline.org"), urgent flag for a human.                                                                                                                                                                                                                                                                                                                                                                                                   |
| Employer verification voice                               | Flag             | Out of scope for v1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Email address on the order is wrong                       | Queue            | REVIEW item with both addresses. The agent never changes the address, and never tells the sender which address is on the order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Ads, bank alerts, newsletters                             | None             | No reply and no item, from unknown senders only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Anything else, technical problems, suspected altered note | Flag             | Acknowledges receipt and flags.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Jason decides each queued item on **Customer support issues** (`/admin/changes`), which works like the pending review queue: a list with one row per case, and a one-case-at-a-time screen (`/admin/changes/review`) with the whole thread, every open request and the editable chart. Every decision carries the order, its last change and the newest patient message that were on screen; if any of them changed, nothing is done and the current version is shown. On arrival the agent has already sent the holding reply. Each request offers ✓, ✗ and ?, with what each does written beside it. ✓ and ✗ send exactly one email in the patient's original Gmail thread, through the normal send path, and then close the case unless another request on it is still open:

- Refund: ✓ **Refund $<amount> and email patient** asks for a denial reason, prefilled from what the patient said, then refunds through the existing Stripe refund path (`denyAndRefund`, which voids the note) without the separate refund-processed email or text, and sends "we have issued a refund of $<amount>". ✗ **Deny and email patient** sends the refund-declined template.
- Date change or extension: ✓ **Change dates and send new note** reissues the note with the new dates (new MRN and QR code, old one revoked, the new note emailed as every reissue is), then sends "We're sending your updated note now." ✗ **Deny and email patient** sends the dates-declined template.
- An approved date or note change can carry an optional message, sent in the thread after the note email. If the note email fails, the message is held and shown in the warning.
- Question for the doctor (diagnosis, an answer to his maybe question, a form): ✓ Jason types an answer and it is sent. ✗ **Decline and email patient** sends the question-declined template.
- ? **Ask patient for more info** opens a prewritten message Jason can edit, emails it, and the case waits on the patient. **No answer needed** sends the message as a team reply and leaves the request in the queue (decided 2026-12-26: messages with no question were parking open decisions).
- **Refund** is offered on any request whose order is Maybe or approved and refundable. The refund reason is not part of the Stripe call, because a retry under the same idempotency key with a different body is refused.

**Every request gets its own item** (decided 2026-12-26). A case can hold several undecided requests, and each is decided alone. The same request again adds nothing. New values for a request that still waits (dates, extension, diagnosis, refund) replace it under a new id and keep its place in the queue, so a page opened before the correction cannot approve values nobody saw. A form, a second answer to the doctor, or the same request for another order is a separate item, and an emergency, an email the agent could not read and a reply that did not go out always get their own. When a patient answers a question Jason asked on a request, the start of the answer is added to the item, so he never decides on the old one alone. A case is never closed by a reply while a request on it is undecided. This holds for a case the team took over and for a message that arrives while a decision email is unsent.

**What an order decision settles** (`settle-submission-cases.ts`). Approving an order settles the answer to a Maybe, and a date or diagnosis request only when the note now says what was asked. Denying it ends those four kinds. Neither settles a form, a "Needs a look" item or, on approval, a refund: the reason on such an item does not show whether a real request is inside. A linked case with nothing undecided closes, except one the team took over, one with a held reply, and one where we asked for the form and have not received it.

Hand-offs (REVIEW requests) are in Jason's queue too, labelled "Needs a look" with their reason, so anything the agent could not finish reaches him (decided 2026-12-20). A hand-off offers **Answer the patient** (his text goes out in the thread, then the case closes) and **Mark as handled** (sends nothing). When the agent holds a reply it would have sent (a case the team took over, or a clarifying question), it adds a hand-off "Agent held its reply for you" so that case reaches him too; not while the agent is paused. An email the agent could not read, a sender it could not verify and a reply Gmail did not send each add a hand-off in the same write that moves the case. An email it could not read leaves the case waiting on Jason, not taken over, so the agent still answers the next one (10 cases were silenced this way); the other two take the case over. Once Jason's answer leaves nothing undecided, a case that was taken over closes too, so the agent answers the next email. The Inbox still shows the same cases under Flagged for Acuity. Every hand-off carries the best-guess order (decided 2026-12-21; 1 of 68 did before): the order the workflow verified, else the order the matching rules pick, else the sender's newest order. A newest-order fallback, and an only order bought more than 30 days ago, is marked `orderGuess` in the request and shown as "best-guess order" in the queue. Each row of the queue shows the patient's name from the order, the address that wrote, and the start of their last message.

When the patient answers a question, the request comes back to his queue. When a change is declined and the patient then asks for a refund, that refund still goes to Jason's queue. This differs from the client doc, which says to refund without approval; the decision in section 2 wins.

## 5. Notes: resend, reissue, void

Today every reissue creates a new `note_verifications` row (new MRN and QR code) and revokes the old ones. PDFs are not stored; they are re-rendered.

| Action  | Used for                                              | MRN and QR      | Old note    |
| ------- | ----------------------------------------------------- | --------------- | ----------- |
| Resend  | Missing note, copy of a note                          | Same active one | Still valid |
| Reissue | DOB, purpose, name, approved date or diagnosis change | New             | Revoked     |
| Void    | Approved refund                                       | None            | Revoked     |

Work needed:

- **Resend** is new: render the PDF from the submission and its active verification without creating one. `scripts/resend-approval-by-email.ts` is close to this.
- **Reissue** reuses the SMS automation path (`regenerateApprovedSubmission` in `src/lib/sms-support-automation.ts`), generalized so the agent and Jason's approvals both call it. It has no under-18 check: that guard lives in the SMS DOB flow (`src/lib/sms-support.ts`) and must move into the shared path, so a DOB change never reissues a minor's note in the adult format.
- **Void with refund** is new. Today a refund only happens while denying a note. An approved note needs a new transition in `src/db/submission-lifecycle.ts` (the only writer of `status` and refund columns) that revokes the verification and records the refund, run from Jason's approval.
- Every patient-facing confirmation is sent only after the action returns success. A failure leaves the case open and flagged with the error.

## 6. Workflow actions

The LLM calls no tools. Each intent in section 4 maps to one workflow in `src/lib/email-agent/workflows/`, and workflows call these plain TypeScript functions. Each function checks its own preconditions in code.

Identity and lookup:

- `verifyPatient(firstName, lastName, dob)` matches against submissions linked to the case. Returns `verified`, `not_verified` or `ambiguous`, never patient data. Like the voice agent's verify tool. The sender address on file is enough for status questions; resending to an address not on file needs the full check.
- `getSubmissionStatus()` returns status, dates, purpose and what was sent when, for a verified submission only.
- `findCaseHistory()` returns the case's messages across email, SMS and merged threads.

Actions (run immediately):

- `resendNote()` and `reissueNote(kind, value)` with `kind` in DOB, PURPOSE, NAME_SPELLING. Both refuse unless the submission is APPROVED.

Queue (create an item, change nothing):

- `proposeChange(kind, details, summary)` for DATES, EXTENSION, DIAGNOSIS.
- `requestRefund(reason, details)`.
- `submitMaybeReply(summary)`.
- `createFormRequest(attachmentId, details)`.
- `sendToJason(reason, modelGuesses)`: the default for anything the gate or a check refuses.

Replies:

- `replyWithTemplate(templateId, slots)`: slots typed per template.
- `replyFaq(text, faqIds)`: LLM text, allowed only when it cites approved FAQ entries.
- `askPatient(question)`: LLM-written clarifying question; the case waits on the patient.

## 7. Guardrails

1. **Safety check first** (section 3, step 4), before classification, tuned to over-flag.
2. **Workflow actions enforce policy in code**: identity, submission status, under-18, the 7-day rule, and "no refund without Jason".
3. **The gate** (section 3, step 6): no workflow runs on a low-probability or split verdict, or for an intent that is switched off. Unsure always means Jason.
4. **Typed replies.** Most replies are approved templates with typed slots. Free text is limited to FAQ answers and clarifying questions.
5. **Reply check before send.** Rules: no "sent", "updated", "refunded" or "processed" wording unless a matching action succeeded in this run; no refund offer; no patient data to an unverified sender; no diagnosis or medical advice; length limit. Then a second, cheaper model call grades the reply against the policy. Either failure → flag, send nothing.
6. **Kill switches.** Each workflow in section 4 can be turned off without a deploy (a settings row). Off → those emails are flagged.
7. **Human takeover.** A pause button per case. While paused the agent does not reply; staff reply from the case page.
8. **Rate limits.** At most N agent replies per case per day; a loop between our address and an auto-responder stops and flags.
9. **Audit.** Every model verdict, extraction, action, reply check and sent message is stored on the case.

## 8. Data model

Proposed tables, each with a lifecycle module in `src/db` written in the same pattern as `src/db/sms-support-lifecycle.ts` (named steps, guarded `UPDATE`, typed refusals, database tests):

- `support_cases`: one per patient issue, any channel. Replaces `sms_support_tickets`: status (OPEN, WAITING_PATIENT, WAITING_DOCTOR, NEEDS_HUMAN, PAUSED, CLOSED), urgent flag, linked submission (the newest order the agent verified for the sender), verified state, summary, flag reason. The SMS bot's menu state moves to a column on the case.
- `support_messages`: every inbound and outbound message on a case, with channel (EMAIL, SMS), Gmail message and thread ids or the `sms_messages` row.
- `support_jobs`: the agent's job queue, generalized from `sms_support_jobs`.
- `change_requests`: the Customer support issues queue. Kind (DATES, EXTENSION, DIAGNOSIS, REFUND, MAYBE_REPLY), the proposed values, AI summary, status (PENDING, NEEDS_INFO, APPROVED, DECLINED, APPLIED, FAILED), decided by and when.
- `form_requests`: the Forms queue. Stored PDF, status (REQUESTED, RECEIVED, COMPLETED, SENT), requested, completed and sent times.
- `gmail_sync`: the mailbox's last history id, so each poll reads only what is new.
- `support_email_messages`: each stored customer email, keyed by Gmail message id (added with the Gmail poller). It folds into `support_messages` when cases land.

Merging `sms_support_tickets` into `support_cases` means updating the SMS code, its tests and the `local/sms-lifecycle-owner` lint rule, which names the old tables. That is a migration project of its own (phase 1).

Form PDFs are the first files we store. They need a private GCS bucket. Open question for the CTO: the bucket and its retention.

## 9. Dashboard work

Agent-related:

- **Customer support issues** (Jason): works like the pending review queue, with a button and count on the dashboard. A list with one row per case, then one case at a time: the whole thread with the order's emails as dated lines, all open requests grouped by order, and the chart, editable in place. An unlinked request can be linked to an order there. The buttons are listed in section 4; each runs the action, then emails the patient once.
- **Flags on the agent**: an admin can flag an agent reply or a whole case with "I'd word this differently" (their wording is required) or "The agent should have handled this" (note optional). Stored in `agent_reply_flags` with reason `WORDING` or `SHOULD_HANDLE`, listed under **Flagged** in Customer support issues, and read by the nightly review. A flag sends, decides and closes nothing.
- **Forms**: the PDF, the email thread, prefilled patient basics. Jason completes the form, uploads it, and marks it sent to the patient and employer; it is emailed through Resend.
- **Inbox** (Acuity's internal view): **Flagged** (everything the agent did not send or could not resolve, urgent first), **Open**, **Waiting on patient**, **Closed**, **Knowledge gaps**, and links to Customer support issues, the knowledge base and the **Pause the agent** button.
- **Case page**: the conversation across email and SMS, the agent's actions, the pause button, and a reply box.

Independent of the agent, can ship first:

- New maybe reasons: Seizures and Fever, with the client's questions (`src/lib/maybe-reasons.ts`).
- New approval options: approve with suicidal-thoughts resources (stays flagged for follow-up), approve with 60-day warning, approve with ER warning.

## 10. Models and evaluation

- **Safety and classification**: Telnyx decision models (`noul` for safety, `choice` for intent). `telnyx/decision-flash` by default for cost and speed; `telnyx/decision-pro` where the eval shows it is needed, such as long threads. A decision model returns a probability for each label, which is the confidence signal the gate needs; an LLM's own confidence is not reliable. A second model as a juror is added only if the eval shows it helps.
- **Extraction and free text**: an LLM on Telnyx through the AI SDK. GLM-5.3 (already used by the data agent) or Kimi K3, picked on the extraction test.
- **Test set**: the week of Nov 28 – Dec 4: 1,036 labelled threads (section 1). Before go-live, a person confirms the labels for the intents being switched on, starting with the 168 marked unsure.
- **Measure**: run the decision model on every labelled thread; per intent, precision and recall at each threshold, and how many threads would go to Jason. Pick each threshold for near-perfect precision; recall can grow later.
- **Extraction test**: for each switched-on intent, the extracted fields against the true values.
- **Gate**: an intent's workflow turns on only when its precision meets the agreed bar (Q7) with zero unsafe replies. The test runs in CI on question, template or workflow changes, and every new label from Jason's queue joins it.

## 11. Phases

| Phase | Ships                                                                                                                                                                      |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Maybe reasons and approval options (section 9). Gmail ingestion and storage, no replies. Replay harness and test set.                                                      |
| 1     | `support_cases` model, SMS migrated onto it. Agent live for FAQ, status, resend, date-policy templates, MAYBE replies and reminders, emergencies, Flagged queue, takeover. |
| 2     | Auto reissues (DOB, purpose, name, guardian). Customer support issues with dates, extensions, diagnosis and refunds, plus void with refund. 24-hour follow-ups.            |
| 3     | Forms queue and form storage. SMS and email case linking and auto-close.                                                                                                   |

## 11a. Status and V1 test run (2026-12-18)

Built (PRs in `chasef07/odn`): #111 spec, #115 classifier, #116 Gmail poller (read-only), #117 tag evals, #120 workflow evals, #121 note status, #124 and #134 playground, #130 templates and FAQ, #131 support cases and Changes for Review, #132 reissue, #133 collect-then-queue, all merged to main. Open and stacked: #137 (case-state routing, date family, GLM knowledge-base answers, gap judge, patient snapshot, client wording), #141 (command center: inbox, metrics, case page, drafts, decisions, Flag this reply, admin-answered knowledge gaps), then the V1 polish PR (drafts-first defaults, global pause, suggest wording, re-draft on new messages, plain-word UI, patient panel across email and SMS, Needs info, playground removed, admin guide).

Evidence so far: 64 scripted scenarios pass live at about 60–63 of 64; every miss ends safely (a question or hand-off), the residue being model coin flips. A replay of 60 real hello@ emails with orders rebuilt from their threads gave order-aware replies for nearly all; the remaining failures fed the routing rules in section 3. Real patient data from these runs stays in the gitignored `tmp/` folder only.

Launch status (2026-12-20): #137, #141, #144 and #145 (Gmail import and send, then go-live: auto-send, Jason's Customer support issues queue, decisions recorded once with Retry for failed emails, `agent_since` so mail received before the agent is enabled is never answered) are reviewed and merged into one change for main.

1. **Gmail access**: keyless. Cloud Run's runtime service account signs a JWT for `odn-gmail` through IAM Credentials `signJwt` (no key file; key creation is blocked by org policy). Jason added Client ID `102550718381982588063` with `gmail.readonly` and `gmail.send` under Domain Wide Delegation. `roles/iam.serviceAccountTokenCreator` on `odn-gmail` is granted to `odn-staging`, `odn-production` and Kyle. Still needed: enable `gmail.googleapis.com` in `acuity-health-prod`.
2. **Deploy**: keep `GMAIL_AGENT_ENABLED` off while migrations 0024–0028 run in production, then turn it on after the new revision serves. The production release is Kyle's.
3. **Follow-ups (non-blocking)**: a queued refund request on an order that was later refunded cannot be decided; two admins approving one date change at once reissue twice; close and new-email race window; "mark as sent" cannot be undone; a refund with an unknown outcome has no reminder.

## 12. Open questions for the client

- Q1. Name changes: the client lists them as automatic. Only a spelling fix is automatic here; a different name is flagged. OK?
- Q2. Identity: first name, last name and DOB are printed on the note. Enough to resend to a new address?
- Q3. Forms: which form types besides Amazon? Which get the "cannot assist" reply? Should we prefill them? Who sends the completed form to the employer, and how?
- Q4. Missing templates: duplicate submission, Stripe receipt, flag acknowledgement. Templates we wrote where the doc has none are assumed correct for V1 (Kyle, 2026-12-18); the emergency reply uses the doc's ER and 988 wording.
- Q5. Emergencies: the patient gets the safety reply automatically. Who on the team is alerted, how, and after hours?
- Q6. Business hours: resolved, support runs 24/7, with an after-hours notice from midnight to 7am ET.
- Q7. The accuracy bar before a workflow goes live.
- Q8. MAYBE reminders every 24 hours: is there a limit, or do they stop after some days?

## 13. Needed from Kyle

- [x] Past email threads for the test set: one week labelled (section 1). Labels for the first intents still need a person to confirm them.
- [ ] Google Workspace: a service account with domain-wide delegation to read and send as `hello@onlinedoctornote.com` (steps in section 11a; done on the call with Jason).
- [ ] A demo Gmail inbox for staging, so no patient email reaches the staging database.
- [x] A Telnyx inference key on this machine for local evals.
- [x] Confirmation that the Telnyx BAA covers the inference API, not only voice and SMS.
- [x] Business hours: 24/7, after-hours notice midnight to 7am ET.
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
- Guardrails move into the prompt unless the tools enforce them, so they need the same checks as the actions in section 6 anyway.
- A reply check before send is harder: most harnesses send through their own connector.
- Harder to test: open-ended loops give less repeatable results, so the replay gate in section 10 is weaker.
- Another service to deploy and watch, and for Grok or any hosted model outside Telnyx, another vendor handling patient data and needing a BAA.

Recommendation: build the classify-then-workflow design in the app. Keep the workflow actions as plain functions with their checks inside, so that if we want a general-purpose harness later, wrapping them in an MCP server is a small step.
