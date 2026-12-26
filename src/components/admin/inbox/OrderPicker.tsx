'use client'

import { useState, useTransition } from 'react'
import { chooseOrder, findOrders, type FoundOrder } from '@/app/admin/changes/actions'
import { StatusBadge } from '@/components/admin/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { dateOnlyFromUtcDate, formatDateOnlyRange, formatInstantET, instantOf } from '@/lib/dates'
import { useDecision } from './useDecision'

export type PickableOrder = Omit<FoundOrder, 'patientFirstName' | 'patientLastName'> &
  Partial<Pick<FoundOrder, 'patientFirstName' | 'patientLastName'>>

export function OrderPicker({
  requestIds,
  from,
  patientEmail,
  orders,
}: {
  requestIds: string[]
  from: string | null
  patientEmail: string
  orders: PickableOrder[]
}) {
  const { router, pending, run } = useDecision()
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<{ orders: PickableOrder[]; total: number } | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [searching, startSearch] = useTransition()

  function search() {
    setSearchError(null)
    startSearch(async () => {
      try {
        setFound(await findOrders(query))
      } catch {
        setSearchError('The search failed. Try again.')
      }
    })
  }

  const list = (shown: PickableOrder[]) => (
    <ul className="flex flex-col gap-2">
      {shown
        .filter((order) => order.id !== from)
        .map((order) => (
          <li
            key={order.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-white p-2 text-xs"
          >
            <span className="min-w-0">
              <span className="font-mono">#{order.id.slice(0, 8).toUpperCase()}</span>{' '}
              {order.patientFirstName && (
                <span className="font-medium">
                  {order.patientFirstName} {order.patientLastName}{' '}
                </span>
              )}
              <StatusBadge status={order.status} size="sm" /> ordered{' '}
              {formatInstantET(instantOf(order.createdAt), { includeYear: false })} · off{' '}
              {formatDateOnlyRange(
                dateOnlyFromUtcDate(order.firstDayOff),
                dateOnlyFromUtcDate(order.lastDayOff)
              )}
              {order.email.toLowerCase() !== patientEmail.toLowerCase() && (
                <span className="block break-all text-amber-800">Other email: {order.email}</span>
              )}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() =>
                run(
                  () => chooseOrder(requestIds, { from, to: order.id }),
                  () => router.refresh()
                )
              }
            >
              Use this order
            </Button>
          </li>
        ))}
    </ul>
  )

  return (
    <div className="flex flex-col gap-2 text-sm">
      {list(orders)}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          search()
        }}
      >
        <Input
          aria-label="Find another order"
          placeholder="Name, email or order number"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="bg-white"
        />
        <Button type="submit" variant="outline" disabled={searching || !query.trim()}>
          Find
        </Button>
      </form>
      {found && (
        <div role="status" className="flex flex-col gap-2">
          {found.total === 0 && <p>No order matches.</p>}
          {list(found.orders)}
          {found.total > found.orders.length && (
            <p className="text-muted-foreground text-xs">
              Newest {found.orders.length} of {found.total}. Type more to narrow it down.
            </p>
          )}
        </div>
      )}
      {searchError && (
        <p role="alert" className="text-destructive text-sm">
          {searchError}
        </p>
      )}
    </div>
  )
}
