# Email agent on Gmail

The email agent reads a Google Workspace mailbox, turns each patient email into a
turn on a support case, and sends replies from that mailbox in the patient's own
Gmail thread. Production uses `hello@onlinedoctornote.com`; staging uses a demo
inbox. A reply the agent is confident in sends at once; when it is unsure it
keeps its suggested reply on the case as a team-only note, tells the patient only
that the team has their message (step 4), and flags the case (`draftsReply` in `src/lib/email-agent/cases.ts`). The global pause on `/admin/inbox` holds every
automatic send.

## How it works

Every minute Cloud Scheduler calls `GET /api/cron/poll-gmail`
(`src/app/api/cron/poll-gmail/route.ts`).

1. **Read.** Gmail `history.list` from the stored history id
   (`gmail_sync`). Messages added to `INBOX`, `SPAM` or `SENT` are fetched; drafts are not.
   Spam is treated exactly like the inbox, with the same filter. It is read when it
   arrives, so moving it to the inbox later changes nothing, and spam that arrived
   before this was released is never read, even if someone moves it.
2. **Store.** Each message is stored once in `support_email_messages`, keyed by
   Gmail message id, so a retried poll never stores or answers twice
   (`storeGmailEmail` in `src/lib/email-agent/gmail/import.ts`).
   - A message in `SENT` from the mailbox is a **team reply** (`kind = TEAM`):
     someone answered from Gmail directly.
   - A message the app itself sent carries the `X-ODN-Send-Key` header and is
     skipped, as is any Gmail id already in `gmail_sends`.
   - Noise is skipped as before (`src/lib/email-noise.ts`).
   - **Platinum Health forwards.** An email from any `@platinumhealthclinic.com`
     address with `dmarc=pass` that forwards a patient's email is stored as that
     patient's own email, so the reply goes to the patient
     (`src/lib/clinic-forward.ts`). It is read only when it holds one forwarded
     email with a date and one complete sender address, that address is not ours, a
     no-reply robot or different from its Reply-To, and nobody wrote a note above it.
     Automatic-mail and mailing-list headers on the forward are ignored, because a
     mail rule may add them.
     The thread's earlier emails are never copied onto the case, because one Gmail
     thread can hold several patients. A forwarded payment notice or bounce is
     skipped like any other. Everything else from Platinum Health opens its own case
     for Jason with the full text, and nothing is sent. The emergency check still runs
     on it, and a likely emergency is marked urgent for Jason.
     A forward on a thread that already has another person's case, Platinum's own
     included, goes to the patient's own case. A note typed below the
     forward cannot be told apart from the patient's words. The sender check covers Platinum
     Health, not the patient's original email, which a forward does not carry.
   - The quoted thread under "On ... wrote:" is cut from the body.
   - Google's `Authentication-Results` header is read for DMARC: `dmarc` is
     `pass` only when `mx.google.com` reports `dmarc=pass` for the From domain.
   - With `GMAIL_AGENT_ENABLED` off the row is stored as `SKIPPED`, which is the
     old read-only behaviour. With it on the row is `PENDING` only when Gmail
     received it at or after `gmail_sync.agent_since`; older mail is `SKIPPED`,
     so turning the agent on never answers a backlog.
   - **Agent start time.** The first poll with the agent on stamps
     `agent_since` (it is kept on later polls); a poll with the agent off clears
     it, so the next start begins anew. On the very first poll of a mailbox the
     history id is saved from now and nothing earlier is read.
3. **Import** (`importPendingEmails`), oldest first, at most 10 per poll:
   - The row is claimed (`CLAIMED`, `attempts + 1`) before anything runs.
   - **Case.** The newest case on the same Gmail thread, when it is the sender's. When
     it is someone else's, a sender who already has a case on the thread, or whose
     email Platinum Health forwarded there, gets their open case on the
     thread, else their open case elsewhere, else their closed case on the thread. Anyone else on that thread is a stranger: the email goes to
     Jason and is not answered. On a thread with no case, the sender's newest
     open email case. Otherwise a new case; when the Gmail thread already holds
     earlier messages, they are copied onto the new case first, so the agent
     sees the history (a patient answering something the team asked is handed to
     Jason).
   - **Team reply** → `recordTeamReply` on the thread's case. It drops any
     unsent draft, so the agent never answers on top of a person. On a closed
     case the message is recorded and the case stays closed.
   - **Patient email without `dmarc=pass`** → not shown to the agent. The
     message goes on the case with the hand-off reason
     `unauthenticated sender: dmarc=…` and the case is taken over
     (`NEEDS_HUMAN`) with a "Needs a look" item, so it is in **Flagged** and in
     Jason's queue. This is the issue #135 guard:
     no reissue, queue item or note resend runs for a sender whose From address
     is not authenticated.
   - **Patient email** → `handleCaseMessage`. A confident reply is recorded
     and sent from Gmail at once; an unsure one is kept as a team-only
     suggestion.
   - **Poison guard.** A failure puts the row back to `PENDING` with
     `last_error`. On the third failure it is `PARKED`: the message goes on its
     case with the reason `import failed 3 times: <model call>: …` and a
     "Needs a look" item goes to Jason. It is never retried. The case waits on
     Jason but is not taken over, so the agent still answers the next email. A
     row still `CLAIMED` 10 minutes later (the process died mid-turn) is parked
     the same way instead of being run twice.
