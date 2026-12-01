## 1. Server

- [x] 1.1 Probe keeps the load failure (`CoreProbe`), reason from the Core status error or the thrown message, one line of at most 300 characters, logged once per reason
- [x] 1.2 `startMobileTest` refuses with `core_unavailable`; `engine_unsupported` unchanged; the offer on a delivery unchanged
- [x] 1.3 `mobileTestOptions` returns `coreError`
- [x] 1.4 Composition passes the Core status error to the mobile offer environment
- [x] 1.5 Tests: both refusals, reason priority, options, no offer, log once

## 2. Client

- [x] 2.1 Dialog blocker and start error for `core_unavailable`; `coreError` in the options type
- [x] 2.2 `runOnDevice.errors.core_unavailable` in the 8 locales
- [x] 2.3 Dialog test

## 3. Docs and checks

- [x] 3.1 API reference and Tapflow README name the new code
- [x] 3.2 Typecheck, Tapflow and module tests, client test, architecture audit
