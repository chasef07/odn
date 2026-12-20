export const AGENT_SENDER = 'OnlineDoctorNote Support'
export const TEAM_SENDER = 'Jason (OnlineDoctorNote)'
export const RECORDED_SENDER = 'OnlineDoctorNote (recorded by the playground, not sent)'
const AUTOMATED_SENDERS = [AGENT_SENDER, RECORDED_SENDER]

export function isTeamSender(from: string): boolean {
  return !AUTOMATED_SENDERS.includes(from)
}