4. **Tell the patient the team has it** (`acknowledgeHandOff` in
   `src/lib/email-agent/gmail/acknowledge.ts`). When a patient's email waits on
   Jason and no reply went out, the patient gets "We've passed your message to our
   team for review" (`passed_to_team`). After a failure this happens only when the
   last try is parked.
   - **Once** until a person writes to the patient or decides a request. An agent
     reply that already said the team or the doctor has it counts.
   - **Never** while the agent is paused or a person has taken over the case
     (`NEEDS_HUMAN`, which an undelivered reply also sets), after a person already
     answered in the Gmail thread, without `dmarc=pass`, for a plain
     thank-you, while a decision reply waits to go out, on a thread that belongs to
     another patient, or when an import stopped after a reply may have gone out.
   - **Never to ads and alerts.** The sender must have an order under that address,
     have had an email from us on the case, or be asking for something the
     classifier knows (any tag but `other`). A patient who writes from an address
     with no order, and whose request reads as `other`, is therefore not told.
   - It changes nothing for Jason: the item, the case status, the unsent question
     and the unread mark in Gmail stay. Only a held reply that says the same is
     dropped. The agent and the Inbox row skip this message, so the patient's next
     email still counts as an answer to whatever Jason asked.
5. **Send** (`src/lib/email-agent/gmail/send.ts`):
   - Jason's decisions in Customer support issues, admin **Reply**, and
     auto-sent agent replies all
     go through `mailCase`: From `<name> <mailbox>`, To the case's patient
     address (never `Reply-To`), the case's newest Gmail thread id, and
     `In-Reply-To` / `References` from the newest message of that thread. It
     shows in the mailbox's Sent folder and in the patient's thread.
   - **Never twice.** Each send claims a row in `gmail_sends` by key before
     calling Gmail: `draft:<case>:<drafted at>`, `message:<case message id>`,
     `team:<case>:<hash of the text>`, or `passed-on:<case>:<last time a person
wrote or decided>`. A key already `SENT` or still `SENDING` is
     refused. Gmail answering 4xx marks it `FAILED` (nothing was sent; it can be
     sent again). A timeout or 5xx leaves it `SENDING`, because Gmail may have
     sent it: check Sent in Gmail before writing again.
   - The draft is recorded on the case only after Gmail accepts it, and the
     case message id is stored on the `gmail_sends` row.
   - The global pause is read in every agent turn (nothing is sent) and
     again right before an auto-sent reply goes out. A person pressing Send is
     not blocked by the pause.
   - A case that did not come from Gmail (playground) is recorded only, as
     before. A Gmail case while `GMAIL_AGENT_ENABLED` is off is refused, not
     silently recorded.

6. **Close in sync** (`syncClosedRequests` in `src/lib/close-sync.ts`), with the
   agent on. Each email case or SMS ticket closed in the last 24 hours that no
   check in `close_links` covers is compared with the other channel's open
   requests that were opened before it closed and active in the 72 hours before.
   - **Same patient:** the email, a phone or the first and last name on their
     orders match (placeholder names never do).
   - **Same request:** the decision model (`SAME_REQUEST_QUESTION`) must be at
     least 80% sure. Below that both stay open.
   - The match closes silently through `closeLinked` in `src/db/close-links.ts`:
     an SMS ticket only from OPEN, WAITING_CUSTOMER or NEEDS_CSR, an email case
     only without an undecided request or an unsent decision reply. Both sides
     get a `close_links` row (match and certainty); the SMS ticket's summary and
     the email case page say why it closed.

