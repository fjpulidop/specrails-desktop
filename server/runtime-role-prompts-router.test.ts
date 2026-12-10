import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import express from 'express'
import request from 'supertest'
import os from 'node:os'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerRuntimeRolePromptRoutes } from './runtime-role-prompts-router'
import { loadRuntimeRoleOverrides, roleDefinitionHash } from './modules/agent-runtime/runtime/agent-runtime-settings'
const defaults = { architect: 'Plan', developer: 'Implement', reviewer: 'Review' }
vi.mock('./modules/agent-runtime/runtime/agent-runtime-loader', () => ({ loadCoreAgentRuntime: async () => ({ rolePromptDefaults: () => defaults }) }))
let root: string
let app: express.Express
beforeEach(() => {
  root = mkdtempSync(join(os.tmpdir(), 'role-prompts-'))
  vi.spyOn(os, 'homedir').mockReturnValue(root)
  // The suite's hermetic home is shared by the file: give every test its own.
  vi.stubEnv('SPECRAILS_REGISTRY_HOME', root)
  app = express(); app.use(express.json()); const router = express.Router(); registerRuntimeRolePromptRoutes(router); app.use('/api', router)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); rmSync(root, { recursive: true, force: true }) })
const limits = { maxChars: 20000, replacementMinChars: 200 }
const builtin = (role: keyof typeof defaults) => ({ source: 'built-in', hash: roleDefinitionHash(defaults[role]), chars: defaults[role].length })
const replacement = `## Your task: review\n\n${'Judge the change against every acceptance criterion. '.repeat(6)}`
it('returns actual defaults, persists overrides and resets one role independently', async () => {
  expect((await request(app).get('/api/runtime-role-prompts')).body).toEqual({ defaults, overrides: {}, effective: { architect: builtin('architect'), developer: builtin('developer'), reviewer: builtin('reviewer') }, limits })
  await request(app).put('/api/runtime-role-prompts').send({ overrides: { architect: 'My plan', reviewer: 'My review' } }).expect(200)
  // A bare string is an addition to the built-in definition.
  expect((await request(app).get('/api/runtime-role-prompts')).body.overrides).toEqual({ architect: { mode: 'append', text: 'My plan' }, reviewer: { mode: 'append', text: 'My review' } })
  await request(app).put('/api/runtime-role-prompts').send({ overrides: { reviewer: 'My review' } }).expect(200)
  expect(loadRuntimeRoleOverrides()).toEqual({ reviewer: { mode: 'append', text: 'My review' } })
  // The fixer stance is a fourth editable definition.
  await request(app).put('/api/runtime-role-prompts').send({ overrides: { fixer: 'Repair only' } }).expect(200)
  expect(loadRuntimeRoleOverrides()).toEqual({ fixer: { mode: 'append', text: 'Repair only' } })
})
it('says per role where the effective definition comes from, before any launch', async () => {
  const saved = await request(app).put('/api/runtime-role-prompts').send({ overrides: { architect: 'pollution-test string, 29ch', reviewer: { mode: 'replace', text: replacement } } }).expect(200)
  const joined = `Plan\n\n## Additional instructions\n\npollution-test string, 29ch`
  const expected = {
    architect: { source: 'global', mode: 'append', hash: roleDefinitionHash(joined), chars: joined.length },
    developer: builtin('developer'),
    reviewer: { source: 'global', mode: 'replace', hash: roleDefinitionHash(replacement), chars: replacement.length },
  }
  expect(saved.body.effective).toEqual(expected)
  const read = (await request(app).get('/api/runtime-role-prompts')).body
  expect(read.effective).toEqual(expected)
  expect(read.overrides).toEqual({ architect: { mode: 'append', text: 'pollution-test string, 29ch' }, reviewer: { mode: 'replace', text: replacement } })
  // The built-in text is still what the override sits on.
  expect(read.defaults).toEqual(defaults)
})
it('refuses a full replacement that is not a plausible definition and keeps the saved data', async () => {
  await request(app).put('/api/runtime-role-prompts').send({ overrides: { developer: 'Keep this' } }).expect(200)
  const refused = await request(app).put('/api/runtime-role-prompts').send({ overrides: { architect: { mode: 'replace', text: 'pollution-test string, 29ch' } } }).expect(400)
  expect(refused.body.message).toMatch(/full replacement of the architect definition needs at least 200 characters.*mode "append"/)
  expect(loadRuntimeRoleOverrides()).toEqual({ developer: { mode: 'append', text: 'Keep this' } })
})
it('reads a file written by an earlier build as additions and flags a hand-edited implausible replacement', async () => {
  mkdirSync(join(root, '.specrails'), { recursive: true })
  writeFileSync(join(root, '.specrails', 'runtime-role-prompts.json'), JSON.stringify({ architect: 'pollution-test string, 29ch', developer: { mode: 'replace', text: 'tiny' } }))
  const read = (await request(app).get('/api/runtime-role-prompts')).body
  expect(read.overrides).toEqual({ architect: { mode: 'append', text: 'pollution-test string, 29ch' }, developer: { mode: 'replace', text: 'tiny' } })
  expect(read.effective.architect).toMatchObject({ source: 'global', mode: 'append' })
  expect(read.effective.developer).toMatchObject({ source: 'global', mode: 'append', flag: 'implausible-replacement' })
})
it('stays readable and fixable when a definition saved by an earlier build cannot be an addition', async () => {
  // Earlier builds stored a whole replacement as a bare string of up to 20 000 characters.
  const legacy = `## My reviewer\n\n${'Judge every criterion. '.repeat(868)}`
  expect(legacy.length).toBeGreaterThan(19_970)
  mkdirSync(join(root, '.specrails'), { recursive: true })
  writeFileSync(join(root, '.specrails', 'runtime-role-prompts.json'), JSON.stringify({ reviewer: legacy, developer: 'Small commits' }))
  const read = await request(app).get('/api/runtime-role-prompts').expect(200)
  expect(read.body.overrides.reviewer).toEqual({ mode: 'append', text: legacy })
  expect(read.body.effective.reviewer).toEqual({ source: 'global', mode: 'replace', hash: roleDefinitionHash(legacy), chars: legacy.length, flag: 'oversized-addition' })
  expect(read.body.effective.developer).toMatchObject({ source: 'global', mode: 'append' })
  // Saving it again unchanged is still refused (it does not fit as an addition) ...
  await request(app).put('/api/runtime-role-prompts').send({ overrides: { reviewer: legacy } }).expect(400)
  // ... and it can be made explicit or removed.
  await request(app).put('/api/runtime-role-prompts').send({ overrides: { reviewer: { mode: 'replace', text: legacy } } }).expect(200)
  await request(app).put('/api/runtime-role-prompts').send({ overrides: {} }).expect(200)
  expect(loadRuntimeRoleOverrides()).toEqual({})
})
it.each([null, [], { alien: 'x' }, { developer: ' ' }, { developer: 'x'.repeat(20001) }, { developer: 'x\0y' }, { developer: { mode: 'merge', text: 'x' } }, { developer: { mode: 'replace', text: 'short' } }])('rejects invalid prompts without replacing saved data (%j)', async overrides => {
  await request(app).put('/api/runtime-role-prompts').send({ overrides: { developer: 'Keep this' } }).expect(200)
  await request(app).put('/api/runtime-role-prompts').send({ overrides }).expect(400)
  expect(loadRuntimeRoleOverrides()).toEqual({ developer: { mode: 'append', text: 'Keep this' } })
})
