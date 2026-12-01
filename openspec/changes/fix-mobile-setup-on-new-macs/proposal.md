## Why

Setting up mobile testing on a second Mac failed in four places:

- **Tapflow does not start.** The installer terminal is a login shell. Its profile (`path_helper`, Homebrew,
  nvm) puts another `node` before Specrails' one, so `better-sqlite3` was built for that Node (v25, ABI 141).
  Tapflow runs on Specrails' bundled Node (v22, ABI 127) and could not load the module. The workaround was a
  manual `npm rebuild`.
- **Tapflow's setup can't prepare a simulator or Java.** The setup ran before Xcode's license was accepted, and
  Xcode's tools refuse to run until it is. Both the simulator runtime download and Homebrew's JDK install
  failed, and the terminal printed the whole license.
- **No iOS app is found in a large project.** The detector skipped files over 512 KB, and real apps have
  multi-megabyte `project.pbxproj` files. It also required `SDKROOT = iphoneos` in the project file, which
  modular projects keep in `.xcconfig` files. The error never said why.
- **The Android debug build can't find its keystore.** Specrails opened from the Finder lacks the variables the
  person's shell profile exports. A signing config that reads its keystore path from one got an empty path and
  pointed at the module's own folder.

## What Changes

- **Installer:**
  - Sets PATH to Specrails' Node after the profile loads.
  - Checks the native module with that Node and rebuilds it if it does not load.
  - Asks before running `sudo xcodebuild -license accept` when the license is not accepted. `sudo` asks for the
    person's password.
- **Each start of Tapflow:** checks the native module with the Node that runs Tapflow and rebuilds it when
  needed. This fixes existing installs, and installs after the bundled Node changes. If the rebuild fails,
  Tapflow does not start and the card shows the reason.
- **Detector:**
  - Reads files up to 32 MB.
  - Accepts an application target whose iOS settings are the deployment target, the device family or an
    `.xcconfig` with `SDKROOT = iphoneos`.
  - The "no iOS app" message names each Xcode project and what it lacks.
- **Mobile builds and tests** (Gradle, xcodebuild, CocoaPods, Flutter) get the person's shell environment for
  the names the server lacks. It comes from an interactive login shell and is cached for 10 minutes.
- A failed build whose keystore is missing says where such a path usually comes from.

## Impact

- **Changed:**
  - `server/modules/tapflow/domain.ts` (installer script)
  - `adapters/process.ts` (native module repair)
  - `application.ts` (repair before start)
  - `mobile-project.ts` (detection, `explainNoIosApp`)
  - `adapters/mobile-build.ts` and `adapters/mobile-offer.ts`
- **New:** `adapters/user-shell-env.ts`.
