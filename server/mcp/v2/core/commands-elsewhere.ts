/** Commands that were written on another computer or a phone, as the tools show them, and who may accept them on this one. */
import { commandLine } from '../../../modules/accepted-commands/domain/command-line'
import { V2ToolError } from './envelope'
import type { V2CallContext } from './registry'
import { asRecord, type Row } from './text'

/** Who wrote them, in words. */
export function writtenBy(ctx: V2CallContext, from: unknown): string {
  const { phone, computer } = asRecord(from)
  return phone === true ? ctx.v2.t('cloud.word.from_phone') : typeof computer === 'string' && computer ? computer : ctx.v2.t('cloud.word.from_other')
}
/** Every one of them, whole: whoever says yes reads all that will run. */
export const commandLines = (commands: readonly Row[]): string => commands.map(item => commandLine({
  command: String(item.command), args: Array.isArray(item.args) ? item.args.map(String) : [], ...(typeof item.cwd === 'string' ? { cwd: item.cwd } : {}), env: Array.isArray(item.env) ? item.env.map(String) : Object.keys(asRecord(item.env)),
})).join(' · ') || '-'
/** Only the person accepts them, and with the computer that runs them: never from a phone, nor the agent of a mission. */
export function acceptingHere(ctx: V2CallContext): void {
  if (ctx.firstPartyAgent === true || ctx.sessionState?.companion === true) throw new V2ToolError('unauthorized', ctx.v2.t('settings.error.accept_here'))
}
