## Why

A mobile team's checks are not only tests: SwiftLint, Android Lint, detekt, ktlint or Spotless, the Dart analyzer and
ESLint decide whether a change is acceptable. Specrails ran the tests but none of the linters, so an agent's change
could pass its tests and still break the team's rules.

## What Changes

- The app's checks gain a `lint` scope, run by default with the tests: the linters the project set up and nothing
  else (a `.swiftlint.yml`; Android Lint for native Gradle apps; detekt, ktlint and Spotless when the build files or
  convention plugins mention them, skipped when Gradle says the task does not exist; the Dart analyzer for Flutter;
  ESLint when the app depends on it).
- Their reports are read into the same results (`swiftlint --reporter json`, `dart analyze --format=machine`, ESLint
  JSON, Android Lint XML, checkstyle XML, Spotless' list of unformatted files): each issue with rule, message,
  severity and the project's file:line. Errors fail the suite; warnings are listed.
- The mission card counts errors and warnings apart from tests; MCP `mobile_tests` takes `scope: "lint"`; the guides
  ask agents to fix lint errors and the warnings their change added.

## Impact

- Changed: `server/modules/tapflow/app-tests.ts` (plans, parsers), `adapters/mobile-tests.ts` (running, reports),
  tests view, card, MCP, guides, i18n (8 languages). No migration (suites are stored as JSON).
