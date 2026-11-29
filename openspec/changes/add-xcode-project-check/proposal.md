## Why

`project.pbxproj` is where iOS teams' merges hurt: two branches adding files leave conflict markers, and xcodebuild
only says the project "is damaged and cannot be opened". Agents add files to Xcode projects often.

## What Changes

- Before an iOS build (Test in Mobile Device, live reload) and before XCTest, every `*.xcodeproj/project.pbxproj` of
  the app is checked for merge conflict markers; the build stops at once naming the file, the lines and how to resolve
  them (keep both sides' entries, their IDs are unique).
- The guides tell agents to leave the project file alone when the project uses Xcode 16 synchronized folders, to change
  only the entries a new file needs otherwise, and how to resolve a conflict the build names.

## Impact

- New: `server/modules/tapflow/xcode-project.ts`. Changed: mobile builder (check, exposed to the tests runner), guides.
