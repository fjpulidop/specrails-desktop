## Context

`adapters/delivery.ts` zips a simulator `.app` with `ditto` (`simulatorAppZipArgs`, level 0: stored) and posts it to the relay (`POST /api/v1/builds`, multipart). Tapflow 0.33.0 (`@tapflowio/relay/dist/api/builds.js`):

- `TAPFLOW_MAX_BUILD_BYTES`: the upload limit, default 500 MiB. Over it the relay answers 400 "File exceeds the upload size limit".
- `TAPFLOW_MAX_UNPACKED_BYTES`: the limit after unpacking, default four times the upload limit.

Specrails starts the service with its own environment plus `serviceEnvironment` (`domain.ts`), so a value the person exports already reaches Tapflow; Specrails sets none.

Measured on a 525 MB Debug simulator app: stored 526 MB; level 1, 259 MB in 6.3 s; level 6, 247 MB in 12.9 s.

## Goals / Non-Goals

**Goals:**

- A large simulator app is delivered without the person setting anything.
- Small apps keep today's zip time.
- A refusal for size says the size and what to do.

**Non-Goals:**

- Making the app smaller (stripping debug symbols, thinning assets).
- Changing Tapflow, or the limit of a Tapflow service Specrails did not start.
- Recompressing an `.apk`.

## Decisions

### 1. Compress by the app's size

Before the zip, the delivery adds up the app's file sizes (`fs` walk, symlinks not followed; milliseconds). At or over `STORED_ZIP_MAX_BYTES` = 400 MiB it zips with level 1, else stored.

- 400 MiB leaves room under the 500 MiB default for the zip's own overhead, and is true whatever limit the running service has.
- Level 1, not 6: half the time for 5 % more bytes.
- `simulatorAppZipArgs(appDir, zipFile, level = 0)` gets the level; `zipApp(appDir, zipFile, level)` passes it. The log says "Compressing <name> (<size>) for Tapflow…" when it compresses.

Alternative considered: always compress. Rejected: the stored zip was chosen because compressing cost seconds on every run, and most apps are far under the limit.

Alternative considered: zip stored, compress only after a 400. Rejected: a 500 MB upload thrown away first.

### 2. A higher limit for the service Specrails runs

`serviceEnvironment` sets `TAPFLOW_MAX_BUILD_BYTES` to 2 GiB (`2147483648`) unless `opts.maxBuildBytes` (the person's exported value, passed by `adapters/process.ts` like `resourceThreshold`) is a positive number. The unpacked limit follows as four times that (8 GiB) by Tapflow's own rule; Specrails does not set it.

2 GiB with level 1 covers an app of about 4 GB. The upload is loopback and the file is streamed from disk (`fs.openAsBlob`), so memory does not grow with it.

It applies when the service next starts; decision 1 covers a service already running.

### 3. The refusal says the size

`uploadBuild` knows the file. On a 400 whose error names the size limit, the message becomes:

> Tapflow refused the build: <name> is <size>, over Tapflow's upload limit. Turn Tapflow off and on in Plugins ▸ Tapflow (Specrails starts it with a 2 GB limit), or set TAPFLOW_MAX_BUILD_BYTES for a larger one.

Other refusals keep today's message. Sizes are shown in MB with no decimals.

### 4. Tests

- `app-zip.test.ts`: the level argument; a real `ditto` zip at level 1 is smaller than stored for compressible content and unpacks the same.
- `delivery.test.ts`: an app under the threshold is zipped stored, one over it at level 1 (threshold injectable as a dep); the size message on a 400 size refusal; another 400 unchanged.
- `domain.test.ts`: the default limit, the person's value wins, a non-number is ignored.

## Risks / Trade-offs

- [6 s more on a large app] → only at or over 400 MiB, where the alternative is a refused upload.
- [The 400 detection matches Tapflow's sentence] → case-insensitive on "size limit"; if Tapflow rewords it the person gets today's message, nothing worse.
- [Disk: Tapflow keeps uploaded builds] → unchanged in kind; a compressed zip stores less than a stored one.
- [A person's own `TAPFLOW_MAX_BUILD_BYTES` lower than the app] → theirs wins; the message names the variable.
