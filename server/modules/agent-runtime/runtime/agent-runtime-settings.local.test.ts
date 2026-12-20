// Provider connections: what an OpenAI-compatible connection may carry, the
// reserved CLI ids, and that nothing refused is ever echoed or saved.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { register, _clearForTests } from '../../../providers/registry'
import { claudeAdapter } from '../../../providers/claude-adapter'
import { syncLocalAdapters } from '../../../providers/local-adapter-registry'
import { validateRuntimeProviders, saveRuntimeProviders, loadRuntimeProviders, runtimeProvidersPath } from './agent-runtime-settings'

const cli = { id: 'claude', kind: 'cli' as const, cli: 'claude' as const }
const local = { id: 'local', kind: 'openai-compatible' as const, baseUrl: 'http://127.0.0.1:8080/v1', apiKeyEnv: 'LOCAL_KEY' }
const rich = { ...local, label: 'LAN box', defaultModel: 'qwen3.5-9b:latest', rates: { inputPer1M: 0.1, outputPer1M: 0.4 }, supportsReasoningEffort: true }

describe('provider connections', () => {
  let dir: string
  beforeEach(() => {
    _clearForTests(); register(claudeAdapter)
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-providers-'))
    vi.spyOn(os, 'homedir').mockReturnValue(dir)
    vi.stubEnv('SPECRAILS_REGISTRY_HOME', dir)
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }); _clearForTests() })

  it('are the four CLI providers until a person saves a list, and nothing is written by reading', () => {
    expect(loadRuntimeProviders()).toEqual(['claude', 'codex', 'gemini', 'kimi'].map((id) => ({ id, kind: 'cli', cli: id })))
    expect(fs.existsSync(runtimeProvidersPath())).toBe(false)
  })

  it('accept label, default model, rates and reasoning effort, and round-trip them through save and load', () => {
    expect(validateRuntimeProviders([cli, rich])).toEqual([cli, rich])
    saveRuntimeProviders([cli, rich])
    expect(loadRuntimeProviders()).toEqual([cli, rich])
    // A file without them loads unchanged.
    saveRuntimeProviders([cli, local])
    expect(loadRuntimeProviders()).toEqual([cli, local])
    // What is returned is never the caller's own object.
    const input = [cli, { ...rich }]
    const validated = validateRuntimeProviders(input)
    ;(validated[1] as typeof rich).label = 'changed'
    expect(input[1].label).toBe('LAN box')
  })

  it.each([
    ['label too long', { label: 'x'.repeat(65) }, '/providers/1/label'],
    ['blank label', { label: '   ' }, '/providers/1/label'],
    ['label type', { label: 5 }, '/providers/1/label'],
    ['defaultModel leading dash', { defaultModel: '-m' }, '/providers/1/defaultModel'],
    ['defaultModel control char', { defaultModel: 'a\nb' }, '/providers/1/defaultModel'],
    ['defaultModel too long', { defaultModel: 'm'.repeat(257) }, '/providers/1/defaultModel'],
    ['rates negative', { rates: { inputPer1M: -1, outputPer1M: 0 } }, '/providers/1/rates/inputPer1M'],
    ['rates NaN', { rates: { inputPer1M: 0, outputPer1M: Number.NaN } }, '/providers/1/rates/outputPer1M'],
    ['rates missing key', { rates: { inputPer1M: 1 } }, '/providers/1/rates/outputPer1M'],
    ['rates extra key', { rates: { inputPer1M: 1, outputPer1M: 1, x: 1 } }, '/providers/1/rates'],
    ['rates array', { rates: [1, 2] }, '/providers/1/rates'],
    ['effort flag type', { supportsReasoningEffort: 'yes' }, '/providers/1/supportsReasoningEffort'],
    ['unknown agent loop', { agentLoop: 'turbo' }, '/providers/1/agentLoop'],
    ['context window too small', { contextWindowTokens: 100 }, '/providers/1/contextWindowTokens'],
    ['fractional context window', { contextWindowTokens: 1.5 }, '/providers/1/contextWindowTokens'],
    ['output limit too small', { maxOutputTokens: 512 }, '/providers/1/maxOutputTokens'],
    ['output limit as text', { maxOutputTokens: '8192' }, '/providers/1/maxOutputTokens'],
    ['environment variable that is not a name', { apiKeyEnv: 'not a name' }, '/providers/1/apiKeyEnv'],
    ['unknown field', { nickname: 'box' }, 'unknown field "nickname"'],
  ])('refuse %s', (_label, patch, at) => {
    expect(() => validateRuntimeProviders([cli, { ...local, ...patch }])).toThrow(at)
  })

  it('accept the loop and window fields of an engine', () => {
    const engine = { ...local, agentLoop: 'free' as const, contextWindowTokens: 65536, maxOutputTokens: 12288 }
    expect(validateRuntimeProviders([cli, engine])).toEqual([cli, engine])
  })

  it.each([
    ['nothing', undefined],
    ['an empty list', []],
    ['something that is not a list', { providers: [cli] }],
  ])('refuse %s: at least one connection is required', (_label, input) => {
    expect(() => validateRuntimeProviders(input)).toThrow('At least one provider connection is required')
  })

  it.each([
    ['an entry that is not an object', ['claude'], '/providers/0'],
    ['an id with a space', [{ ...cli, id: 'my claude' }], '/providers/0/id'],
    ['an unknown kind', [{ id: 'x', kind: 'http' }], '/providers/0/kind'],
    ['an unknown CLI', [{ id: 'x', kind: 'cli', cli: 'other' }], '/providers/0/cli'],
    ['a CLI connection with an endpoint', [{ ...cli, baseUrl: 'http://h/v1' }], 'unknown field "baseUrl"'],
    ['two connections with one id', [cli, cli], 'Provider IDs must be unique'],
  ])('refuse %s', (_label, input, message) => {
    expect(() => validateRuntimeProviders(input)).toThrow(message)
  })

  it.each([
    ['credentials in the URL', 'https://user:sensitive-submitted-value@host/v1'],
    ['a query', 'https://host/v1?key=sensitive-submitted-value'],
    ['a fragment', 'https://host/v1#sensitive-submitted-value'],
    ['no host', 'http://'],
    ['another scheme', 'ftp://host/sensitive-submitted-value'],
    ['a NUL', 'http://host/\0sensitive-submitted-value'],
  ])('refuse an endpoint with %s without echoing it, and save nothing', (_label, baseUrl) => {
    let message = ''
    try { saveRuntimeProviders([cli, { ...local, baseUrl }]) } catch (error) { message = (error as Error).message }
    expect(message).toContain('Provider')
    expect(message).not.toContain('sensitive-submitted-value')
    expect(fs.existsSync(runtimeProvidersPath())).toBe(false)
  })

  it('refuse a connection id equal to a registered CLI adapter id, naming it', () => {
    expect(() => validateRuntimeProviders([{ ...local, id: 'claude' }])).toThrow("Provider id 'claude' is reserved for the claude CLI adapter")
    // A previously registered LOCAL adapter under the same id is fine (re-save).
    syncLocalAdapters([local])
    expect(validateRuntimeProviders([cli, local])).toHaveLength(2)
  })

  it('zero rates are legal (a free endpoint is honest, not a guess)', () => {
    expect(validateRuntimeProviders([cli, { ...local, rates: { inputPer1M: 0, outputPer1M: 0 } }])[1]).toMatchObject({ rates: { inputPer1M: 0, outputPer1M: 0 } })
  })

  it('a saved file that is no longer valid is an error, never the default list', () => {
    fs.mkdirSync(path.dirname(runtimeProvidersPath()), { recursive: true })
    fs.writeFileSync(runtimeProvidersPath(), JSON.stringify([{ ...local, baseUrl: 'https://user:sensitive-submitted-value@host/v1' }]))
    let message = ''
    try { loadRuntimeProviders() } catch (error) { message = (error as Error).message }
    expect(message).toContain('Provider URLs must use HTTP(S)')
    expect(message).not.toContain('sensitive-submitted-value')
  })
})
