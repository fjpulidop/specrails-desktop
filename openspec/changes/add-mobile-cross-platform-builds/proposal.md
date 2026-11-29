## Why

Test in Mobile Device detected Flutter, React Native, Expo and CocoaPods apps but had never built one: measured on
real apps, all of them failed (pods not installed outside React Native, no JavaScript dependencies in a fresh clone
or an Intent worktree, React Native's debug app waiting for Metro, managed Expo refused).

## What Changes

- **Dependencies**: a JavaScript app's packages are installed with the project's own package manager (its lockfile)
  when `node_modules` is missing or older than the lockfile, never writing a lockfile the project lacks; CocoaPods
  runs when `Pods/Manifest.lock` differs from `Podfile.lock` (native apps with a Podfile and React Native), not on
  every build.
- **React Native**: the debug build bundles its JavaScript (iOS `FORCE_BUNDLING`, Android through a Gradle init script
  outside the project), so the app runs without Metro.
- **Expo**: the native projects are generated (`expo prebuild`) and built in a copy outside the working copy, synced
  each run and prebuilt again only when the app config changes, so app.json, package.json and the working copy stay
  untouched.
- **Metro**: React Native and Expo runs start (or reuse) Metro on 8081 for the app's working copy before launch; a
  debug Expo app on iOS loads its JavaScript only from Metro.
- **Flutter**: failures say what to do (a newer Dart SDK, a pub workspace member, a path dependency outside the
  project).

## Impact

`mobile-project.ts` (install commands, pods staleness, Expo per platform, the init script), `adapters/mobile-build.ts`,
new `adapters/js-dev-server.ts`, delivery handler (Metro before launch). Benchmark corpus: Flutter compass_app,
React Native and Expo template apps, a CocoaPods native app.
