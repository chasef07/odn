export function wroteSinceText(times: number): string {
  return `The patient wrote ${times} more ${times === 1 ? 'time' : 'times'} after asking for this refund. Read the newest message first: they may have changed their mind.`
}
