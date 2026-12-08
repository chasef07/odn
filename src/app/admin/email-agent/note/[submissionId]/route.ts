import { notFound } from 'next/navigation'
import { requireAdminSession } from '@/lib/admin-session'
import { renderActiveNote } from '@/lib/email-agent/actions/resend-note'
import { env } from '@/lib/env'

export const dynamic = 'force-dynamic'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ submissionId: string }> }
): Promise<Response> {
  await requireAdminSession()
  if (!env.EMAIL_AGENT_PLAYGROUND) notFound()
  const { submissionId } = await params
  const note = await renderActiveNote(submissionId)
  if (!note.submission.email.toLowerCase().endsWith('@example.com')) notFound()
  return new Response(new Uint8Array(note.pdfBuffer), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${note.pdfFilename}"`,
    },
  })
}
