import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initDb } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import { projectHomeDir } from '../../../install-config-path'
import { createAgentConversation } from '../../agents/runtime/agent-store'
import { presentIntent } from '../../harness/runtime/intent-service'
import { PERSON } from '../../specs/domain/spec-history'
import { acceptCriteria, applyReaderPass, saveSpec, startBuilding } from '../../specs/domain/spec-record'
import { specRecordDir } from '../../specs/runtime/spec-record-store'
import { changeSpec } from '../../specs/runtime/spec-records'
import { createInboxSources } from '../adapters/http'
import { collectInbox } from '../application'

const NOW = '2026-12-18T10:00:00.000Z'
let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-engine-')); vi.stubEnv('SPECRAILS_REGISTRY_HOME', path.join(root, 'home')) })
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

describe('Specs on rails that wait for something only the person can put right', () => {
  it.each([
    ['claude', 'signin', 'Please run /login', 'claude auth login'],
    // It takes a key: there is nothing to type.
    ['gemini', 'signin', 'API key not valid', undefined],
    ['codex', 'engine', 'spawn codex ENOENT', undefined],
    ['git', 'signin', 'To get started with GitHub CLI, please run: gh auth login', 'gh auth login'],
    ['git', 'signin', "fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'gh auth login'],
    // Another server has its own way to sign in, which nobody knows here.
    ['git', 'signin', "fatal: could not read Username for 'https://git.example': terminal prompts disabled", undefined],
    // Signing in again does not unlock the key it signs with: only what git said tells what to do.
    ['git', 'signin', 'error: gpg failed to sign the data', undefined],
  ] as const)('is asked by one of them, with what to type when there is something: %s, %s, “%s”', (of, why, said, command) => {
    const project = { id: 'p1', slug: 'shop', name: 'Shop', path: path.join(root, 'shop') }, projectHome = projectHomeDir(project.slug)
    fs.mkdirSync(path.join(project.path, '.specrails'), { recursive: true })
    const desktopDb = initDesktopDb(':memory:'), conversationId = createAgentConversation(desktopDb, { provider: 'claude', model: null }).id
    const env = { projectHome, ticketStorePath: path.join(project.path, '.specrails', 'local-tickets.json') }
    const { id } = presentIntent(PERSON, env, { conversationId }, { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'There is an Export button.' }] }, 'person').record
    changeSpec(PERSON, env, id, (record, at) => startBuilding(saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at), 'alone', at, conversationId))
    fs.writeFileSync(path.join(specRecordDir(projectHome, id), 'supervisor.json'), JSON.stringify({ schemaVersion: 1, started: true, turnsSeen: 0, idleTurns: 0, harnessFailures: 0, told: {}, finished: false, log: [], asks: { of, why, said, since: NOW } }))
    const { items } = collectInbox(createInboxSources({ listContexts: () => [{ project, db: initDb(':memory:') }], desktopDb } as never))
    expect(items).toMatchObject([{ kind: 'engine', action: 'retry-engine', title: of, specId: id, detail: said, at: NOW, engine: { of, why } }])
    expect(items[0]!.engine!.command).toBe(command)
  })
})
