import { describe, it, expect } from 'vitest'
import { passingDeliveryFailure } from '../../../delivery-failure'
import { PR_COMMAND_TIMEOUT_MS, createBoundedExec, openDeliveredPr, publishDraftPr, parsePrUrl, pushBranch, whyNotOpened, type Exec, type ExecResult } from './pr-publisher'

function fakeExec(handlers: {
  push?: ExecResult
  pr?: ExecResult
  lookup?: ExecResult
} = {}): { exec: Exec; calls: Array<{ cmd: string; args: string[] }> } {
  const calls: Array<{ cmd: string; args: string[] }> = []
  const ok: ExecResult = { code: 0, stdout: '', stderr: '' }
  const exec: Exec = {
    async run(cmd, args) {
      calls.push({ cmd, args })
      if (cmd === 'git' && args[0] === 'push') return handlers.push ?? ok
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') return handlers.lookup ?? ok
      if (cmd === 'gh' && args[0] === 'pr') return handlers.pr ?? ok
      return ok
    },
  }
  return { exec, calls }
}

const input = {
  repoDir: '/wt/ticket-1',
  branch: 'sr/p/ticket-1',
  baseBranch: 'main',
  title: 'T',
  body: 'B',
}

it('uses a generous production bound for repository-mutating commands', () => {
  expect(PR_COMMAND_TIMEOUT_MS).toBe(120_000)
})

it('terminates a wedged command at the configured bound', async () => {
  const startedAt = Date.now()
  const result = await createBoundedExec(25).run(
    process.execPath,
    ['-e', 'setInterval(() => {}, 1000)'],
    process.cwd(),
  )

  expect(result.code).not.toBe(0)
  expect(result.stderr).not.toBe('')
  expect(Date.now() - startedAt).toBeLessThan(2_000)
})

it('lets a push take what it needs while it advances, and ends one that stopped', async () => {
  const says = (times: number): string[] => ['-e', `let n = 0; const t = setInterval(() => { if (n++ < ${times}) process.stderr.write('Writing objects: ' + n + '%\\r'); else if (${times} > 10) { clearInterval(t) } }, 150)`]
  // Long enough for a computer that is busy to start the program within it.
  const exec = createBoundedExec(2_000)
  const advancing = await exec.run(process.execPath, says(20), process.cwd(), { whileMoving: true })
  expect([advancing.code, advancing.timedOut]).toEqual([0, undefined])
  const stopped = await exec.run(process.execPath, says(3), process.cwd(), { whileMoving: true })
  expect([stopped.code === 0, stopped.timedOut]).toEqual([false, true])
  const anyOther = await exec.run(process.execPath, says(20), process.cwd())
  expect(anyOther.timedOut).toBe(true)
})

it.each([
  ['the error, not a warning before it', 'WARNING: gh: this git version cannot mark the expiring token as non-cacheable\nfatal: unable to access the remote\n', 'fatal: unable to access the remote'],
  ['what the remote refused', 'Writing objects:  50% (1/2)\rWriting objects: 100% (2/2), done.\nremote: error: File big.bin is 120.00 MB; this exceeds the limit\nTo https://example.test/a.git\n ! [remote rejected] a -> a (pre-receive hook declined)\nerror: failed to push some refs\n', 'remote: error: File big.bin is 120.00 MB; this exceeds the limit'],
  ['which branch', 'To https://example.test/a.git\n ! [rejected] a -> a (fetch first)\nerror: failed to push some refs\nhint: Updates were rejected\n', '! [rejected] a -> a (fetch first)'],
  ['a warning when there is nothing else', 'WARNING: only this\n', 'WARNING: only this'],
])('says of a push that failed %s', async (_what, stderr, reason) => {
  const { exec } = fakeExec({ push: { code: 1, stdout: '', stderr } })
  expect(await pushBranch(exec, input)).toMatchObject({ state: 'local-only', reason })
})

it('says that a push stopped, and does not take it for a missing sign-in', async () => {
  const { exec, calls } = fakeExec({ push: { code: 1, stdout: '', stderr: "git: 'credential-x' is not a git command\nWriting objects:  40% (2/5)\r", timedOut: true } })
  expect((await pushBranch(exec, input) as { reason: string }).reason).toContain('it stopped advancing')
  expect(calls.some(({ args }) => args.includes('credential.helper='))).toBe(false)
})

