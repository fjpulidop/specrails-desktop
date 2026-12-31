/**
 * Which computer this is, as its operating system says it. A home folder copied to another one takes every file along,
 * but not this. Only a hash of it is ever kept.
 */
import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import fs from 'fs'

/** It answers in a few milliseconds. The app is starting: it does not wait for one that does not. */
const TIMEOUT_MS = 2_000

export interface MachineSource { platform: NodeJS.Platform; run(command: string, args: string[]): string; readText(file: string): string }
const thisOne: MachineSource = {
  platform: process.platform,
  run: (command, args) => execFileSync(command, args, { encoding: 'utf8', timeout: TIMEOUT_MS, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }),
  readText: file => fs.readFileSync(file, 'utf8'),
}

function ask({ platform, run, readText }: MachineSource): string | undefined {
  // By their whole path: whatever comes first in PATH does not say who this computer is.
  if (platform === 'darwin') return /"IOPlatformUUID" = "([0-9a-f-]{36})"/i.exec(run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']))?.[1]
  if (platform === 'win32') return /\bMachineGuid\s+REG_SZ\s+\{?([0-9a-f-]{36})\b/i.exec(run(`${process.env.SystemRoot || 'C:\\Windows'}\\System32\\reg.exe`, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64']))?.[1]
  // While it is being installed it says `uninitialized`; in a container it may be empty.
  if (platform === 'linux') return /^[0-9a-f]{32}$/i.exec(readText('/etc/machine-id').trim())?.[0]
  return undefined
}

/** Null when it cannot be known. */
export function readMachineId(source: MachineSource = thisOne): string | null {
  try {
    const id = ask(source)
    return id ? createHash('sha256').update(`specrails-cloud/1 machine ${id.toLowerCase()}`).digest('base64url') : null
  } catch { return null }
}
