import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, it, expect } from 'vitest'
import { SUPPORTED_CORE_MAJORS } from './core-package'

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
)

interface BundleLock {
  packages?: Record<
    string,
    {
      dependencies?: Record<string, string>
      version?: string
    }
  >
}

function parseVersion(value: string): [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value)
  if (!match) throw new Error(`Expected an exact semantic version, got ${value}`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

describe('the bundled Core pin', () => {
  it('keeps the vendored lock and the release pin on one supported Core', () => {
    const lock = JSON.parse(
      readFileSync(
        path.join(repoRoot, 'scripts', 'assemble-bundled-core.lock.json'),
        'utf8',
      ),
    ) as BundleLock
    const declared =
      lock.packages?.['']?.dependencies?.['specrails-core']
    const resolved =
      lock.packages?.['node_modules/specrails-core']?.version
    const releaseWorkflow = readFileSync(
      path.join(repoRoot, '.github', 'workflows', 'desktop-release.yml'),
      'utf8',
    )
    const workflowVersion =
      /^\s*CORE_BUNDLE_VERSION:\s*"(\d+\.\d+\.\d+)"\s*$/m.exec(
        releaseWorkflow,
      )?.[1]

    expect(declared).toBeDefined()
    expect(resolved).toBe(declared)
    expect(workflowVersion).toBe(declared)
    expect(SUPPORTED_CORE_MAJORS).toContain(parseVersion(declared!)[0])
  })
})
