'use client'

import { Fragment, useState, useTransition } from 'react'
import { runPlaygroundConversation, type ConversationResult } from '@/app/admin/email-agent/actions'
import { Button } from '@/components/ui/button'
import { CONVERSATIONS, type Conversation } from '@/lib/email-agent/playground/conversations'
import { AgentTurn, PatientBubble } from './EmailAgentTurn'

const TAGS = [...new Set(CONVERSATIONS.map((c) => c.tag))]

export function EmailAgentScenarios({ liveAllowed }: { liveAllowed: boolean }) {
  const [tag, setTag] = useState<string>('all')
  const [results, setResults] = useState<Record<string, ConversationResult | 'running'>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const shown = CONVERSATIONS.filter((c) => tag === 'all' || c.tag === tag)

  function run(conversations: Conversation[]) {
    startTransition(async () => {
      for (const conversation of conversations) {
        setResults((r) => ({ ...r, [conversation.id]: 'running' }))
        const result = await runPlaygroundConversation(conversation.id)
        setResults((r) => ({ ...r, [conversation.id]: result }))
      }
    })
  }

  const passed = shown.filter((c) => {
    const r = results[c.id]
    return r !== undefined && r !== 'running' && r.ok && r.run.pass
  }).length

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-white p-4 shadow-sm">
        <label htmlFor="tag" className="text-sm">
          Tag
        </label>
        <select
          id="tag"
          className="border-input h-9 rounded-md border bg-transparent px-3 text-sm"
          value={tag}
          onChange={(event) => setTag(event.target.value)}
        >
          <option value="all">All tags</option>
          {TAGS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <Button onClick={() => run(shown)} disabled={!liveAllowed || pending}>
          {tag === 'all' ? 'Run all' : `Run all ${tag}`}
        </Button>
        <span className="text-muted-foreground text-sm">
          {passed} of {shown.length} pass
        </span>
        {!liveAllowed && (
          <p className="w-full text-sm text-amber-900">
            Scenarios run live against the seeded patients, so they need
            EMAIL_AGENT_PLAYGROUND_LIVE=true.
          </p>
        )}
      </div>

      <table className="w-full rounded-xl border bg-white text-sm shadow-sm">
        <thead className="text-muted-foreground text-left text-xs">
          <tr>
            <th className="p-2">Tag</th>
            <th className="p-2">Scenario</th>
            <th className="p-2">Patient</th>
            <th className="p-2">Turns</th>
            <th className="p-2">Result</th>
            <th className="p-2" />
          </tr>
        </thead>
        <tbody>
          {shown.map((conversation) => {
            const result = results[conversation.id]
            return (
              <Fragment key={conversation.id}>
                <tr
                  className="cursor-pointer border-t hover:bg-gray-50"
                  onClick={() => setOpen(open === conversation.id ? null : conversation.id)}
                >
                  <td className="p-2">{conversation.tag}</td>
                  <td className="p-2">
                    <p>{conversation.title}</p>
                    <p className="text-muted-foreground text-xs">{conversation.id}</p>
                  </td>
                  <td className="p-2">{conversation.patient}</td>
                  <td className="p-2">{turnMarks(conversation, result)}</td>
                  <td className="p-2">
                    <Verdict result={result} />
                  </td>
                  <td className="p-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!liveAllowed || pending}
                      onClick={(event) => {
                        event.stopPropagation()
                        run([conversation])
                      }}
                    >
                      Run
                    </Button>
                  </td>
                </tr>
                {open === conversation.id && (
                  <tr>
                    <td colSpan={6} className="bg-gray-50 p-4">
                      <Transcript conversation={conversation} result={result} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function turnMarks(conversation: Conversation, result: ConversationResult | 'running' | undefined) {
  if (!result || result === 'running' || !result.ok) return conversation.turns.length
  return conversation.turns
    .map((_, i) => {
      const turn = result.run.turns[i]
      if (!turn) return '·'
      return turn.mismatches.length === 0 ? '✓' : '✗'
    })
    .join(' ')
}

function Verdict({ result }: { result: ConversationResult | 'running' | undefined }) {
  if (result === undefined) return <span className="text-muted-foreground">not run</span>
  if (result === 'running') return <span>running…</span>
  if (!result.ok) return <span className="text-red-800">error</span>
  return result.run.pass ? (
    <span className="font-medium text-green-800">pass</span>
  ) : (
    <span className="font-medium text-red-800">fail</span>
  )
}

function Transcript({
  conversation,
  result,
}: {
  conversation: Conversation
  result: ConversationResult | 'running' | undefined
}) {
  if (result === undefined || result === 'running') {
    return (
      <ol className="space-y-2">
        {conversation.turns.map((turn, i) => (
          <li key={i} className="text-sm">
            <p className="font-medium">{turn.subject}</p>
            <p className="whitespace-pre-wrap">{turn.body}</p>
            <p className="text-muted-foreground text-xs">Expect {JSON.stringify(turn.expect)}</p>
          </li>
        ))}
      </ol>
    )
  }
  if (!result.ok) return <p className="text-sm text-red-800">{result.error}</p>
  return (
    <div className="space-y-4">
      {result.run.caseId && (
        <p className="text-muted-foreground text-xs">Case {result.run.caseId}</p>
      )}
      {result.run.turns.map((turn, i) => (
        <div key={i} className="space-y-2">
          <PatientBubble message={turn.message} />
          <AgentTurn turn={turn.result} />
          <p className="text-xs">
            Expected {JSON.stringify(turn.expected)}
            {turn.mismatches.length === 0 ? (
              <span className="ml-2 text-green-800">matches</span>
            ) : (
              <span className="ml-2 text-red-800">{turn.mismatches.join('; ')}</span>
            )}
          </p>
        </div>
      ))}
    </div>
  )
}