7. **Remind patients who have not answered** (`sendDueReminders` in
   `src/lib/patient-reminders.ts`), 3 hours, 24 hours and 3 days after our question.
   - **Who.** Maybe orders whose reason asks the patient something, and email cases in
     `WAITING_PATIENT`, get all three. The third promises a Maybe patient a refund; a case
     never goes on the refund list, so its third leaves that sentence out. A patient on the Suicide Maybe never gets one.
   - **Stops** when the patient writes (email or text), or when the order or case
     moves on. This is read again right before each send.
   - **Never twice.** Each send first claims its row in `patient_reminders`. A send
     that failed is logged and not tried again; the next reminder still goes out. After downtime only the latest reminder that is due goes out,
     with at least 12 hours before the next. Nothing goes out after 7 days.
   - **Only new questions.** The first poll after the release stamps
     `patient_reminder_start`; questions asked before it are never reminded.
   - Case reminders wait while the agent is off or paused. Maybe reminders do not.
   - **Still no reply 1 day after the third Maybe reminder** (`REFUND_LIST_AFTER_MS`):
     the order goes on Jason's refund list as a normal refund request, once per question,
     with the reason "No reply to our question". The patient is told
     nothing and nothing is refunded until Jason decides. The order stays a Maybe.
     Approving the order takes it off the list.
   - A later reply lands on the same case, next to the refund request. A refund pressed
     on a page opened before the reply is refused.
   - Jason's emails on such a case go out through Resend in the Maybe email's thread
     until the patient replies, because there is no Gmail thread yet.

## Access to set up (Kyle and Jason)

There is no service account key: the org policy
`constraints/iam.managed.disableServiceAccountKeyCreation` blocks key creation,
and none is needed. The app signs the delegation JWT through IAM Credentials
(`delegatedToken` in `src/lib/gmail.ts`):

1. The Cloud Run runtime service account (`odn-$ENV@acuity-health-prod.iam.gserviceaccount.com`)
   gets an access token from the metadata server (application default credentials).
2. It calls IAM Credentials `signJwt` on `odn-gmail@acuity-health-prod.iam.gserviceaccount.com`
   with the claims `iss` = that account, `sub` = the mailbox, `scope` = one Gmail
   scope, `aud` = `https://oauth2.googleapis.com/token`, `iat`, `exp` (1 hour).
3. It exchanges the signed JWT at `https://oauth2.googleapis.com/token`
   (`grant_type` jwt-bearer) for a Gmail token, cached until a minute before it expires.

Reading, sending and marking threads read use separate tokens (`gmail.readonly`,
`gmail.send`, `gmail.modify`), so polling and sending keep working if `gmail.modify`
is not yet delegated. A send whose token is refused counts as not sent, and the
draft stays; a failed mark-as-read is logged without undoing the sent reply.

| What                   | Who                 | Value                                                                                                                                                                                                                                                           |
| ---------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service account        | Acuity (exists)     | `odn-gmail@acuity-health-prod.iam.gserviceaccount.com`, client ID `102550718381982588063`, no project roles.                                                                                                                                                    |
| Token creator          | Acuity (GCP IAM)    | On `odn-gmail`, grant `roles/iam.serviceAccountTokenCreator` to `odn-staging@acuity-health-prod.iam.gserviceaccount.com` and `odn-production@acuity-health-prod.iam.gserviceaccount.com`. Nothing else.                                                         |
| Domain-wide delegation | ODN Workspace admin | Admin console → Security → API controls → Domain-wide delegation → Add new: client ID `102550718381982588063`, scopes `https://www.googleapis.com/auth/gmail.readonly,https://www.googleapis.com/auth/gmail.send,https://www.googleapis.com/auth/gmail.modify`. |
| Mailbox                | ODN                 | `hello@onlinedoctornote.com` (production). Staging: a separate demo mailbox in a Workspace that delegates the same scopes to the same client ID.                                                                                                                |

No secret is needed; the empty `odn-production-gmail-service-account-key` secret
can be deleted. `gmail.modify` is used only to remove the `UNREAD` label on a
thread after the agent sends a reply.

## Environment

All read through `src/lib/env.ts`, and set per Cloud Build trigger through
substitutions in `cloudbuild.yaml` (empty means unset, so the defaults keep
everything off).

