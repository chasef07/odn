# Email agent on Gmail

The email agent reads a Google Workspace mailbox, turns each patient email into a
turn on a support case, and sends replies from that mailbox in the patient's own
Gmail thread. Production uses `hello@onlinedoctornote.com`; staging uses a demo
inbox. Drafts come first: only the tags that auto-send (see
`src/lib/email-agent/auto-send.ts`) send without a person, and the global pause
on `/admin/inbox` stops those too.

## How it works

Every minute Cloud Scheduler calls `GET /api/cron/poll-gmail`
(`src/app/api/cron/poll-gmail/route.ts`).

1. **Read.** Gmail `history.list` from the stored history id
   (`gmail_sync`). Messages added to `INBOX` or `SENT` are fetched; drafts are not.
2. **Store.** Each message is stored once in `support_email_messages`, keyed by
   Gmail message id, so a retried poll never stores or answers twice
   (`storeGmailEmail` in `src/lib/email-agent/gmail/import.ts`).
   - A message in `SENT` from the mailbox is a **team reply** (`kind = TEAM`):
     someone answered from Gmail directly.
   - A message the app itself sent carries the `X-ODN-Send-Key` header and is
     skipped, as is any Gmail id already in `gmail_sends`.
   - Noise is skipped as before (`src/lib/email-noise.ts`).
   - The quoted thread under "On ... wrote:" is cut from the body.
   - Google's `Authentication-Results` header is read for DMARC: `dmarc` is
     `pass` only when `mx.google.com` reports `dmarc=pass` for the From domain.
   - With `GMAIL_AGENT_ENABLED` off the row is stored as `SKIPPED`, which is the
     old read-only behaviour. With it on the row is `PENDING`.
3. **Import** (`importPendingEmails`), oldest first, at most 10 per poll:
   - The row is claimed (`CLAIMED`, `attempts + 1`) before anything runs.
   - **Case.** Same Gmail thread → that case. Otherwise the sender's newest
     open email case. Otherwise a new case; when the Gmail thread already holds
     earlier messages, they are copied onto the new case first, so the agent
     sees the history (a thread where the team answered last is handed off).
   - **Team reply** → `recordTeamReply` on the thread's case. It drops any
     unsent draft, so the agent never answers on top of a person.
   - **Patient email without `dmarc=pass`** → not shown to the agent. The
     message goes on the case with the hand-off reason
     `unauthenticated sender: dmarc=…` and the case is taken over
     (`NEEDS_HUMAN`), so it is in **Flagged**. This is the issue #135 guard:
     no reissue, queue item or note resend runs for a sender whose From address
     is not authenticated.
   - **Patient email** → `handleCaseMessage`. The agent drafts, or for an
     auto-send tag records a reply that is then sent from Gmail at once.
   - **Poison guard.** A failure puts the row back to `PENDING` with
     `last_error`. On the third failure it is `PARKED`: the message goes on its
     case with the reason `import failed 3 times: …`, the case is taken over and
     shows in Flagged, and it is never retried. A row still `CLAIMED` 10 minutes
     later (the process died mid-turn) is parked the same way instead of being
     run twice.
4. **Send** (`src/lib/email-agent/gmail/send.ts`):
   - Admin **Send** on a draft, admin **Reply**, and auto-sent agent replies all
     go through `mailCase`: From `<name> <mailbox>`, To the case's patient
     address (never `Reply-To`), the case's newest Gmail thread id, and
     `In-Reply-To` / `References` from the newest message of that thread. It
     shows in the mailbox's Sent folder and in the patient's thread.
   - **Never twice.** Each send claims a row in `gmail_sends` by key before
     calling Gmail: `draft:<case>:<drafted at>`, `message:<case message id>`, or
     `team:<case>:<hash of the text>`. A key already `SENT` or still `SENDING` is
     refused. Gmail answering 4xx marks it `FAILED` (nothing was sent; it can be
     sent again). A timeout or 5xx leaves it `SENDING`, because Gmail may have
     sent it: check Sent in Gmail before writing again.
   - The draft is recorded on the case only after Gmail accepts it, and the
     case message id is stored on the `gmail_sends` row.
   - The global pause is read in every agent turn (replies become drafts) and
     again right before an auto-sent reply goes out. A person pressing Send is
     not blocked by the pause.
   - A case that did not come from Gmail (playground) is recorded only, as
     before. A Gmail case while `GMAIL_AGENT_ENABLED` is off is refused, not
     silently recorded.

## Credentials to create (Kyle and Chase)

Nothing here is created by code or CI.

