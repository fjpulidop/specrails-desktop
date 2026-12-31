/**
 * How long Codex waits for a tool of Specrails before it takes the call for lost. The server that a mission's
 * session brings has the name of the one `connect` writes in the person's own settings, and what the session does
 * not say itself is taken from there: the limit is one of those things.
 */
import fs from 'fs'
import { readCodexEntry } from './client-config'
import { configPathFor, defaultConnectEnv, type ConnectEnv } from './connect'

/** What Codex waits when nothing says otherwise. */
const CODEX_DEFAULT_LIMIT_MS = 300_000

/** `workingDir`: where the session works, whose own settings count as well. The shortest one is taken. */
export function codexToolLimitMs(workingDir?: string, cenv: ConnectEnv = defaultConnectEnv()): number {
  const files = [configPathFor('codex', 'user', cenv), ...(workingDir ? [configPathFor('codex', 'project', cenv, workingDir)] : [])]
  const limits = files.flatMap(file => {
    let text: string
    try { text = fs.readFileSync(file, 'utf8') } catch { return [] }
    const read = readCodexEntry(text), seconds = read.state === 'present' ? read.entry.toolTimeoutSec : undefined
    return seconds !== undefined && seconds > 0 ? [seconds * 1000] : []
  })
  return Math.min(CODEX_DEFAULT_LIMIT_MS, ...limits)
}