describe('parsePrUrl', () => {
  it('extracts a github pull URL', () => {
    expect(parsePrUrl('Creating pull request...\nhttps://github.com/o/r/pull/42\n')).toBe('https://github.com/o/r/pull/42')
  })
  it('returns undefined when absent', () => {
    expect(parsePrUrl('no url here')).toBeUndefined()
  })
})

describe('publishDraftPr degradation ladder', () => {
  it('pr-created: pushes then opens a draft PR and returns the URL', async () => {
    const { exec, calls } = fakeExec({ pr: { code: 0, stdout: 'https://github.com/o/r/pull/7\n', stderr: '' } })
    const r = await publishDraftPr(exec, input)
    expect(r).toEqual({ state: 'pr-created', branch: 'sr/p/ticket-1', prUrl: 'https://github.com/o/r/pull/7' })
    expect(calls[0]).toEqual({ cmd: 'git', args: ['push', '-u', 'origin', 'sr/p/ticket-1'] })
    expect(calls[1].args).toEqual(['pr', 'create', '--draft', '--base', 'main', '--head', 'sr/p/ticket-1', '--title', 'T', '--body', 'B'])
  })

  it('pushed: push ok but gh fails → degrades to pushed (never throws)', async () => {
    const { exec } = fakeExec({ pr: { code: 1, stdout: '', stderr: 'gh: not authenticated\n' } })
    const r = await publishDraftPr(exec, input)
    expect(r).toEqual({ state: 'pushed', branch: 'sr/p/ticket-1', reason: 'gh: not authenticated' })
  })

  it('pushed: gh exits 0 but prints no URL → pushed with no-url reason', async () => {
    const { exec } = fakeExec({ pr: { code: 0, stdout: 'done\n', stderr: '' } })
    const r = await publishDraftPr(exec, input)
    expect(r).toEqual({ state: 'pushed', branch: 'sr/p/ticket-1', reason: 'pr-created-no-url' })
  })

  it('adopts the one exact OPEN head/base PR when create succeeds without a URL', async () => {
    const existing = {
      url: 'https://github.com/o/r/pull/17', isDraft: true,
      headRefName: input.branch, baseRefName: input.baseBranch, state: 'OPEN',
    }
    const { exec, calls } = fakeExec({
      pr: { code: 0, stdout: 'created\n', stderr: '' },
      lookup: { code: 0, stdout: JSON.stringify([existing]), stderr: '' },
    })

    await expect(publishDraftPr(exec, input)).resolves.toEqual({
      state: 'pr-created', branch: input.branch, prUrl: existing.url, isDraft: true,
    })
    expect(calls.at(-1)?.args).toEqual([
      'pr', 'list', '--state', 'open', '--head', input.branch, '--base', input.baseBranch,
      '--json', 'url,isDraft,headRefName,baseRefName,state',
    ])
  })

  it('adopts an exact existing PR after an already-exists/ambiguous create failure', async () => {
    const existing = {
      url: 'https://github.com/o/r/pull/18', isDraft: false,
      headRefName: input.branch, baseRefName: input.baseBranch, state: 'OPEN',
    }
    const { exec } = fakeExec({
      pr: { code: 1, stdout: '', stderr: 'a pull request for this branch already exists' },
      lookup: { code: 0, stdout: JSON.stringify([existing]), stderr: '' },
    })

    await expect(publishDraftPr(exec, input)).resolves.toEqual({
      state: 'pr-created', branch: input.branch, prUrl: existing.url, isDraft: false,
    })
  })

  it('never adopts a fuzzy, closed, or ambiguous head/base match', async () => {
    const candidate = (url: string) => ({
      url, isDraft: true, headRefName: input.branch, baseRefName: input.baseBranch, state: 'OPEN',
    })
    const { exec } = fakeExec({
      pr: { code: 1, stdout: '', stderr: 'already exists' },
      lookup: {
        code: 0,
        stdout: JSON.stringify([
          candidate('https://github.com/o/r/pull/19'),
          candidate('https://github.com/o/r/pull/20'),
        ]),
        stderr: '',
      },
    })

    await expect(publishDraftPr(exec, input)).resolves.toEqual({
      state: 'pushed', branch: input.branch, reason: 'already exists',
    })
  })

  it('local-only: push fails → local-only, gh is never called', async () => {
    const { exec, calls } = fakeExec({ push: { code: 128, stdout: '', stderr: 'fatal: No configured push destination\n' } })
    const r = await publishDraftPr(exec, input)
    expect(r).toEqual({ state: 'local-only', branch: 'sr/p/ticket-1', reason: 'fatal: No configured push destination' })
    expect(calls.some((c) => c.cmd === 'gh')).toBe(false)
  })

  it('honours a custom remote', async () => {
    const { exec, calls } = fakeExec({ pr: { code: 0, stdout: 'https://github.com/o/r/pull/9', stderr: '' } })
    await publishDraftPr(exec, { ...input, remote: 'upstream' })
    expect(calls[0].args).toEqual(['push', '-u', 'upstream', 'sr/p/ticket-1'])
  })
})

