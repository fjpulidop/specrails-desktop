import { describe, expect, it, vi } from 'vitest'
import { readMachineId, type MachineSource } from './machine-id'

const id = 'A1B2C3D4-0000-4000-8000-1234567890AB'
const says = (platform: NodeJS.Platform, answer: string | (() => string)) => {
  const give = (): string => typeof answer === 'string' ? answer : answer()
  return { platform, run: vi.fn<MachineSource['run']>(give), readText: vi.fn<MachineSource['readText']>(give) }
}
const mac = (uuid: string): string => `+-o Mac15,3  <class IOPlatformExpertDevice, id 0x100000258, registered>\n    {\n      "IOPlatformSerialNumber" = "SERIAL"\n      "IOPlatformUUID" = "${uuid}"\n    }\n`
const windows = (guid: string): string => `\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Cryptography\r\n    MachineGuid    REG_SZ    ${guid}\r\n\r\n`

describe('which computer this is', () => {
  it('is what each system says, never as it says it', () => {
    const answers = [says('darwin', mac(id)), says('win32', windows(id.toLowerCase())), says('linux', `${id.replaceAll('-', '').toLowerCase()}\n`)]
    const read = answers.map(readMachineId)
    for (const hash of read) expect(hash).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(read[0]).toBe(read[1])
    expect(readMachineId(says('darwin', mac(id.toLowerCase())))).toBe(read[0])
    expect(readMachineId(says('darwin', mac(id.replace('A1', 'A2'))))).not.toBe(read[0])
    // By their own place, not by what is first in PATH.
    expect(answers[0]!.run.mock.calls[0]![0]).toBe('/usr/sbin/ioreg')
    expect(answers[1]!.run.mock.calls[0]![0]).toMatch(/\\System32\\reg\.exe$/)
    expect(answers[2]!.readText).toHaveBeenCalledWith('/etc/machine-id')
    expect(answers[2]!.run).not.toHaveBeenCalled()
  })

  it('is not known when it does not answer, or answers something else', () => {
    const fails = (): string => { throw new Error('ETIMEDOUT') }
    for (const platform of ['darwin', 'win32', 'linux', 'freebsd'] as const) for (const answer of [fails, '', 'uninitialized\n', '0123']) expect(readMachineId(says(platform, answer))).toBeNull()
  })

  it('is the same every time on this one', () => {
    expect(readMachineId()).toBe(readMachineId())
    if (process.platform === 'darwin') expect(readMachineId()).not.toBeNull()
  })
})