| What                   | Who                 | Value                                                                                                                                                                                                                   |
| ---------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Service account        | Acuity (GCP)        | `odn-gmail` in `acuity-health-prod`. No IAM roles are needed on the project. Create one JSON key.                                                                                                                       |
| Secret                 | Acuity (GCP)        | The JSON key in Secret Manager as `odn-production-gmail-service-account-key`; staging: `odn-staging-gmail-service-account-key`. Grant the Cloud Run runtime service account `roles/secretmanager.secretAccessor` on it. |
| Domain-wide delegation | ODN Workspace admin | Admin console → Security → API controls → Domain-wide delegation → Add new: the service account's **client ID** (numeric) with exactly these scopes, comma separated:                                                   |
|                        |                     | `https://www.googleapis.com/auth/gmail.readonly,https://www.googleapis.com/auth/gmail.send`                                                                                                                             |
| Mailbox                | ODN                 | `hello@onlinedoctornote.com` (production). Staging: a separate demo mailbox in a Workspace that delegates the same two scopes.                                                                                          |

`gmail.modify` is not needed: the app does not label, archive or mark mail read.
The reader and the sender use separate tokens, so polling keeps working if only
`gmail.readonly` has been delegated; sends then fail with a 4xx and stay as drafts.

## Environment

All read through `src/lib/env.ts`.

| Var                         | Production                                        | Staging                  |
| --------------------------- | ------------------------------------------------- | ------------------------ |
| `GMAIL_POLL_MAILBOX`        | `hello@onlinedoctornote.com`                      | the demo mailbox         |
| `GMAIL_SERVICE_ACCOUNT_KEY` | secret `odn-production-gmail-service-account-key` | `odn-staging-…` as above |
| `GMAIL_AGENT_ENABLED`       | `false` until the cutover, then `true`            | `true` for the demo      |
| `TELNYX_INFERENCE_API_KEY`  | already mounted                                   | already mounted          |

With only the mailbox and key set, the poller stores mail read-only, as today.
`GMAIL_AGENT_ENABLED=true` turns on import and sending; the server refuses to
start when it is on without the mailbox, the key or `TELNYX_INFERENCE_API_KEY`.

`cloudbuild.yaml` does not mount these yet, on purpose: `--set-secrets` fails the
deploy when a named secret does not exist. Once the secret exists, add
`GMAIL_SERVICE_ACCOUNT_KEY=odn-${_ENV}-gmail-service-account-key:latest` to
`--set-secrets`, and `GMAIL_POLL_MAILBOX=${_GMAIL_POLL_MAILBOX}` and
`GMAIL_AGENT_ENABLED=${_GMAIL_AGENT_ENABLED}` to `--set-env-vars`, with those
two substitutions set per trigger.

## Sunday cutover runbook

Before Sunday:

1. Credentials above exist; delegation shows both scopes for the client ID.
2. PR merged and deployed with migration `0027_add_gmail_agent.sql` applied
   (`npm run db:migrate` runs in the deploy).
3. Staging dry run on the demo mailbox with `GMAIL_AGENT_ENABLED=true`:
   - Send a test email from an outside Gmail account to the demo inbox. Within a
     minute a case appears on `/admin/inbox` with a draft.
   - Press Send on the draft. The reply is in the demo mailbox's Sent folder and
     in the sender's thread, as a reply (same conversation).
   - Reply from the demo mailbox in Gmail directly. It appears on the case as a
     team message and the agent's draft is gone.
   - Send from an address whose domain has no DMARC (or forge one): the case is
     in Flagged as `unauthenticated sender`.
   - Pause the agent on `/admin/inbox`, send a note-status email: it drafts, nothing sends.

Cutover (production):

1. Pause the agent on `/admin/inbox` first.
2. Set `GMAIL_POLL_MAILBOX=hello@onlinedoctornote.com`, mount the key, set
   `GMAIL_AGENT_ENABLED=true`, deploy.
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
6. While paused, every reply is a draft: Jason sends from `/admin/inbox/drafts`.
   Resume the agent only when the drafts look right; then only note status
   replies auto-send.

Stop: pause the agent (replies draft), or set `GMAIL_AGENT_ENABLED=false` and
redeploy (polling goes back to read-only; sending from a Gmail case is refused),
or pause the scheduler job (`gcloud scheduler jobs pause odn-production-poll-gmail --location=us-east4`).

If Send says Gmail did not confirm: look in hello@ Sent. If the reply is there,
it went out; do not send again. The `gmail_sends` row stays `SENDING`.

## Known limits

- The agent is told nothing about our own system emails in the thread
  (`lastSystemEmail` is always null for Gmail mail).
- A message from a CC'd third party on a patient's thread opens its own
  Flagged case.
- A failed auto-sent reply (pause flipped mid-send, Gmail error) is already on
  the case as sent; the case is taken over and the error is in the logs and on
  the `gmail_sends` row.
- One mailbox per deployment.
