import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initDesktopDb, setAgentCloneRoot, type ProjectRow } from '../../../desktop-db'
import type { InternalApi } from '../../../internal-api'
import { createAppWorkspacePort } from '../adapters/app'
import type { RepositoryAccess } from '../../repository-access/application'

let tmp: string
beforeEach(() => { tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-port-'))) })
afterEach(() => { fs.rmSync(tmp, { recursive: true, force: true }) })

function api(handler: (method: string, p: string, body: unknown) => { status: number; body: unknown }): InternalApi & { calls: Array<[string, string, unknown]> } {
  const calls: Array<[string, string, unknown]> = []
  return {
    calls,
    async call(method, p, body) {
      calls.push([method, p, body])
      const res = handler(method, p, body)
      return { ok: res.status < 400, status: res.status, body: res.body }
    },
  }
}

const access = { checkClone: vi.fn(), search: vi.fn() } as unknown as RepositoryAccess

describe('createAppWorkspacePort', () => {
  it('reads the clone folder setting and a folder origin', async () => {
    const db = initDesktopDb(':memory:')
    setAgentCloneRoot(db, '/srv/code')
    const repo = path.join(tmp, 'web')
    fs.mkdirSync(repo)
    execFileSync('git', ['init', '-q', repo])
    execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'git@github.com:acme/checkout-web.git'])
    const port = createAppWorkspacePort({ desktopDb: db, listProjects: () => [], api: api(() => ({ status: 200, body: {} })), access })
    expect(port.cloneRoot()).toBe('/srv/code')
    await expect(port.folder(repo)).resolves.toEqual({ exists: true, isDirectory: true, origin: { owner: 'acme', repo: 'checkout-web' } })
    await expect(port.folder(path.join(tmp, 'missing'))).resolves.toEqual({ exists: false, isDirectory: false, origin: null })
  })

  it('lists registered repositories and project names', () => {
    const project = { id: 'p1', name: 'Checkout', path: '/work/web', repositories: [{ id: 'r1', name: 'web', path: '/work/web', isPrimary: true, kind: 'git' }] } as unknown as ProjectRow
    const port = createAppWorkspacePort({ desktopDb: initDesktopDb(':memory:'), listProjects: () => [project], api: api(() => ({ status: 200, body: {} })), access })
    expect(port.registeredRepositories()).toEqual([{ projectId: 'p1', repositoryId: 'r1', path: '/work/web' }])
    expect(port.projectName('p1')).toBe('Checkout')
    expect(port.projectName('x')).toBeNull()
  })

  it('creates a project and maps repository ids in input order', async () => {
    const web = path.join(tmp, 'web')
    const payments = path.join(tmp, 'payments')
    const client = api((method, p) => {
      if (method === 'POST' && p === '/projects') return { status: 201, body: { project: { id: 'p9' } } }
      return { status: 200, body: { repositories: [{ id: 'B', path: payments }, { id: 'A', path: web }], primaryRepositoryId: 'A' } }
    })
    const port = createAppWorkspacePort({ desktopDb: initDesktopDb(':memory:'), listProjects: () => [], api: client, access })
    await expect(port.createProject({ name: 'Checkout', path: web, repositories: [{ path: payments, name: 'payments' }] })).resolves.toEqual({ projectId: 'p9', repositoryIds: ['A', 'B'] })
    expect(client.calls[0]).toEqual(['POST', '/projects', { path: web, name: 'Checkout', repositories: [{ path: payments, name: 'payments' }] }])
  })

  it('passes the clone id and surfaces route errors', async () => {
    const client = api((_m, _p, body) => (body as { url: string }).url === 'bad' ? { status: 409, body: { error: 'The destination already exists.', code: 'clone_destination_exists' } } : { status: 201, body: { path: '/r/web' } })
    const port = createAppWorkspacePort({ desktopDb: initDesktopDb(':memory:'), listProjects: () => [], api: client, access })
    await expect(port.clone('acme/web', '/r/web', 'abcdefgh-1')).resolves.toBe('/r/web')
    expect(client.calls[0]).toEqual(['POST', '/repositories/clone', { url: 'acme/web', destination: '/r/web', cloneId: 'abcdefgh-1' }])
    await expect(port.clone('bad', '/r/x', null)).rejects.toMatchObject({ code: 'clone_destination_exists', status: 409 })
  })

  it('creates a new repository with a first commit, never over an existing folder', async () => {
    const port = createAppWorkspacePort({ desktopDb: initDesktopDb(':memory:'), listProjects: () => [], api: api(() => ({ status: 200, body: {} })), access })
    const target = path.join(tmp, 'nested', 'my-app')
    await expect(port.createRepository(target, 'my-app')).resolves.toBe(target)
    expect(fs.readFileSync(path.join(target, 'README.md'), 'utf8')).toBe('# my-app\n')
    expect(execFileSync('git', ['-C', target, 'rev-parse', '--abbrev-ref', 'HEAD']).toString().trim()).toBe('main')
    expect(execFileSync('git', ['-C', target, 'log', '--format=%s']).toString().trim()).toBe('Initial commit')
    await expect(port.createRepository(target, 'my-app')).rejects.toMatchObject({ code: 'destination_exists' })
    await expect(port.createRepository('/etc/specrails-test', 'x')).rejects.toMatchObject({ code: 'invalid_destination' })
  })

  it('adds a membership', async () => {
    const port = createAppWorkspacePort({ desktopDb: initDesktopDb(':memory:'), listProjects: () => [], api: api(() => ({ status: 201, body: { repository: { id: 'r7' } } })), access })
    await expect(port.addRepository('p1', { path: '/r/api', name: 'api' })).resolves.toBe('r7')
  })

  it('adds spec repositories, keeping the primary of an unscoped spec', async () => {
    const client = api((method, p) => {
      if (method === 'GET' && p.endsWith('/tickets/4')) return { status: 200, body: { ticket: {} } }
      if (method === 'GET') return { status: 200, body: { repositories: [], primaryRepositoryId: 'primary' } }
      return { status: 200, body: {} }
    })
    const port = createAppWorkspacePort({ desktopDb: initDesktopDb(':memory:'), listProjects: () => [], api: client, access })
    await port.addSpecRepositories('p1', 4, ['new'])
    expect(client.calls.at(-1)).toEqual(['PATCH', '/projects/p1/tickets/4', { repositoryIds: ['primary', 'new'] }])
  })

  it('does not patch a spec that already has the repositories', async () => {
    const client = api(() => ({ status: 200, body: { ticket: { repositoryIds: ['a', 'b'] } } }))
    const port = createAppWorkspacePort({ desktopDb: initDesktopDb(':memory:'), listProjects: () => [], api: client, access })
    await port.addSpecRepositories('p1', 4, ['b'])
    expect(client.calls.map((c) => c[0])).toEqual(['GET'])
  })
})
