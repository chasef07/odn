const BOLD = /\*\*(.+?)\*\*/g

export function plainEmailText(text: string): string {
  return text.replace(BOLD, '$1')
}
