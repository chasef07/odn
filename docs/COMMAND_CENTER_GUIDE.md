# OnlineDoctorNote Command Center — how to use it (V1)

This guide is for the OnlineDoctorNote team using the Command Center during the test run. The
Command Center is where emails to hello@ show up, with the reply the agent wrote for each one.
For the first week the agent sends almost nothing on its own: it writes a draft, and you read it,
change it if needed, and click **Send**.

Open it from the admin dashboard: **Admin → Inbox** (`/admin/inbox`).

## The pause switch

The **Pause the agent** button is at the top right of the Inbox. Hover over it to see who last paused or resumed the agent, and when.

- **Pause the agent** stops every automatic email and every automatic change at once. While it is
  paused, the agent still reads new emails and writes a draft for each one, but nothing goes out
  until someone clicks **Send**.
- **Resume the agent** turns it back on.
- The line next to the switch says who paused or resumed it, and when.

Use it any time something looks wrong. It is safe: pausing never loses an email.

## The tabs

| Tab                    | What is in it                                                                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------- |
| **Decisions**          | Requests only a person can approve: a date change, an extension, a diagnosis, a refund, a form. |
| **Drafts to send**     | Replies the agent wrote and is waiting for you to send.                                         |
| **Flagged**            | Emails the agent handed to the team, for example an emergency or something it could not answer. |
| **Waiting on patient** | We asked the patient something and are waiting for their answer.                                |
| **Open**               | Everything else still open.                                                                     |
| **Closed**             | Finished cases. Search works here too.                                                          |
| **Knowledge gaps**     | Questions the agent could not answer from the knowledge base.                                   |
| **Agent feedback**     | Every flag, wording suggestion and edit the team made to an agent reply.                        |

Each row says in plain words what is waiting, for example "Waiting on your decision: date change"
or "Draft ready: note resent". Click a row to open the case.

The strip above the tabs shows how many cases the agent closed without help, how many are open,
how long the oldest one has waited, and how many emails came in by topic.

## A case page

A case page shows, from top to bottom:

1. **Your decision**, if a request is waiting on you.
2. **Draft reply awaiting Send**, if the agent wrote a reply.
3. **Conversation**: every email in and out, oldest first.
4. On the right, the **Patient** panel: the patient's other email addresses and phone numbers,
   their other open tickets (email and text), and their orders with status and dates. Each one
   links to its page.

Under each email the agent handled is a collapsed **Agent details** line. Open it only if you are
curious how the agent read the email (its topic guess, scores and steps). You never need it to do
your job.

## Sending or editing a draft

1. Read the draft in **Draft reply awaiting Send**. The heading says what kind of reply it is.
2. If a red **Before you send** note is shown, read it. It means the reply says something
   happened (for example "we resent your note") that the agent did not do. Do that step yourself
   on the order first, or change the reply.
3. Edit the text in the box if you want to. Your edit is saved next to the agent's original so we
   can learn from it.
4. Click **Send**. Or click **Discard** to drop the draft and write your own reply under **Reply as
   Jason** at the bottom of the page.

If the patient writes again before you send, the agent rewrites the draft with the new
information. The old draft is kept under **Earlier drafts** at the bottom of the conversation.

Once anyone on the team has replied to a patient, the agent stops acting on that case: it only
writes drafts there.

## Decisions: Approve, Decline, Needs info

A decision card shows what the patient asked for, the note as it is now and as requested, and a
link to the intake form.

- **Approve** records your approval and, for date changes, extensions, diagnoses and refunds,
  drafts a reply telling the patient. It does not change the note or issue a refund. Make the
  change on the order (or issue the refund) the usual way, then send the drafted reply.
- **Decline** records the decline and, for date changes, extensions and diagnoses, drafts a reply
  telling the patient. Read it, then send it.
- Where no reply is drafted (for example declining a refund, or a form), the card says so: write
  the reply yourself under **Reply as Jason**.
- **Needs info** opens a box. Write the question you need answered and click **Draft the
  question**. The agent drafts an email to the patient with your question; once you send it, the
  case moves to **Waiting on patient**. When the patient answers, the agent thanks them and the
  request comes back to **Decisions** with their answer in the conversation.

A card that says **Needs a look** is something the agent handed off. Read the conversation, reply
to the patient, then click **Mark as handled**.

## Knowledge gaps

When a patient asks something the knowledge base does not answer, the case shows **Not in the
knowledge base**.

- Write the answer the agent should give and click **Save to knowledge base**. The agent uses it
  for every patient from then on. Then reply to this patient yourself.
- Or click **Resolve without an answer** if it should not go in the knowledge base.

Saved answers are listed under **Knowledge base** at the top of the Inbox, where you can edit or
turn them off.

## Flag and Suggest wording

Under every agent reply, sent or drafted, there are two buttons.

- **Flag this reply**: pick what was wrong (wrong info, wrong tone, should have handed off, other)
  and add a short note.
- **Suggest wording**: rewrite the reply the way you would have written it, and say why if you
  like. This does not change the agent's templates. Acuity reads every suggestion and updates the
  templates.

Both show up in the **Agent feedback** tab with the agent's text next to yours.

## Closing a case

Click **Close case**. If the patient has other open tickets (other email cases or text tickets),
you get a checklist so you can close those too in one go. Tick the ones to close; the rest stay open.

**Take over (pause agent on this case)** stops the agent on just this case. **Hand back to agent**
turns it back on. A closed case can be reopened with **Reopen**.

## What runs on its own in V1

Everything drafts and waits for **Send**, except:

- **Where is my note**: the agent resends an approved note and tells the patient. This sends on
  its own.
- **Dates on the note are wrong**: the agent asks the patient for the right dates, then puts a
  date change in **Decisions**. It never changes a note itself.
- **Emergencies**: the agent sends the emergency reply at once and flags the case.

Pausing the agent stops all three, emergency replies included. While paused, check **Flagged**
for emergencies and send their replies yourself.

**Draft mode** (link at the top of the Inbox) lists every topic with a switch. Acuity sets these
for the test run; please do not change them without telling us.

## What we want your feedback on

During the test week, please tell us:

- Replies you had to edit, and why. (Editing before you send already records it; a short note
  with **Flag this reply** helps us more.)
- Replies that were wrong or should have gone to a person.
- Wording that does not sound like OnlineDoctorNote. Use **Suggest wording**.
- Anything on a case page that was confusing, missing or in the way.
- Questions the agent kept getting wrong that belong in the knowledge base.
- Any time you paused the agent, and what made you do it.
