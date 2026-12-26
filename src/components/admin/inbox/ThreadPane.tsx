'use client'

import { useEffect, useRef, type ReactNode } from 'react'

export function ThreadPane({
  newestId,
  children,
}: {
  newestId: string | null
  children: ReactNode
}) {
  const pane = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const newest = pane.current?.querySelector<HTMLElement>('[data-newest]')
    if (pane.current && newest) pane.current.scrollTop = newest.offsetTop
  }, [newestId])

  return (
    <div
      ref={pane}
      data-thread
      tabIndex={0}
      role="region"
      aria-label="Email thread"
      className="relative max-h-[60vh] overflow-y-auto rounded-lg border bg-gray-100 p-2 lg:max-h-[calc(100vh-17rem)]"
    >
      {children}
    </div>
  )
}
