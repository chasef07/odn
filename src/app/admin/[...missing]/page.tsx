import { notFound } from 'next/navigation'
import { requireAdminSession } from '@/lib/admin-session'

export default async function MissingAdminPage() {
  await requireAdminSession()
  notFound()
}
