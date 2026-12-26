'use client'

import Link from 'next/link'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'

type Notice = { text: string; nextHref: string | null }

const NoticeContext = createContext<((notice: Notice | null) => void) | null>(null)

export function useNotice(): (notice: Notice | null) => void {
  const notify = useContext(NoticeContext)
  if (!notify) throw new Error('Decision buttons must be inside DecisionNotices')
  return notify
}

export function DecisionNotices({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<Notice | null>(null)
  return (
    <NoticeContext value={setNotice}>
      {notice && (
        <div
          role="alert"
          data-notice
          className="sticky top-2 z-30 mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border-2 border-red-300 bg-red-50 p-3 text-sm shadow"
        >
          <p className="font-medium">{notice.text}</p>
          <div className="flex gap-2">
            {notice.nextHref && (
              <Button asChild size="sm">
                <Link href={notice.nextHref}>Continue</Link>
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={() => setNotice(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}
      {children}
    </NoticeContext>
  )
}
