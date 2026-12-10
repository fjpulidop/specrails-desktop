import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { formatRecipeCompatIssue, recipeCompatCases, validateRecipesWithCore, type CoreCliRunner } from './loop-recipe-core-compat'

// Implement and Intent → Spec against the REAL validator of the Core that Desktop ships with:
// every definition a launch or a hand-off can send it, for the capabilities it advertises, for the
// minimal set and without each capability. A param that Core does not accept fails here, in CI,
// instead of at the person's first hand-off.
//
// The Core is the pinned release CI checks out (SPECRAILS_CORE_SOURCE_DIR, the version the bundle
// lock pins) or an assembled bundle (src-tauri/core). Never a sibling development checkout: that
// one is ahead of what ships.
const bundled = [process.env.SPECRAILS_CORE_SOURCE_DIR, process.env.SPECRAILS_EFFICIENCY_CORE_ROOT, path.resolve(process.cwd(), 'src-tauri', 'core')]
  .filter((root): root is string => Boolean(root)).map(root => path.join(root, 'dist', 'agent-runtime', 'cli.js')).find(cli => existsSync(cli))

const run = (cli: string): CoreCliRunner => (args, input) => new Promise((resolve, reject) => {
  const child = execFile(process.env.SPECRAILS_CORE_NODE ?? process.execPath, [cli, ...args], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true, env: { ...process.env, OPENSPEC_TELEMETRY: '0' } }, (error, stdout) => {
    // A rejected definition exits 1 with the validation on stdout.
    if (!error || (error.code === 1 && stdout.trim())) resolve(stdout)
    else reject(error)
  })
  child.stdin?.end(input ?? '')
})

it.skipIf(!bundled)('the shipped Core accepts both recipes for every capability set it can advertise to them', async () => {
  const result = await validateRecipesWithCore(run(bundled!))
  expect(result.checked, `Core ${result.coreVersion} advertises no definition engine`).toBe(true)
  expect(result.issues.map(formatRecipeCompatIssue)).toEqual([])
  const recipes = recipeCompatCases(result.capabilities).map(candidate => candidate.recipe)
  expect(recipes).toEqual(expect.arrayContaining(['factory:implement', 'recipe:implement']))
  // Intent → Spec is checked whenever this Core can run it.
  if (result.capabilities.deriveChange === 1) expect(recipes).toEqual(expect.arrayContaining(['factory:flow-spec', 'recipe:flow-spec']))
  expect(result.cases).toBe(recipes.length)
}, process.platform === 'win32' ? 240_000 : 120_000)
