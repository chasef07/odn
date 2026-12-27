# OnlineDoctorNote Command Center — how to use it

This guide is for the OnlineDoctorNote team and Acuity now that the email agent is live. The agent
answers every email to hello@, 24 hours a day, 7 days a week, and sends its replies on its own.

There are two places to work:

- **Customer support issues** is Jason's queue: refunds, date changes and questions only the
  doctor can answer. It sits beside **Pending Reviews** on the admin dashboard, with a count, at
  `/admin/changes`.
- **Inbox** (`/admin/inbox`) is Acuity's internal view of every case.

## What the agent sends on its own

A reply the agent is confident in goes out at once, in the patient's own Gmail thread. That
includes:

- **Where is my note**: it checks the order, resends an approved note, or says the note is waiting
  for the doctor.
- Answers from the knowledge base.
- The questions and templates of its workflows, for example asking for the correct dates.
- The holding reply for a refund, a date change or a question for the doctor ("we've passed your
  request to the doctor"). The request then waits in Customer support issues.
- **Emergencies**: the emergency reply goes out at once and the case is flagged.

When the agent is unsure, or nothing fits, it answers nothing and tells the patient once that the team has their message. The case goes to **Flagged** in the
Inbox. The reply the agent would have written is shown on the case as a note for the team only;
the patient never sees it.

The agent never refunds or changes a note itself, and never promises either.

## Customer support issues (Jason)

The list has one row per case, with everything open on that case in the row. A case with an open
emergency item is marked **Emergency** and comes first, then a case where the patient wrote again,
then the oldest. Once the emergency item is decided, the case goes back to its normal place. **Review** opens the
case, and **Review one at a time** opens the cases in turn. A case is one screen:

- **The conversation**, oldest first, opened at the patient's latest message. Emails about the order, such as
  "Maybe email sent: offered up to 3 days", are dated lines in the same thread. The database keeps
  only the time of the last note email, so an earlier one is not listed.
- **Every open request**, grouped by order. Next to each button is what it will do, including what
  else it settles on that order. A refund request warns when the patient wrote again after asking.
- **The chart**, which can be edited there. **Approve** on a date or note change saves the edits and
  sends the note. On any other request, **Save and Send** saves the edits, sends the note and leaves
  the request open for you to decide. If the order is not approved yet, this approves it. When no note can
  be sent (a denied, refunded or Manual order), edit the chart from **Open full patient chart**.
- **The order.** If none is linked, choose one of the patient's orders or search by name, email or
  order number. A linked order cannot be changed here.

An answer to a Maybe shows the patient's latest dates, the dates on the chart and the days allowed.

After a decision the screen stays on the case while something is still open, then goes to the next
case. If the chart, the order or the conversation changed after the screen opened, the button does
nothing, says so and shows the current version. **Open full patient chart** has a **Back to this
case** link.

| Button | Refund request                                                                                                      | Date change request                                                                                                              | Question for the doctor                                          |
| ------ | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| ✓      | **Refund $<amount> and email patient**: asks for the refund reason, then refunds through Stripe and voids the note. | **Change dates and send new note**: reissues the note with the new dates (the old note stops verifying) and emails the new note. | **Send answer to patient**: type the doctor's answer.            |
| ✗      | **Deny and email patient**: no refund; the note stays valid.                                                        | **Deny and email patient**: the note stays as it is.                                                                             | **Decline and email patient**: the doctor cannot help with this. |
| ?      | **Ask patient for more info**: a prewritten message you can edit.                                                   | Same.                                                                                                                            | Same.                                                            |

- **Refund reason.** The menu is the same one used when denying an order. It starts on what the
  patient said (a note that was not accepted, a duplicate charge, otherwise a customer refund) and
  you can change it. **Refund** is also offered on other requests when the order can be refunded, unless a refund request for that order is already on the screen.
- **Finish refund** replaces **Refund**, and **Deny** is hidden, when a refund was started but Stripe did not
  confirm it. It checks Stripe first, then records the refund or sends it again. It cannot refund twice.
- **Add a message (optional)** on a date or note change. Approve sends it in the patient's email
  thread, after the new note. If the new note's own email fails, the message is not sent and the
  warning repeats its text.
- **Writing without deciding.** When you write to the patient, choose **Wait for their answer** (the
  request leaves the queue until they reply) or **No answer needed** (the message is sent and the
  request stays in the queue). The second choice is off while the case has a "Needs a look" item, because a message without a decision would close it.
- **A message that mentions a refund** asks before it is sent when no refund is recorded. Sending it
  refunds nothing.

**When the agent got it wrong**, use the small **Flag this reply** link under an agent reply, or
the **Flag this case** button beside the title, here or on the case page. Pick **I'd word this
differently** and write what you would say, or **The agent should have handled this** with a note if
you want. Nothing is sent and the case does not change. The flag shows who wrote it and when, and
only that person can edit or remove it. The **Flagged** tab in Customer support issues lists them,
newest first. It is not the **Flagged** tab in the Inbox, which holds cases the agent could not handle.

**Email history**, at the bottom of the full patient chart, lists the support cases linked to that
order, then others from the same email address, with every message, decision and what the agent did.

After ✓ or ✗, exactly one reply goes to the patient in their original email thread, and the case
closes once nothing else is open on it. A refund sends no other email. An optional message on an approved change is a second email. A date change also emails the new note itself, as every
reissued note does.

After ?, the case waits on the patient. Their answer comes back to this queue, and the agent tells
them the doctor has it.

If a button fails, it says why and nothing is decided. The decision is saved once: pressing a
button again never refunds or reissues a second time. If the decision is saved but the email does
not go out, the button says so and stays on that request. The case still closes (or waits on the
patient after ?), and it shows in Flagged as **Email not sent: Jason's reply** with a **Retry
sending** button on the case page, and at the top of Customer support issues; Retry sends that same email and decides nothing again. If Retry says an earlier send did not finish, check Sent in Gmail; if the email is
there, click **Mark as sent (I checked Gmail)**. If the patient writes while Jason's email is
unsent, the agent sends nothing and the case stays in Flagged. If a date
change issued the new note but the note's own email failed, the case stays open with a new
issue, **Resend the new note: its email failed**, in Flagged. Resend the note from the order page,
then mark that issue handled; the case closes.

The **Activity** tab lists requests waiting on the patient's answer and the ones decided recently.

## When a closed case gets a new email

A closed case reopens only when the patient asks for something, for example "still waiting" or a
new request. A plain thank-you or "got it" is recorded on the case, gets no reply, and the case
stays closed. The agent's decision model judges which one it is.

## The pause button

The **Pause the agent** button is at the top right of the Inbox. Hover over it to see who last
paused or resumed the agent, and when.

- **Pause the agent** stops every automatic email and every automatic change at once, the
  emergency reply included. While it is paused the agent still reads new emails, and each one
  goes to Flagged with the agent's suggested reply as a note.
- **Resume the agent** turns it back on.

Use it any time something looks wrong. It is safe: pausing never loses an email. While paused,
check **Flagged** for emergencies and reply to them yourself. Jason's buttons in Customer support
issues still send, because a person pressed them.

## The Inbox tabs (Acuity)

| Tab                    | What is in it                                                                                                                                                        |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Flagged**            | Cases the agent could not handle that have no decision waiting on Jason: emergencies, hand-offs, replies it did not send, and cases someone took over. Urgent first. |
| **Open**               | Cases the agent is handling, including requests waiting on Jason.                                                                                                    |
| **Waiting on patient** | Cases where we asked the patient something.                                                                                                                          |
| **Closed**             | Finished cases. Search works here too.                                                                                                                               |
| **Knowledge gaps**     | Questions the agent could not answer from the knowledge base.                                                                                                        |

Each row says in plain words what is waiting, for example "Needs a look: Unsure what the patient
wants" or "Not answered. Agent suggests: asked a clarifying question". Click a row to open the
case.

The links at the top of the Inbox are **Customer support issues**, **Knowledge base** and the
pause button. The strip above the tabs shows how many of the cases closed in the window the
agent closed alone (no decision and no team reply), how many are open, how many are waiting on Jason, and how many emails came in by topic.

## A case page

A case page shows, from top to bottom:

1. **Waiting on a decision**, if a request is waiting on Jason, with the same buttons as Customer
   support issues.
2. **Not answered yet. The agent suggests…**, if the agent held a reply. Only the team sees it. It
   is copied into the reply box, so you can edit and send it, or write your own.
3. **Conversation**: every email in and out, oldest first.
4. On the right, the **Patient** panel: this email's phone numbers, its orders (status, order
   date and days off, plus the order the case is linked to), and its other open tickets (email and
   text). Below that, collapsed, **Possible match: same name and date of birth** lists up to 3
   orders under other emails with the same patient name and birth date. It is not confirmed, and
   it is skipped when the name is empty or a placeholder such as "Unknown Patient".

Under each email the agent handled is a collapsed **What the agent did** line, in plain words.

If a red note says the suggestion claims something happened (for example "we resent your note")
that the agent did not do, do that step on the order first, or change the reply.

Once anyone on the team has replied to a patient, the agent stops sending on that case.

## Knowledge gaps

When a patient asks something the knowledge base does not answer, the case is flagged as **Not in
the knowledge base**.

- Write the answer the agent should give and click **Save to knowledge base**. The agent uses it
  for every patient from then on. Then reply to this patient yourself.
- Or click **Resolve without an answer** if it should not go in the knowledge base.

## Closing a case

Click **Close case**. If the patient has other open tickets (email or text), you get a checklist
so you can close those too. **Take over (pause agent on this case)** stops the agent on just this
case and puts it in Flagged; **Hand back to agent** turns it back on. A closed case can be reopened
with **Reopen**.
