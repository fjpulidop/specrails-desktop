/**
 * A project of a computer as it really is on its disk (its board, its records, its chains, its checkouts), in a folder of the
 * test, and the way to put it in one of the computers of `computers.ts`: for what depends on the files themselves.
 */
import fs from 'fs'
import os from 'os'
import path from 'path'
import { vi } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import type { ProjectRepository } from '../../../project-repositories'
import { writeSpecWorkspace, type SpecWorkspace } from '../../harness/runtime/spec-workspace'
import type { SpecChain } from '../../specs/domain/spec-chain'
import { newIntent, type SpecRecord } from '../../specs/domain/spec-record'
import { mutateStore, resolveTicketStoragePath, type Ticket } from '../../specs/runtime/ticket-store'
import type { ProjectComputers, ProjectFiles } from '../ports'
import { createProjectFiles, type ProjectFilesDeps } from '../runtime/project-files'
import type { RepositoryPair } from '../runtime/repository-match'
import type { MemoryProject, TestComputer } from './computers'

export const AT = '2026-12-22T10:00:00.000Z'

type Message = { type: string; [field: string]: unknown }
export interface Disk {
  name: string; home: string; projectHome: string; tickets: string; project: { id: string; slug: string; name: string; path: string }
  db: DbInstance; desktopDb: DbInstance; repositories: ProjectRepository[]; remotes: Record<string, string | null>; pairs: RepositoryPair[]
  said: Message[]; changed: string[][]; stopped: unknown[]; files: ProjectFiles
  /** What of the project is not in its files; read when it starts. */
  sources?: ProjectFilesDeps['sources']
  /** Which computer it is, and what it says of the Specs it builds. */
  who: () => ProjectComputers; progress: ProjectFilesDeps['progress']
  /** The same computer after closing Specrails. */
  restart(): void
  ticket(id: number, change?: Partial<Ticket>): void
}

/** A computer with the project at another folder, its repositories under other ids, and nothing in it. */
export function disk(scratch: string, name: string, repositories: Array<{ name: string; remote: string | null }> = [{ name: 'shop', remote: 'github.com/acme/shop' }, { name: 'api', remote: null }]): Disk {
  const home = path.join(scratch, name), slug = `shop-${name}`, projectHome = path.join(home, '.specrails', 'projects', slug)
  const folders = repositories.map(repository => path.join(home, 'code', repository.name))
  for (const folder of [projectHome, ...folders]) fs.mkdirSync(folder, { recursive: true })
  const self: Disk = {
    name, home, projectHome, tickets: resolveTicketStoragePath(projectHome), project: { id: `project-${name}`, slug, name: 'Shop', path: folders[0]! },
    db: initDb(':memory:'), desktopDb: initDesktopDb(':memory:'), pairs: [], said: [], changed: [], stopped: [], remotes: Object.fromEntries(repositories.map((repository, at) => [folders[at]!, repository.remote])),
    repositories: repositories.map((repository, at) => ({ id: `repo-${name}-${at + 1}`, projectId: `project-${name}`, name: repository.name, path: folders[at]!, isPrimary: at === 0, kind: 'git', integrationBranch: null, addedAt: AT })),
    files: undefined as unknown as ProjectFiles, who: () => ({ here: () => name, isHere: id => id === name, nameOf: id => id }), progress: undefined,
    restart() {
      const files = createProjectFiles({
        project: () => self.project, projectHome, ticketStorePath: self.tickets, db: self.db, desktopDb: self.desktopDb,
        repositories: () => self.repositories, remoteOf: folder => self.remotes[folder] ?? null,
        pairs: () => self.pairs, savePairs: pairs => { self.pairs = structuredClone(pairs) },
        updateRepository: (id, patch) => {
          if (patch.integrationBranch?.includes(' ')) throw new Error('not a branch')
          self.repositories = self.repositories.map(repository => repository.id !== id ? repository : { ...repository, ...patch, workspacePaths: patch.workspacePaths === undefined ? repository.workspacePaths : patch.workspacePaths?.map(folder => path.resolve(repository.path, folder)) } as ProjectRepository)
        },
        ...(self.sources ? { sources: self.sources } : {}),
        computers: { here: () => self.who().here(), isHere: id => self.who().isHere(id), nameOf: id => self.who().nameOf(id), hasTurn: spec => self.who().hasTurn?.(spec) ?? false, isAtIt: spec => self.who().isAtIt?.(spec) ?? false, isLeaving: () => self.who().isLeaving?.() ?? false, carriesOrders: () => self.who().carriesOrders?.() ?? false }, progress: record => self.progress?.(record) ?? null,
        broadcast: message => { self.said.push(message) }, settingsChanged: keys => { self.changed.push(keys) }, stopChecks: item => { self.stopped.push(item) },
      })
      // What is not injected is found from the home of whoever runs it, and here there are several computers.
      self.files = new Proxy(files, { get: (target, key) => (...given: unknown[]) => { process.env.SPECRAILS_REGISTRY_HOME = home; vi.spyOn(os, 'homedir').mockReturnValue(home); return (target[key as keyof ProjectFiles] as (...all: unknown[]) => unknown)(...given) } })
    },
    ticket(id, change = {}) {
      mutateStore(null, self.tickets, store => {
        store.tickets[id] = { ...store.tickets[id], id, title: `Spec ${id}`, description: 'What it does', status: 'todo', priority: 'medium', labels: ['ui'], assignee: null, prerequisites: [], metadata: {}, created_at: AT, updated_at: AT, created_by: 'person', source: 'manual', ...change } as Ticket
        store.next_id = Math.max(store.next_id, id + 1)
      })
    },
  }
  self.restart()
  process.env.SPECRAILS_REGISTRY_HOME = home
  return self
}
export const record = (id: number, change: Partial<SpecRecord> = {}): SpecRecord => ({
  ...newIntent(id, AT, { title: `Spec ${id}`, conversationId: `mission-${id}` }), state: 'saved', problem: 'Slow checkout', outcome: 'It is fast', savedAt: AT,
  criteria: [{ id: 'C1', text: 'The page answers', kind: 'checkable', accepted: true, proposedBy: 'agent' }], counters: { C: 1, D: 0, A: 0, R: 0, M: 0 }, ...change,
})
export const chain = (id: string, specs: number[], change: Partial<SpecChain> = {}): SpecChain => ({ id, name: 'Checkout', specs, state: 'draft', createdAt: AT, updatedAt: AT, ...change })
/** Its checkout: where it is being built here. */
export const workspaceOf = (on: Disk, id: number, change: Partial<SpecWorkspace> = {}): string => {
  const folder = path.join(on.home, '.specrails', 'worktrees', `spec-${id}`)
  writeSpecWorkspace(on.projectHome, id, { repositories: [{ id: on.repositories[0]!.id, name: 'shop', path: folder, baseSha: 'abc', branch: `spec/${id}` }], createdAt: AT, ...change })
  return folder
}
/** Its project is this one: what the engine reads and writes is on the disk. */
export function putIn(computer: TestComputer, id: string, on: Disk, name = 'Shop', remote: string | null = 'github.com/acme/shop'): void {
  on.who = () => computer.who
  computer.addProject(id, remote)
  computer.projects.set(id, new Proxy(on.files, { get: (target, key) => key === 'name' ? name : key === 'remote' ? remote : target[key as keyof ProjectFiles] }) as unknown as MemoryProject)
}
