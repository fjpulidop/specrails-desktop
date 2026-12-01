## Context

Three places read `<Name>.xcodeproj/project.pbxproj`, all in `server/modules/tapflow/`:

| Place | Use |
| --- | --- |
| `mobile-project.ts` `iosAppProblem` | is this project an iOS app (regular expressions over the pbxproj text), and why not |
| `adapters/mobile-build.ts` `schemeMemory` | the file whose change date invalidates the remembered scheme; the application targets when `xcodebuild -list` answers nothing |
| `adapters/mobile-build.ts` `xcodeProjectCheck` + `xcode-project.ts` | merge conflict markers before a build |

Xcode 27 can store the project as `project.xcproj`. What a project written by Xcode 27.2 shows:

- JSON with trailing commas. No comments were seen.
- Top level: `configurations` (`[{ name, file: "id:…" }]`), `files` (a tree of `{ kind?, path, id?, children? }`), `targets`, `build-settings` (a flat object: `"SDKROOT": "iphoneos"`, values are strings or arrays of strings).
- A target: `name`, `product-type` (`application`, `bundle.unit-test`, `bundle.ui-testing`, `app-extension`; an aggregate target has `kind: "aggregate"` and no `product-type`), `build-settings` (flat, keys can carry conditions: `"DEVELOPMENT_TEAM[sdk=iphoneos*]"`).
- `.xcconfig` files are entries of the `files` tree; group paths can be relative (`../../Configurations`).

`xcodebuild` builds these projects with the same arguments as before; only what Specrails reads by itself changes.

## Goals / Non-Goals

**Goals:**

- A project stored as `project.xcproj` is detected, checked and built like one stored as `project.pbxproj`.
- A file Specrails cannot parse reads as "could not be read", never as "no app".
- No change for projects with `project.pbxproj`.

**Non-Goals:**

- Writing, converting or validating the whole format.
- Resolving every build setting the way Xcode does (conditions, inheritance, `.xcconfig` includes).

## Decisions

### 1. One pure reader in `xcode-project.ts`

```ts
export const XCODE_PROJECT_FILES = ['project.pbxproj', 'project.xcproj'] as const
export interface XcodeJsonTarget { name: string; productType: string | null; buildSettings: Record<string, unknown> }
export interface XcodeJsonProject { targets: XcodeJsonTarget[]; buildSettings: Record<string, unknown>; xcconfigs: string[] }
export function readXcodeJsonProject(text: string): XcodeJsonProject | null
export function jsonApplicationTargets(text: string): string[]
```

`readXcodeJsonProject` removes trailing commas (and `//` and `/* */` comments, in case Xcode writes them) outside strings with a small scanner, then `JSON.parse`. It returns null when the text is not an object with a `targets` array. `xcconfigs` are the `path` values ending in `.xcconfig` found anywhere in the `files` tree, each with the group paths above it joined.

Alternative considered: a JSON5 dependency. Rejected: one more package in the sidecar for a comma rule.

### 2. Which file is the project

`project.pbxproj` when it exists (today's behaviour, and what an older Xcode reads); otherwise `project.xcproj`. The same order in detection, the scheme memory and the conflict check.

### 3. Detection (`iosAppProblem`)

For a JSON project:

1. not parsed → "`<proj>/project.xcproj` could not be read (it is not the JSON Xcode writes)."
2. no target with `product-type: "application"` → the existing "no application target" message.
3. iOS when a build setting of the project or of an application target says so: key `SDKROOT` (ignoring a `[condition]`) with a value starting `iphone`, key `IPHONEOS_DEPLOYMENT_TARGET`, key `TARGETED_DEVICE_FAMILY`, or `SUPPORTED_PLATFORMS` naming `iphone`.
4. `SDKROOT` is `macosx` and nothing says iOS → the existing macOS message.
5. else the `.xcconfig` files named in the tree, found with the same folder search as today → iOS when one sets an iOS setting.
6. else the existing "no build setting says it is for iOS" message.

Only application targets and the project are looked at: a test bundle or an extension with an iOS setting does not make an app.

When neither file exists: "`<proj>` has no project.pbxproj or project.xcproj (it has …)." The sentence "Xcode cannot open it either: restore the file from git" stays for that case only.

### 4. Build

- `schemeMemory` stats the project file chosen in decision 2; the application-target fallback uses `jsonApplicationTargets` for a JSON project.
- `xcodeProjectCheck` reads the chosen file. Conflict markers are found the same way (lines starting `<<<<<<< `). The advice for a JSON project does not mention sections and IDs: "Keep the entries of both sides, delete the <<<<<<< ======= >>>>>>> lines, then build again."

### 5. Tests

A fixture in the new format, reduced from the real shape (no names from the real project): an app target, a test bundle, an aggregate target, trailing commas, a conditional key, an `.xcconfig` in a group with a relative path. Cases: detected as iOS by `SDKROOT`, by the deployment target alone, by an `.xcconfig`; a framework-only project; a macOS app; unparsable text; both files present (pbxproj wins); neither file; application targets for the scheme; conflict markers.

## Risks / Trade-offs

- [Few projects as the reference for a new format] → the reader takes five fields and tolerates the rest; a shape it does not know reads as "could not be read", with the file named.
- [Xcode may change the format] → the reader is one function; `xcodebuild` stays the authority for the build itself.
- [A `.xcconfig` reached only through `#include`] → not followed, as with pbxproj today.