describe('opening the pull request of what is on its remote already', () => {
  const delivered = { ...input, commits: ['sha-1', 'sha-2'] }
  it('opens it and pushes nothing', async () => {
    const { exec, calls } = fakeExec({ pr: { code: 0, stdout: 'https://github.com/o/r/pull/9\n', stderr: '' } })
    expect(await openDeliveredPr(exec, delivered)).toMatchObject({ state: 'pr-created', prUrl: 'https://github.com/o/r/pull/9' })
    expect(calls.some(({ cmd, args }) => cmd === 'git' && args[0] === 'push')).toBe(false)
  })
  it('takes one that the person opened and merged by hand, when it is what was delivered', async () => {
    const merged = (headRefOid: string): Exec => ({ run: async (_cmd, args) => args.includes('merged') ? { code: 0, stdout: JSON.stringify([{ url: 'https://github.com/o/r/pull/4', headRefOid }]), stderr: '' }
      : args[1] === 'list' ? { code: 0, stdout: '[]', stderr: '' } : { code: 1, stdout: '', stderr: 'No commits between main and feat' } })
    expect(await openDeliveredPr(merged('sha-2'), delivered)).toMatchObject({ prUrl: 'https://github.com/o/r/pull/4' })
    expect(await openDeliveredPr(merged('another'), delivered)).toMatchObject({ state: 'pushed', reason: expect.stringContaining('No commits between') })
  })
  it('tells a missing tool, nobody signed in and what GitHub refused apart', () => {
    expect(whyNotOpened('spawn gh ENOENT')).toEqual({ why: 'no-tool' })
    expect(whyNotOpened('To get started with GitHub CLI, please run:  gh auth login')).toEqual({ why: 'signed-out' })
    expect(whyNotOpened('GraphQL: No commits between main and feat')).toEqual({ why: 'refused', detail: 'GraphQL: No commits between main and feat' })
    expect(whyNotOpened(undefined)).toEqual({ why: 'refused' })
  })
})

describe('a session that `gh` asks for', () => {
  // What it says once it is signed in to GitHub, and when it never was: then it does not look at the repository.
  const ELSEWHERE = 'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`\n'
  const SIGNED_OUT = 'To get started with GitHub CLI, please run:  gh auth login\nAlternatively, populate the GH_TOKEN environment variable with a GitHub API authentication token.\n'
  /** Why the pull request of a repository at that address waits, once its branch is there. */
  const waitsFor = async (address: string, stderr: string) => {
    const { state, reason } = await publishDraftPr({ run: async (cmd, args) => cmd === 'gh' ? { code: 4, stdout: '', stderr } : { code: 0, stdout: args[0] === 'remote' ? `${address}\n` : '', stderr: '' } }, input)
    expect(state).toBe('pushed')
    return passingDeliveryFailure(reason!)
  }
  it('is waited for when the repository is on GitHub', async () => {
    for (const address of ['https://github.com/acme/shop.git', 'git@github.com:acme/shop.git']) expect(await waitsFor(address, SIGNED_OUT), address).toBe('signin')
  })

  it('opens nothing for one that is somewhere else: its branch is the delivery', async () => {
    for (const address of ['/srv/git/shop.git', 'https://git.example/acme/shop.git', 'git@git.example:acme/shop.git']) {
      for (const said of [ELSEWHERE, SIGNED_OUT]) expect(await waitsFor(address, said), `${address}: ${said}`).toBeNull()
    }
  })
})

