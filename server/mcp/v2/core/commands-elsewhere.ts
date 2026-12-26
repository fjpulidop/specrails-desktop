/** Commands that were written on another computer or a phone, as the tools show them, and who may accept them on this one. */
import { commandLine } from '../../../modules/accepted-commands/domain/command-line'
import { variablesShown, type ChecksFrom } from '../../../modules/accepted-commands/runtime/project-commands'
import { V2ToolError, type ResultMeta } from './envelope'
import { api } from './loopback'
import type { V2CallContext } from './registry'
import { asRecord, type Row } from './text'
import { untrusted } from './untrusted'

/** Who wrote them, in words. */
export function writtenBy(ctx: V2CallContext, from: unknown): string {
  const { phone, computer } = asRecord(from)
  return phone === true ? ctx.v2.t('cloud.word.from_phone') : typeof computer === 'string' && computer ? computer : ctx.v2.t('cloud.word.from_other')
}
/** Every one of them, whole: whoever says yes reads all that will run, with the values of its variables when `from` wrote them too. */
export const commandLines = (commands: readonly Row[], from?: unknown): string => commands.map(item => commandLine({
  command: String(item.command), args: Array.isArray(item.args) ? item.args.map(String) : [], ...(typeof item.cwd === 'string' ? { cwd: item.cwd } : {}), env: Array.isArray(item.env) ? item.env.map(String) : variablesShown(asRecord(item.env) as Record<string, string>, asRecord(from) as ChecksFrom),
})).join(' · ') || '-'
/** Only the person accepts them, and with the computer that runs them: never from a phone, nor the agent of a mission. */
export function acceptingHere(ctx: V2CallContext): void {
  if (ctx.firstPartyAgent === true || ctx.sessionState?.companion === true) throw new V2ToolError('unauthorized', ctx.v2.t('settings.error.accept_here'))
}
/** What launching a Spec or a chain would run that was written elsewhere and nobody accepted here. */
export const commandsAt = async (ctx: V2CallContext, path: string): Promise<Row[]> => { const { commands } = await api(ctx, 'GET', path); return Array.isArray(commands) ? commands.map(asRecord) : [] }
/** The same once it is launched: that is done, whatever can be known of these. */
export const leftOut = (ctx: V2CallContext, path: string): Promise<Row[]> => commandsAt(ctx, path).catch(() => [])
/** What a launch says of them: it goes on with what was accepted before. */
export const leftWaiting = (ctx: V2CallContext, commands: Row[]): Pick<ResultMeta, 'warnings' | 'untrusted'> => commands.length ? { warnings: [ctx.v2.t('specs.summary.launched_without', { count: String(commands.length) })], untrusted: untrusted('/data/notAccepted') } : {}