| Var                           | Substitution                   | Production                                             | Staging          |
| ----------------------------- | ------------------------------ | ------------------------------------------------------ | ---------------- |
| `GMAIL_POLL_MAILBOX`          | `_GMAIL_POLL_MAILBOX`          | `hello@onlinedoctornote.com`                           | the demo mailbox |
| `GMAIL_SERVICE_ACCOUNT_EMAIL` | `_GMAIL_SERVICE_ACCOUNT_EMAIL` | `odn-gmail@acuity-health-prod.iam.gserviceaccount.com` | the same         |
| `GMAIL_AGENT_ENABLED`         | `_GMAIL_AGENT_ENABLED`         | `false` until the cutover, then `true`                 | `true`           |
| `TELNYX_INFERENCE_API_KEY`    | secret, already mounted        |                                                        |                  |

With only the mailbox and service account set, the poller stores mail
read-only, as before. `GMAIL_AGENT_ENABLED=true` turns on import and sending;
the server refuses to start when it is on without the mailbox, the service
account or `TELNYX_INFERENCE_API_KEY`.

## Sunday cutover runbook

Before Sunday:

1. The token creator grant and the delegation above exist; delegation shows both scopes for client ID `102550718381982588063`.
2. PR merged and deployed with migration `0027_add_gmail_agent.sql` applied
   (`npm run db:migrate` runs in the deploy).
   Keep `GMAIL_AGENT_ENABLED` off across the deploy that runs migration
   `0028_add_gmail_agent_since.sql`, and turn it on only after the new revision
   is serving.
3. Staging dry run on the demo mailbox with `GMAIL_AGENT_ENABLED=true`:
   - The first poll's response has `"started": true`. A 403 from `signJwt` means
     the token creator grant is missing; `unauthorized_client` from the token
     exchange means the delegation (client ID or scopes) is missing.
   - Send a test email from an outside Gmail account to the demo inbox. Within a
     minute a case appears on `/admin/inbox`, and a confident reply is in the
     demo mailbox's Sent folder and in the sender's thread, as a reply (same
     conversation).
   - Reply from the demo mailbox in Gmail directly. It appears on the case as a
     team message and the agent's suggestion is gone.
   - Send from an address whose domain has no DMARC (or forge one): the case is
     in Flagged as `unauthenticated sender`.
   - Pause the agent on `/admin/inbox`, send a note-status email: the case is in
     Flagged and nothing sends.

Cutover (production):

1. Pause the agent on `/admin/inbox` first.
2. On the production trigger set `_GMAIL_POLL_MAILBOX=hello@onlinedoctornote.com`,
   `_GMAIL_SERVICE_ACCOUNT_EMAIL=odn-gmail@acuity-health-prod.iam.gserviceaccount.com`
   and `_GMAIL_AGENT_ENABLED=true`, then deploy.
3. Create the scheduler job (once):

```bash
ENV=production
URL=<production Cloud Run URL>
CRON_SECRET=$(gcloud secrets versions access latest --secret=odn-$ENV-cron-secret)
gcloud scheduler jobs create http odn-$ENV-poll-gmail --location=us-east4 \
  --schedule="* * * * *" --time-zone=Etc/UTC --http-method=GET \
  --uri="$URL/api/cron/poll-gmail" \
  --headers="Authorization=Bearer $CRON_SECRET" --attempt-deadline=120s
```

4. The first poll stores only the current history id (`"started": true`): mail
   from before the cutover is never imported. Rows stored by the old read-only
   poller were marked `SKIPPED` by the migration.
5. Watch the job's response in Cloud Logging: `imported`, `parked`,
   `retrying`, `sendFailures`. Parked and unauthenticated emails are in Flagged.
6. While paused, nothing is sent: each case goes to Flagged in the Inbox with
   the agent's suggestion. Resume the agent to send confident replies again.

Stop: pause the agent (nothing is sent), or set `_GMAIL_AGENT_ENABLED=false` and
redeploy (polling goes back to read-only; sending from a Gmail case is refused),
or pause the scheduler job (`gcloud scheduler jobs pause odn-production-poll-gmail --location=us-east4`).

If Send says Gmail did not confirm: look in hello@ Sent. If the reply is there,
it went out; do not send again. The `gmail_sends` row stays `SENDING`.

## Known limits

- The agent knows an order email went out from the times on the order, so it
  cannot tell an updated note from a first approval.
- A message from a CC'd third party on a patient's thread opens its own
  Flagged case.
- A failed auto-sent reply (pause flipped mid-send, Gmail error) is already on
  the case as sent; the case is taken over with a "Needs a look" item for Jason,
  and the error is in the logs and on the `gmail_sends` row.
- One mailbox per deployment.