describe('pushBranch verified source', () => {
  it('pushes the exact verified commit to the named PR ref without resolving a mutable local branch', async () => {
    const { exec, calls } = fakeExec()
    const sha = 'b'.repeat(40)

    const result = await pushBranch(exec, { ...input, sourceSha: sha })

    expect(result).toEqual({ state: 'pushed', branch: input.branch })
    expect(calls).toEqual([{
      cmd: 'git',
      args: ['push', 'origin', `${sha}:refs/heads/${input.branch}`],
    }])
  })

  it('rejects an invalid source object id without invoking git', async () => {
    const { exec, calls } = fakeExec()
    const result = await pushBranch(exec, { ...input, sourceSha: 'HEAD:refs/heads/main' })
    expect(result).toEqual({ state: 'local-only', branch: input.branch, reason: 'invalid verified source commit' })
    expect(calls).toEqual([])
  })
})

describe('publishDraftPr — HTTPS credential fallback via gh', () => {
  // The exact failure observed in the wild: the machine's credential helper
  // (osxkeychain) is not on the app's PATH, so the HTTPS push can't authenticate.
  const credFail: ExecResult = {
    code: 128,
    stdout: '',
    stderr:
      "git: 'credential-osxkeychain' is not a git command.\n" +
      "fatal: could not read Username for 'https://github.com': Device not configured\n",
  }
  const GH_HELPER_RETRY = [
    '-c',
    'credential.helper=',
    '-c',
    'credential.helper=!gh auth git-credential',
    'push',
    '-u',
    'origin',
    'sr/p/ticket-1',
  ]
  function isRetry(cmd: string, args: string[]): boolean {
    return cmd === 'git' && args.includes('credential.helper=!gh auth git-credential')
  }

  it('retries the push borrowing gh credentials when HTTPS auth fails, then opens the PR', async () => {
    const calls: Array<{ cmd: string; args: string[] }> = []
    const exec: Exec = {
      async run(cmd, args) {
        calls.push({ cmd, args })
        if (isRetry(cmd, args)) return { code: 0, stdout: '', stderr: '' }
        if (cmd === 'git' && args[0] === 'push') return credFail
        if (cmd === 'gh' && args[0] === 'pr') return { code: 0, stdout: 'https://github.com/o/r/pull/5\n', stderr: '' }
        return { code: 0, stdout: '', stderr: '' }
      },
    }
    const r = await publishDraftPr(exec, input)
    expect(r).toEqual({ state: 'pr-created', branch: 'sr/p/ticket-1', prUrl: 'https://github.com/o/r/pull/5' })
    // The retry reset the inherited (broken) helper, then used gh — same refspec.
    const retry = calls.find((c) => isRetry(c.cmd, c.args))
    expect(retry?.args).toEqual(GH_HELPER_RETRY)
  })

  it('stays local-only when the gh-credential retry also fails (gh never asked to open a PR)', async () => {
    const calls: Array<{ cmd: string; args: string[] }> = []
    const exec: Exec = {
      async run(cmd, args) {
        calls.push({ cmd, args })
        if (cmd === 'git') return credFail // both the initial push and the -c retry fail
        return { code: 0, stdout: '', stderr: '' }
      },
    }
    const r = await publishDraftPr(exec, input)
    expect(r.state).toBe('local-only')
    expect(calls.some((c) => c.cmd === 'gh')).toBe(false)
  })

  it('does NOT retry on a non-credential push failure', async () => {
    const calls: Array<{ cmd: string; args: string[] }> = []
    const exec: Exec = {
      async run(cmd, args) {
        calls.push({ cmd, args })
        if (cmd === 'git' && args[0] === 'push') return { code: 128, stdout: '', stderr: 'fatal: No configured push destination\n' }
        return { code: 0, stdout: '', stderr: '' }
      },
    }
    const r = await publishDraftPr(exec, input)
    expect(r.state).toBe('local-only')
    // No gh-helper retry: it only asks the remote whether it is there, which pushes nothing.
    expect(calls.filter((c) => c.cmd === 'git' && !c.args.includes('--dry-run')).length).toBe(1)
  })
})
