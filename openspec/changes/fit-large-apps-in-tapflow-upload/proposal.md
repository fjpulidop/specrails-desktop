## Why

Tapflow's relay refuses a build upload over 500 MiB (`TAPFLOW_MAX_BUILD_BYTES`, default `500 * 1024 * 1024`). Specrails zips an iOS simulator app without compression (`--zlibCompressionLevel 0`), so the zip is as large as the app: a Debug simulator build of 525 MB made a 526 MB zip, 1.8 MB over the limit, and the run stopped at `tapflow.deliver` with "Tapflow refused the build (HTTP 400: File exceeds the upload size limit)", without the size or the limit.

Measured on that app (Apple Silicon, `ditto`): stored 526 MB; level 1, 259 MB in 6.3 s; level 6, 247 MB in 12.9 s. Unpacked it is under Tapflow's unpacked limit (four times the upload limit).

## What Changes

- The zip of an iOS simulator app is compressed (level 1) when the app is too large to upload stored; smaller apps stay stored, as today (compressing them costs seconds for nothing).
- The Tapflow service Specrails runs accepts larger uploads: `TAPFLOW_MAX_BUILD_BYTES` is set to 2 GiB unless the person set a value. The upload never leaves the Mac (loopback).
- A build Tapflow still refuses for its size says the file's size and how to raise the limit, instead of only Tapflow's sentence.
- An `.apk` is uploaded as it is (already compressed): only the limit and the message apply to it.

## Capabilities

### New Capabilities

- `tapflow-large-builds`: a large app is delivered to a Tapflow device, and a build that is too large says its size and what to do.

### Modified Capabilities

None. (Delivery's requirements are in the open change `add-mobile-device-testing`, not archived yet.)

## Impact

- `server/modules/tapflow/mobile-project.ts` (`simulatorAppZipArgs`), `adapters/delivery.ts` (zip level by size, the refusal message), `domain.ts` (`serviceEnvironment`), `adapters/process.ts` (passes the person's value).
- `server/modules/tapflow/README.md`, tests in `server/modules/tapflow/__tests__/`.
- The new limit applies when Specrails next starts the Tapflow service; compression applies at once.
- No database migration, no client change.
