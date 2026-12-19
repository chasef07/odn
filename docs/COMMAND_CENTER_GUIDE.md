# OnlineDoctorNote Command Center — how to use it

This guide is for the OnlineDoctorNote team and Acuity now that the email agent is live. The agent
answers every email to hello@, 24 hours a day, 7 days a week, and sends its replies on its own.

There are two places to work:

- **Customer support issues** is Jason's queue: refunds, date changes and questions only the
  doctor can answer. Open it from the admin dashboard (**Customer support issues**, with a count),
  at `/admin/changes`.
- **Inbox** (`/admin/inbox`) is Acuity's internal view: what the agent flagged, closed cases and
  knowledge gaps.

## What the agent sends on its own

A reply the agent is confident in goes out at once, in the patient's own Gmail thread. That
includes:

- **Where is my note**: it checks the order, resends an approved note, or says the note is waiting
  for the doctor.
- Answers from the knowledge base.
- The questions and templates of its workflows, for example asking for the correct dates.
- Telling the patient a refund or date change was passed to the doctor.
- **Emergencies**: the emergency reply goes out at once and the case is flagged.

When the agent is unsure, it sends nothing. The case goes to **Flagged** in the Inbox, with the
reply it would have sent kept as a draft on the case.

Refunds and date changes always wait for Jason. The agent never refunds or changes a note itself,
and never promises either.

## Customer support issues (Jason)

One card per request. Each card shows the patient's message, the order (name, reference, status,
dates, amount paid), the change asked for, and links to the intake form and the case. Every button
does exactly what it says, then emails the patient, and the request leaves the queue.

**Refund request**

- **Refund $<amount> and email patient**: asks you to confirm, then refunds the payment through
  Stripe, voids the note, and emails the patient that the refund was issued. It cannot be undone.
  If no refundable payment is linked to the request, the card says so and the button is not shown.
- **Deny and email patient**: tells the patient the doctor cannot issue a refund for this request.
- **Ask patient for more info**: write your question; it is emailed to the patient. Their answer
  brings the request back to your queue.

**Date change request** (wrong dates or an extension)

- **Change dates and send new note**: reissues the note with the new dates (a new note number and
  QR code; the old note stops verifying), emails the new note, and tells the patient it is on its
  way.
- **Deny and email patient**: tells the patient the dates cannot be changed.
- **Ask patient for more info**: as above.

**Question for the doctor** (a diagnosis request, an answer to your maybe question, a form)

- Type your answer and click **Send answer to patient**.

If a button fails, the card shows why and nothing is sent. If the decision is saved but the email
does not go out, the card says so and the reply waits as a draft on the case.

The **Activity** tab lists requests waiting on the patient's answer and the ones decided recently.

## The pause button

The **Pause the agent** button is at the top right of the Inbox. Hover over it to see who last
paused or resumed the agent, and when.

- **Pause the agent** stops every automatic email and every automatic change at once, the
  emergency reply included. While it is paused the agent still reads new emails and writes a
  reply for each one, but keeps it as a draft and flags the case.
- **Resume the agent** turns it back on.

Use it any time something looks wrong. It is safe: pausing never loses an email. While paused,
check **Flagged** for emergencies and send their replies yourself. Jason's buttons in Customer
support issues still send, because a person pressed them.

## The Inbox tabs (Acuity)

| Tab                | What is in it                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Flagged**        | Cases the agent did not send or could not resolve: emergencies, hand-offs, replies it held as drafts, and cases someone took over. Urgent first. |
| **Closed**         | Finished cases. Search works here too.                                                                                                           |
| **Knowledge gaps** | Questions the agent could not answer from the knowledge base.                                                                                    |

Each row says in plain words what is waiting, for example "Needs a look: Unsure what the patient
wants" or "Draft ready: asked a clarifying question". Click a row to open the case.

The strip above the tabs shows how many cases the agent closed without help, how many are open,
how many are waiting on Jason, and how many emails came in by topic.

**Knowledge base** (link at the top of the Inbox) lists the saved answers, where you can edit or
turn them off.

## A case page

A case page shows, from top to bottom:

1. **Your decision**, if a request is waiting on Jason, with the same buttons as Customer support
   issues.
2. **Draft reply awaiting Send**, if the agent held a reply.
3. **Conversation**: every email in and out, oldest first.
4. On the right, the **Patient** panel: the patient's other email addresses and phone numbers,
   their other open tickets (email and text), and their orders with status and dates.

Under each email the agent handled is a collapsed **Agent details** line, showing how the agent
read the email. You never need it to do your job.

## Sending or editing a held draft

1. Read the draft. The heading says what kind of reply it is.
2. If a red **Before you send** note is shown, the reply says something happened (for example "we
   resent your note") that the agent did not do. Do that step on the order first, or change the
   reply.
3. Edit the text if you want to, then click **Send**. Or click **Discard** and write your own
   reply under **Reply as Jason**.

Once anyone on the team has replied to a patient, the agent stops sending on that case: it only
writes drafts there.

## Knowledge gaps

When a patient asks something the knowledge base does not answer, the case is flagged as **Not in
the knowledge base**.

- Write the answer the agent should give and click **Save to knowledge base**. The agent uses it
  for every patient from then on. Then reply to this patient yourself.
- Or click **Resolve without an answer** if it should not go in the knowledge base.

## Flag and Suggest wording

Under every agent reply there are two buttons: **Flag this reply** (pick what was wrong and add a
note) and **Suggest wording** (rewrite it the way you would have). Acuity reads them and updates
the templates.

## Closing a case

Click **Close case**. If the patient has other open tickets (email or text), you get a checklist
so you can close those too. **Take over (pause agent on this case)** stops the agent on just this
case and puts it in Flagged; **Hand back to agent** turns it back on. A closed case can be reopened
with **Reopen**.
