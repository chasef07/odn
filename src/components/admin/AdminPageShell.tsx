import Link from 'next/link'
import type { ReactNode } from 'react'
import { LogoutButton } from '@/components/admin/LogoutButton'

export function AdminPageShell({
  email,
  back,
  wide = false,
  children,
}: {
  email: string
  back: { href: string; label: string }
  wide?: boolean
  children: ReactNode
}) {
  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b bg-white shadow-sm">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between">
            <Link href="/admin" className="flex items-center gap-2">
              <span className="bg-primary/10 text-primary rounded px-2 py-1 text-sm font-medium">
                Admin Portal
              </span>
            </Link>
            <div className="flex items-center gap-4">
              <span className="hidden text-sm text-gray-600 sm:block">{email}</span>
              <LogoutButton />
            </div>
          </div>
        </div>
      </header>
      <main className={`mx-auto px-4 py-8 sm:px-6 lg:px-8 ${wide ? 'max-w-7xl' : 'max-w-5xl'}`}>
        <div className="mb-6">
          <Link href={back.href} className="text-sm text-gray-500 hover:text-gray-700">
            ← {back.label}
          </Link>
        </div>
        {children}
      </main>
    </div>
  )
}
