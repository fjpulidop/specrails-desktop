import { execFileSync } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { browseToolDir } from './run-browse-tool'
import { isPageDriver, pageDriverFor } from './page-driver'
import { PAGE_DRIVER_SOURCE } from '../tool/page-driver.generated'

const made: string[] = []
afterEach(() => { for (const folder of made.splice(0)) fs.rmSync(folder, { recursive: true, force: true }) })
const folder = (name: string): string => { const at = fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`)); made.push(at); return at }
/** A project with these files, tracked by Git. */
function project(files: Record<string, string>): string {
  const at = folder('page-driver-project')
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(at, name)), { recursive: true }); fs.writeFileSync(path.join(at, name), text) }
  execFileSync('git', ['init', '-q'], { cwd: at }); execFileSync('git', ['add', '.'], { cwd: at })
  return at
}
const PAGE = '<!doctype html><title>Shop</title>'

describe('the page driver for a project whose tests open no page', () => {
  it('is offered from the folder of Specrails, and nothing is written in the project', () => {
    const home = folder('page-driver-home'), at = project({ 'package.json': '{"scripts":{"test":"node --test"}}', 'web/index.html': PAGE })
    const ready = path.join(browseToolDir(home), 'page.mjs')
    expect(pageDriverFor(at, home)).toEqual({ ready })
    expect(fs.readFileSync(ready, 'utf8')).toBe(PAGE_DRIVER_SOURCE)
    expect(execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: at, encoding: 'utf8' }).split('\n').filter(line => line.startsWith('??'))).toEqual([])
  })

  it('is offered for pages that a program writes as well', () => {
    expect(pageDriverFor(project({ 'package.json': '{}', 'src/page.js': 'export const page = body => `<!DOCTYPE html>${body}`' }), folder('page-driver-home'))).toHaveProperty('ready')
  })

  it.each([
    ['there are no pages', { 'package.json': '{}', 'src/a.js': '', 'README.md': PAGE }],
    ['its tests do not run on Node', { 'app.py': '', 'templates/index.html': PAGE }],
    ['something drives them already', { 'package.json': '{"devDependencies":{"@playwright/test":"1"}}', 'web/index.html': PAGE }],
    ['a part of it makes its pages with tools of their own', { 'package.json': '{}', 'app/package.json': '{"dependencies":{"react":"19"}}', 'app/index.html': PAGE }],
  ])('is not offered when %s', (_, files) => { expect(pageDriverFor(project(files), folder('page-driver-home'))).toBeUndefined() })

  it('says where it is once a project has it, however the project formats its code', () => {
    const formatted = PAGE_DRIVER_SOURCE.replace(/'/g, '"').replace(/\n/g, ';\n  ')
    const at = project({ 'package.json': '{}', 'web/index.html': PAGE, 'test/page.mjs': formatted, 'e2e/page.mjs': PAGE_DRIVER_SOURCE.replace('LIMIT = 10_000', 'LIMIT = 99_000'), 'test/other.mjs': PAGE_DRIVER_SOURCE })
    expect(pageDriverFor(at, folder('page-driver-home'))).toEqual({ has: 'test/page.mjs' })
    // One that somebody changed is a file of theirs, like any other.
    expect(['test/page.mjs', 'e2e/page.mjs', 'test/other.mjs', 'test/none/page.mjs'].filter(file => isPageDriver(at, file))).toEqual(['test/page.mjs'])
  })
})
