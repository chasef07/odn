'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'
import type { Submission } from '@/db/types'
import { carryEdits, type ChartEdits } from './chart-edits'

type Chart = {
  order: Submission
  saved: ChartEdits
  edits: ChartEdits
  update: <K extends keyof ChartEdits>(field: K, value: ChartEdits[K]) => void
}

const ChartContext = createContext<Chart | null>(null)

export function useChart(): Chart | null {
  return useContext(ChartContext)
}

export function ChartEditsProvider({
  order,
  saved,
  requested,
  children,
}: {
  order: Submission
  saved: ChartEdits
  requested: ChartEdits
  children: ReactNode
}) {
  const [from, setFrom] = useState(requested)
  const [edits, setEdits] = useState(requested)
  if (JSON.stringify(from) !== JSON.stringify(requested)) {
    setFrom(requested)
    setEdits(carryEdits(edits, from, requested))
  }
  return (
    <ChartContext
      value={{
        order,
        saved,
        edits,
        update: (field, value) => setEdits((current) => ({ ...current, [field]: value })),
      }}
    >
      {children}
    </ChartContext>
  )
}
