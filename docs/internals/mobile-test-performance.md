# Mobile test performance (Test in Mobile Device, Tapflow)

Benchmark of `factory:mobile-test` (build → upload → boot → install → launch) on real open-source iOS and
Android apps, run against the dev app (port 4300) on an Apple Silicon Mac, Tapflow 0.33.0. Date: 2026-11-29.

## Method

- Harness: [`scripts/benchmark/mobile.mjs`](../../scripts/benchmark/mobile.mjs). It starts a run through
  `POST /projects/:id/mobile-test/start` (target `checkout`), polls the run view every second and writes one
  JSONL row per case with the outcome, wall time, the failure and the run's phase timings.
- **cold**: the project's own build output removed (its DerivedData under `~/.specrails/mobile-build/<id>`,
  its Gradle `build/` folders; `.gradle` stays because a live daemon holds it) and every Tapflow device shut
  down. Shared caches (SwiftPM, Gradle, simulator runtimes) stay, like a person's second project.
- **warm**: the same case right after (outputs, device and app already there).
- Phase timings are recorded on every run (`build.<platform>.*`, `deliver.<platform>.*`, `deliver.prewarm_wait`)
  and exposed in the run view, so the numbers below are the product's own record, not an outside stopwatch.

Corpus (`~/.specrails-dev/.specrails/bench/fixtures/mobile/`): a SwiftUI probe app, clean-architecture-swiftui,
Blear (Swift packages), KMP-App-Template (iOS + Android), architecture-samples, nowinandroid, plus three apps
that fail for reasons of their own (below).

## Results (wall time, seconds)

| Case | baseline | prewarm + adb | + inline host tasks |
|---|---|---|---|
| probe iOS cold | 51.2 | 43.7 | 34.3 |
| probe iOS warm | ✗ | 12.1 | 8.1 |
| clean-architecture iOS cold | ✗ | 39.3 | 39.3 |
| clean-architecture iOS warm | ✗ | 12.1 | 9.2 |
| Blear iOS cold | ✗ | 51.5 | 51.3 |
| Blear iOS warm | ✗ | 13.2 | 11.2 |
| KMP iOS cold | ✗ | 41.5 | 38.3 |
| KMP iOS warm | ✗ | 14.2 | 11.1 |
| architecture-samples Android cold | 48.1 | 31.3 | 26.2 |
| architecture-samples Android warm | 12.1 | 12.1 | 8.1 |
| KMP Android cold | ✗ | 24.2 | 23.2 |
| KMP Android warm | ✗ | 9.1 | 7.1 |
| nowinandroid Android cold | 312.9 ✗ | 26.2 | 26.1 |
| nowinandroid Android warm | ✗ | 13.2 | 12.2 |

✗ = the run did not launch the app. Baseline: 3 of 20 cases launched; final: every app without a problem of
its own launches, cold and warm.

Where the time goes now:

- **Warm**: the delivery is 2.5–4.5 s (upload 0.1, install 0.6–1.8, launch 1.1–3); the build 1–4 s. The rest
  (~1.5 s) is the run's start: Desktop prepares the run in ~0.2 s (accepted config and definition validations
  are kept per Core package, which saved two Core processes of ~0.5 s each) and Core's first process takes
  ~0.5 s to load and ~0.3 s more to pause on the build. Node's compile cache measured no gain there.
  Both host tasks now resolve inline in that process (Core `hostTaskInline`, contract 5.18): from the task's
  result to Core resumed is 60–130 ms, where a respawn and reopen per task cost 1.2–1.7 s.
- **Cold iOS**: `xcodebuild` dominates (15–36 s). The simulator boots during the build (prewarm), so install
  is 7–9 s (first install on a fresh boot) and no boot is waited for.
- **Cold Android**: the emulator (~17 s to boot) now boots during the Gradle build; the delivery waits only
  for what is left of it (`prewarm_wait` 2–13 s) instead of the full boot.

## What changed (failures the benchmark found, and speed)

Reliability:

- Xcode DerivedData lives outside the repo (`~/.specrails/mobile-build/<sha256(realpath)[:16]>/ios`, pruned
  after 7 days); in-repo output broke a loop's candidate check (an SPM checkout's `.git`) and is removed.
- Schemes come from `xcshareddata`, with a fallback to the pbxproj's app target, and are remembered; a
  git-ignored `.xcconfig` is created from its template; package plugin and macro validation are skipped.
- The `.app` zip carries no AppleDouble/extended-attribute metadata (`ditto --norsrc --noextattr --noqtn
  --noacl`) and is stored, not compressed.
- Android: the APK is searched recursively under `outputs/apk`; the flavor is picked and remembered; the
  `android.injected.build.abi` flag, which moved the APK to `intermediates`, is gone.
- iOS simulators boot through `simctl` (`ensureSimulatorBooted`): Tapflow's view goes stale after a
  simulator is shut down outside a session. The same holds for Android emulators; their status is corrected
  with adb (`adb devices` + `emu avd name`) before booting or installing.
- A device that disappears mid-delivery (`DEVICE_GONE`) is booted again and the step retried once.
- Concurrent runs on one working copy wait for Core's claim (90 s, 500 ms steps) instead of failing.
- Build failures read as the first compiler/Gradle errors, with hints for missing platforms.

Speed:

- Simulator and emulator prewarm while the app builds; the delivery waits for that boot, never boots twice.
- Tapflow admission refusals (CPU/memory over its limit right after a build) retry in short steps (2 s
  doubling to 8 s); the limit Specrails sets for its managed Tapflow is 90 %.
- Tapflow's MCP client closes in the background (it cost ~2 s per run).
- Host tasks run inline in Core's process (`--host-tasks inline`, specrails-core PR #489): warm runs 1–4 s faster.
- Accepted Core validations are kept per package revision and input: run preparation 1.2 → 0.2 s.
- iOS installer warm-up: the first install after a simulator boots costs 8–30 s whatever the app (its installer
  services starting), later ones under 1 s. The prewarm makes that first request with a stub it uninstalls right
  after, during the build; the delivery waits for the prewarm. Cold iOS 6–9 s faster (probe 42.4 → 34.5 s,
  clean-architecture 40.3 → 32.3 s, Blear 50.3 → 43.4 s, KMP 37.5 → 31.3 s): install 7–8 → 1.2–2 s, and with
  the simulator settled during the build Tapflow's CPU admission no longer waits (it had cost 6–14 s).
- Tapflow admission refusals retry every 2 s for the first half minute (it re-reads the load every 5 s).
- iOS builds are arm64-only, no index store, no signing.

## Remaining limits

- **App-side failures** (reported with a clear reason, not Specrails bugs): iOS-Open-GPX-Tracker needs the
  watchOS platform installed; IceCubesApp needs a newer Xcode SDK; dimeApp does not compile and takes 20+ min.
- **Run start** (~1.5 s): mostly Core's own process start (module loading), measured unchanged by Node's
  compile cache.
- **First launch on a fresh simulator** can time out once while Tapflow builds its UI runner (13.8 s once).
- **First install on a fresh simulator** is 7–9 s; Tapflow's install, not Specrails'.
- Launch time varies with the app (nowinandroid 2.8–4.6 s).

Raw rows for every pass are kept outside the repo; rerun with:

```bash
node scripts/benchmark/mobile.mjs --cases mb-blear:ios,mb-architecture-samples:android --mode both --out /tmp/mobile.jsonl
```
