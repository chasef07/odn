import { notFound } from 'next/navigation'
import { AdminPageShell } from '@/components/admin/AdminPageShell'
import { CallTranscript } from '@/components/admin/CallTranscript'
import { findVoiceCall } from '@/db/voice-calls'
import { requireAdminSession } from '@/lib/admin-session'
import { formatClockDuration, formatDateOnly, formatTimeET, instantOf, todayET } from '@/lib/dates'
import { formatCallerPhone } from '@/lib/phone-utils'

export const dynamic = 'force-dynamic'

export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdminSession()
  const call = await findVoiceCall((await params).id)
  if (!call) notFound()

  const startedAt = instantOf(call.startedAt)
  const details = [
    { label: 'Date', value: formatDateOnly(todayET(startedAt), 'medium') },
    { label: 'Time', value: formatTimeET(startedAt) },
    { label: 'Duration', value: formatClockDuration(call.startedAt, call.endedAt) },
  ]

  return (
    <AdminPageShell email={admin.email} back={{ href: '/admin/calls', label: 'Back to Calls' }}>
      <div className="rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="border-b p-4 sm:p-6">
          <h1 className="text-2xl font-bold text-gray-900">
            {formatCallerPhone(call.callerPhone)}
          </h1>
          <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
            {details.map(({ label, value }) => (
              <div key={label}>
                <dt className="text-gray-500">{label}</dt>
                <dd className="font-medium text-gray-900 tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
        <section aria-labelledby="transcript" className="p-4 sm:p-6">
          <h2 id="transcript" className="mb-4 text-lg font-semibold text-gray-900">
            Transcript
          </h2>
          <CallTranscript turns={call.transcript} />
        </section>
      </div>
    </AdminPageShell>
  )
}
