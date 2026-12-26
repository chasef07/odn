'use client'

import { useEffect, useRef, type ReactNode } from 'react'

export function ThreadPane({ children }: { children: ReactNode }) {
  const pane = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const start = pane.current?.querySelector<HTMLElement>('[data-opens-here]')
    if (pane.current && start) pane.current.scrollTop = start.offsetTop
  }, [])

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
