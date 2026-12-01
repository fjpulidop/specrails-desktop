## Why

Xcode 27 can store a project as `<Name>.xcodeproj/project.xcproj`, a JSON file (trailing commas allowed, files referenced by path), instead of `project.pbxproj`. Specrails only reads `project.pbxproj`, so a repository converted to the new format has "no iOS app": Test in Mobile Device refuses to start and tells the person to restore `project.pbxproj` from git, although `xcodebuild` opens the project.

Seen on 2026-11-30 with an iOS app whose Xcode projects were converted (Xcode 27.2): a mission agent asked to run the app was refused, and reported the project as broken.

## What Changes

- iOS app detection reads `project.xcproj` when a `.xcodeproj` has no `project.pbxproj`: an application target (`product-type: application`) built for iOS (`SDKROOT`, the iOS deployment target or device family in the project's or the target's build settings, or in the `.xcconfig` files its configurations name).
- The build reads the application targets, and so the scheme to build, from `project.xcproj`.
- The checks made before a build (the project file exists and can be read, a merge left conflict markers) apply to `project.xcproj` too.
- The "no iOS app" message no longer says that Xcode cannot open a project that has `project.xcproj`; when neither file exists it names both.
- The agents' guide names both project files where it warns about merges.
- A project with both files is read from `project.pbxproj`, as today.

Not in this change: writing or converting project files, and any other use of the new format (Specrails does not edit Xcode projects).

## Capabilities

### New Capabilities

- `xcode-json-project`: Specrails finds, checks and builds an iOS app whose Xcode project is stored as `project.xcproj`.

### Modified Capabilities

None. (The detection and build requirements are in the open changes `add-mobile-device-testing`, `add-xcode-project-check` and `fix-mobile-setup-on-new-macs`, not archived yet; this change adds the new format and does not restate them.)

## Impact

- `server/modules/tapflow/mobile-project.ts`: detection and the "no iOS app" reasons.
- `server/modules/tapflow/xcode-project.ts`: reading the JSON project (pure), conflict markers.
- `server/modules/tapflow/adapters/mobile-build.ts`: application targets, the project file checked before a build, the file size limit.
- `server/mcp/guide.ts`: one sentence.
- `server/modules/tapflow/README.md`, tests in `server/modules/tapflow/__tests__/` with a fixture in the new format.
- No database migration, no client change, no new dependency.
- Risk: the format is new and Specrails has few projects to learn it from; the reader takes what it needs (targets, product types, build settings, configuration files) and treats anything it cannot read as "could not be read", never as "no app".
