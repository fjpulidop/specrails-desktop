/**
 * What of a command is accepted: its program, its arguments, the folder it runs in and the names of its variables. What it
 * is called and how long it may take change nothing of what it does, and the values of its variables never leave their
 * computer. Pure.
 */
import { createHash } from 'crypto'

export interface RunnableCommand { command: string; args: readonly string[]; cwd?: string; env?: readonly string[] | Readonly<Record<string, string>> }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string')

export function commandHash({ command, args, cwd, env }: RunnableCommand): string {
  const names = [...new Set<string>(Array.isArray(env) ? env : Object.keys(env ?? {}))].sort()
  return createHash('sha256').update(JSON.stringify([command, args, cwd === '.' ? '' : cwd ?? '', names])).digest('hex')
}

/** Undefined when it is not one that could be run. */
function runnable(value: unknown): RunnableCommand | undefined {
  if (!isObject(value)) return undefined
  const { command, args, cwd, env } = value
  if (typeof command !== 'string' || !isTexts(args) || (cwd !== undefined && typeof cwd !== 'string') || (env !== undefined && !isTexts(env) && !isObject(env))) return undefined
  return { command, args, ...(cwd === undefined ? {} : { cwd }), ...(env === undefined ? {} : { env: env as string[] }) }
}
/** The commands of the proofs of a Spec that still count: those of a criterion that was retired never run. A proof has no variables. */
export function proofCommandsOf(record: unknown): RunnableCommand[] {
  const { criteria, proofs } = isObject(record) ? record : {}, active = new Set((Array.isArray(criteria) ? criteria : []).flatMap(item => isObject(item) && !item.retiredBy ? [item.id] : []))
  return (Array.isArray(proofs) ? proofs : []).flatMap(proof => {
    const { env: _env, ...command } = (isObject(proof) && active.has(proof.criterionId) && runnable(proof.command)) || {} as RunnableCommand
    return command.command === undefined ? [] : [command]
  })
}

/**
 * Everything that building these Specs would run, from their documents as they travel: `settings` is what the project has
 * set, with its checks, and `specs` the document of the Spec, or of every one of the chain. Whoever asks another of their
 * computers to build sends these with it.
 */
export function commandHashes({ settings, specs = [] }: { settings?: unknown; specs?: readonly unknown[] }): string[] {
  const checks = isObject(settings) && isObject(settings.checks) ? settings.checks : {}
  const commands = [...[checks.verification, checks.setup].flatMap(list => Array.isArray(list) ? list.flatMap(item => runnable(item) ?? []) : []), ...specs.flatMap(spec => isObject(spec) ? proofCommandsOf(spec.record) : [])]
  return [...new Set(commands.map(commandHash))].sort()
}
