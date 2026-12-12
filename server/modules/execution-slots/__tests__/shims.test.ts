import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SHIM_MARKER, posixCommandShim, posixWrapper, shQuote, shimFileName, windowsCommandShim, windowsWrapper, wrapperFileName } from '../shims'

describe('shim text', () => {
  it('runs Core\'s slot command with the bundled Node, pinned to Desktop\'s store', () => {
    const text = posixWrapper({ node: '/Apps/Spec rails/node', coreBin: '/core/bin/specrails-core.mjs', root: '/h/.specrails/execution-slots' })
    expect(text.startsWith('#!/bin/sh\n')).toBe(true)
    expect(text).toContain(SHIM_MARKER)
    expect(text).toContain(': "${SPECRAILS_SLOTS_ROOT:=/h/.specrails/execution-slots}"')
    expect(text).toContain(`exec '/Apps/Spec rails/node' '/core/bin/specrails-core.mjs' slot "$@"`)
    const cmd = windowsWrapper({ node: 'C:\\Specrails\\node.exe', coreBin: 'C:\\core\\bin\\specrails-core.mjs', root: 'C:\\h\\slots' })
    expect(cmd).toContain('"C:\\Specrails\\node.exe" "C:\\core\\bin\\specrails-core.mjs" slot %*')
    expect(cmd).toContain('if not defined SPECRAILS_SLOTS_ROOT set "SPECRAILS_SLOTS_ROOT=C:\\h\\slots"')
    expect(cmd.includes('\r\n')).toBe(true)
  })

  it('names files per platform and quotes words for sh', () => {
    expect(shimFileName('tool', 'win32')).toBe('tool.cmd')
    expect(shimFileName('tool', 'linux')).toBe('tool')
    expect(wrapperFileName('win32')).toBe('sr-slot.cmd')
    expect(shQuote("it's")).toBe(`'it'\\''s'`)
  })

  it('skips Specrails\' own shim directories when it resolves the real binary (Windows)', () => {
    const cmd = windowsCommandShim({ command: 'tool', classes: ['heavy'], wrapper: 'C:\\h\\bin\\sr-slot.cmd', binDir: 'C:\\h\\bin', projectBinDir: 'C:\\h\\bin\\projects\\web' })
    expect(cmd).toContain('if /I "%SR_DIR%"=="%SR_BIN%" exit /b 0')
    expect(cmd).toContain('if /I "%SR_DIR%"=="%SR_SHIMS%" exit /b 0')
    expect(cmd).toContain('call "C:\\h\\bin\\sr-slot.cmd" run heavy -- "%SR_REAL%" %*')
  })
})

// The POSIX shim, executed: PATH lists this project's shim directory, another
// project's, the wrapper's directory and finally the real tool. The shim must
// find the real tool (never itself or a sibling shim) and hand it to sr-slot.
describe.skipIf(process.platform === 'win32')('POSIX command shim (executed)', () => {
  let root: string
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'slots-shim-')) })
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

  function setup() {
    const binDir = path.join(root, 'home', '.specrails', 'bin')
    const shimDir = path.join(binDir, 'projects', 'web')
    const otherShimDir = path.join(binDir, 'projects', 'api')
    const realDir = path.join(root, 'tools')
    for (const dir of [shimDir, otherShimDir, realDir]) fs.mkdirSync(dir, { recursive: true })
    const wrapper = path.join(binDir, 'sr-slot')
    // A stand-in wrapper that prints how it was called.
    fs.writeFileSync(wrapper, '#!/bin/sh\nprintf "%s|" "$@"\n', { mode: 0o755 })
    const shim = posixCommandShim({ command: 'heavy-tool', classes: ['heavy', 'gpu'], wrapper, binDir })
    fs.writeFileSync(path.join(shimDir, 'heavy-tool'), shim, { mode: 0o755 })
    fs.writeFileSync(path.join(otherShimDir, 'heavy-tool'), shim, { mode: 0o755 })
    return { binDir, shimDir, otherShimDir, realDir, wrapper }
  }

  const run = (shim: string, PATH: string, env: Record<string, string> = {}) =>
    spawnSync(shim, ['all', 'the tests'], { env: { PATH, ...env }, encoding: 'utf8' })

  it('resolves the real binary past every Specrails shim directory and runs it through sr-slot', () => {
    const { binDir, shimDir, otherShimDir, realDir } = setup()
    fs.writeFileSync(path.join(realDir, 'heavy-tool'), '#!/bin/sh\necho real\n', { mode: 0o755 })
    const result = run(path.join(shimDir, 'heavy-tool'), [shimDir, otherShimDir, binDir, `${shimDir}/`, '/usr/bin', '/bin', realDir].join(':'), { SPECRAILS_SLOT_LABEL: 'Web · run 7' })
    expect(result.status).toBe(0)
    expect(result.stdout.split('|').filter(Boolean)).toEqual(['run', 'heavy,gpu', '--label', 'Web · run 7: heavy-tool all the tests', '--', path.join(realDir, 'heavy-tool'), 'all', 'the tests'])
    // Without a holder label the command line is the label.
    const bare = run(path.join(shimDir, 'heavy-tool'), [shimDir, binDir, realDir].join(':'))
    expect(bare.stdout.split('|')[3]).toBe('heavy-tool all the tests')
  })

  it('fails like a missing command (127) when only shims are on PATH', () => {
    const { binDir, shimDir, otherShimDir } = setup()
    const result = run(path.join(shimDir, 'heavy-tool'), [shimDir, otherShimDir, binDir].join(':'))
    expect(result.status).toBe(127)
    expect(result.stderr).toContain('heavy-tool: command not found')
  })

  it('does not expand globs found in PATH entries', () => {
    const { binDir, shimDir, realDir } = setup()
    fs.writeFileSync(path.join(realDir, 'heavy-tool'), '#!/bin/sh\n', { mode: 0o755 })
    const result = run(path.join(shimDir, 'heavy-tool'), [shimDir, binDir, path.join(root, '*'), realDir].join(':'))
    expect(result.status).toBe(0)
    expect(result.stdout).toContain(`${path.join(realDir, 'heavy-tool')}|`)
  })
})
