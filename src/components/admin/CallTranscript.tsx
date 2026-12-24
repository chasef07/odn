import { formatTimeWithSecondsET, instantOf } from '@/lib/dates'
import type { Transcript } from '@/lib/voice-calls'

const SPEAKERS = {
  agent: { name: 'Ava', side: 'items-end', bubble: 'border-blue-100 bg-blue-50' },
  caller: { name: 'Caller', side: 'items-start', bubble: 'border-gray-200 bg-white' },
}

export function CallTranscript({ turns }: { turns: Transcript }) {
  if (turns.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center">
        <p className="font-medium text-gray-900">No transcript available</p>
        <p className="mt-1 text-sm text-gray-500">No conversation was recorded for this call.</p>
      </div>
    )
  }
  return (
    <ol className="flex flex-col gap-5">
      {turns.map((turn, index) => {
        const speaker = SPEAKERS[turn.speaker]
        return (
          <li key={index} className={`flex flex-col gap-1 ${speaker.side}`}>
            <span className="text-xs font-medium text-gray-700">{speaker.name}</span>
            <p
              className={`max-w-[85%] rounded-2xl border px-4 py-2 text-sm break-words whitespace-pre-wrap text-gray-900 sm:max-w-[70%] ${speaker.bubble}`}
            >
              {turn.text}
            </p>
            <time dateTime={turn.at.toISOString()} className="text-xs text-gray-500">
              {formatTimeWithSecondsET(instantOf(turn.at))}
            </time>
          </li>
        )
      })}
    </ol>
  )
}
