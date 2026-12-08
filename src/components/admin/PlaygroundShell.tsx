import Link from 'next/link'
import type { ReactNode } from 'react'
import { LogoutButton } from '@/components/admin/LogoutButton'

export function PlaygroundShell({
  adminEmail,
  title,
  intro,
  nav,
  children,
}: {
  adminEmail: string
  title: string
  intro: string
  nav: ReactNode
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
              <span className="hidden text-sm text-gray-600 sm:block">{adminEmail}</span>
              <LogoutButton />
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <div className="mb-6 flex justify-between text-sm text-gray-500">
          <Link href="/admin" className="hover:text-gray-700">
            ← Back to Dashboard
          </Link>
          <span className="hover:text-gray-700">{nav}</span>
        </div>
        <h1 className="text-foreground mb-1 text-2xl font-bold">{title}</h1>
        <p className="text-muted-foreground mb-6 text-sm">{intro}</p>
        {children}
      </main>
    </div>
  )
}
