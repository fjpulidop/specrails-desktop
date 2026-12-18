# One spec, built three ways

The question this benchmark answers: given a spec, which way of building it in
Specrails delivers it with the least time, the least usage and the fewest
correction rounds?

| Path | What builds |
|---|---|
| `implement` | A rail: the Implement loop, whose roles write, verify and review. |
| `intent` | One agent in an Intent, alone, helpers off; it runs its pre-hand-off and hands off. |
| `intent-helpers` | The same, with the mission's helpers on (builder, verifier, runner). |

`scripts/benchmarks/build-paths.mjs` runs one path on one case. Every path
starts from the same commit of a fixture clone (one clone and one project per
path, the source project is never touched) and gets the same spec, word for
word, created `verbatim` so that no agent rewrites it on the way in.

```
node scripts/benchmarks/build-paths.mjs <case.json> --path <implement|intent|intent-helpers>
  [--provider <id>] [--model <id>] [--effort <level>] [--tag <label>]
  [--max-hand-offs 3] [--max-minutes 180] [--max-quota 70] [--dry]
```

It runs against a Specrails that is already up (the dev registry by default:
`SPECRAILS_REGISTRY_HOME`, `SPECRAILS_DEV_SERVER_PORT`), through the same MCP
calls an outside client makes. Results: `<registry>/.specrails/bench/results/build-paths/`
(`results.jsonl`, one row per run, and one file per run with the facts behind it).

## Rules that keep it fair

- **Nobody answers.** A question gets "decide yourself and write it down as a
  Decision"; an agent that stopped without a passing pre-hand-off gets one nudge
  to finish. Both are counted (`answers`, `nudges`): a path that needs them is
  not "alone".
- **The same engine for every path** of one comparison (`--provider`, `--model`,
  `--effort`). Mixing engines measures the engines.
- **A hand-off that comes back is handed off again**, after the agent's own
  turn on what stopped it, up to `--max-hand-offs`. Not delivered by then is a
  result, not an error.
- **Tokens before dollars.** `processedTokensM` (fresh input, cache writes and
  output) is the figure to compare. Cost is a rate-card estimate for providers
  that report no price, and for one of them it counts cache reads at the full
  price.

## What a row says

`delivered`, `wallMinutes`, `processedTokensM`, `allTokensM`, `costUsd`,
`handOffs`, `correctionRounds`, `reviews`, `firstReviewScore`, `lastReviewScore`,
`reviewIssues`, `preHandOffs`, `preHandOffsPassed`, `helperSteps`,
`helperStepsIntegrated`, `helperStepsFailed`, `answers`, `nudges`,
`filesChanged`, `linesAdded`, `linesRemoved`, `stoppedBecause`.

For `implement` there is no mission around the run: `processedTokensM` is empty
(a rail run reports all tokens, cache reads included) and the helper and
pre-hand-off columns are zero.

## What it does not measure

- **Whether what was built is right.** A delivered run passed the project's own
  checks and the hand-off's review; nothing here judges it against the real
  implementation. Compare the delivered branches by hand, or with one fixed
  reviewer over the three diffs, before calling a path better.
- **One run is one sample.** Agents vary from run to run: three runs per path
  and case before reading a difference smaller than a third.
- **The spec text of the first cases** is the one rewritten after the real
  build, so it is more detailed than a spec written beforehand. It is the same
  for every path; it may flatter all three.
