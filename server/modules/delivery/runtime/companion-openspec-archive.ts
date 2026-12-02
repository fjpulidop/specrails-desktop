/**
 * Archives a multi-repository Intent's other-repository OpenSpec change when its
 * leg of the delivery succeeds, so every repository's pull request carries an
 * archived change (the primary repository's is archived by Core's pipeline).
 */
import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import { bundledLoopShellInvocation } from '../../loops/runtime/loop-shell-invocation'
import { OPENSPEC_NPX_SPEC } from '../../../openspec-shim'

const CHANGE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const TIMEOUT_MS = 120_000

function run(binary: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { cwd, timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, CI: '1' } }, (err, _stdout, stderr) => {
      if (!err) return resolve()
      const detail = String(stderr || err.message).trim().split('\n').slice(-3).join(' ')
      reject(new Error(detail || 'openspec archive failed'))
    })
  })
}

/** `openspec archive <change> -y` in `worktreePath`; resolves once the change is no longer active. */
export async function archiveCompanionOpenSpecChange(worktreePath: string, change: string): Promise<void> {
  if (!CHANGE.test(change) || change === 'archive') throw new Error(`Invalid OpenSpec change name: ${change}`)
  const active = path.join(worktreePath, 'openspec', 'changes', change)
  if (!fs.existsSync(active)) return
  const invocation = bundledLoopShellInvocation(`openspec archive ${change} -y`)
  if (invocation) await run(invocation.binary, invocation.args, worktreePath)
  else await run(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['-y', OPENSPEC_NPX_SPEC, 'archive', change, '-y'], worktreePath)
  if (fs.existsSync(active)) throw new Error(`OpenSpec change ${change} is still active after archiving`)
}
