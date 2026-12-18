import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkoutExclusions } from './spec-workspace'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

describe('what in a checkout is not the work', () => {
  it('is the list kept when the checkout was made, plus what the checkout itself records now', () => {
    const checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-checkout-'))
    roots.push(checkout)
    expect(checkoutExclusions({ path: checkout })).toEqual(['.sr-rail-overlay.json'])
    expect(checkoutExclusions({ path: checkout, excludes: ['node_modules/', './.env', '../outside', '/etc/passwd', ''] })).toEqual(['.env', '.sr-rail-overlay.json', 'node_modules'])
    // A later turn carried the person's own setup: the checkout's record names it.
    fs.writeFileSync(path.join(checkout, '.sr-rail-overlay.json'), JSON.stringify({ version: 2, paths: ['.claude/settings.local.json', '.claude/skills/mine'], records: {} }))
    expect(checkoutExclusions({ path: checkout, excludes: ['node_modules'] })).toEqual(['.claude/settings.local.json', '.claude/skills/mine', '.sr-rail-overlay.json', 'node_modules'])
    // An unreadable record adds nothing and breaks nothing.
    fs.writeFileSync(path.join(checkout, '.sr-rail-overlay.json'), 'not json')
    expect(checkoutExclusions({ path: checkout, excludes: ['node_modules'] })).toEqual(['.sr-rail-overlay.json', 'node_modules'])
  })
})
