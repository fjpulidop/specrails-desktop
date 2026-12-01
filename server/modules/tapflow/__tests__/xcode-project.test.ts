import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { conflictFirstSide, jsonApplicationTargets, pbxprojConflictLines, readXcodeJsonProject, xcodeProjectProblem } from '../xcode-project'
import { createMobileBuilder, type StepRunner } from '../adapters/mobile-build'

const conflicted = `// !$*UTF8*$!
{
	productType = "com.apple.product-type.application";
	SDKROOT = iphoneos;
	objects = {
<<<<<<< HEAD
		A1 /* Cart.swift in Sources */ = {isa = PBXBuildFile; fileRef = A2; };
=======
		B1 /* Pay.swift in Sources */ = {isa = PBXBuildFile; fileRef = B2; };
>>>>>>> feature/pay
	};
}
`

describe('[spec:mobile-xcode-project/project-file-check] a damaged project.pbxproj', () => {
  it('names the conflict lines and how to resolve them', () => {
    expect(pbxprojConflictLines(conflicted)).toEqual([6])
    expect(xcodeProjectProblem('Shop.xcodeproj/project.pbxproj', conflicted, null)).toMatch(/^Shop\.xcodeproj\/project\.pbxproj has an unresolved merge conflict \(line 6\)\. Keep the entries of both sides/)
    expect(xcodeProjectProblem('Shop.xcodeproj/project.pbxproj', '{}', 'project.pbxproj: Unexpected character { at line 1')).toBe('Shop.xcodeproj/project.pbxproj is not a valid Xcode project file: project.pbxproj: Unexpected character { at line 1')
    expect(xcodeProjectProblem('x', '{}', null)).toBeNull()
  })

  it('stops the build before xcodebuild with that reason', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'pbx-'))
    fs.mkdirSync(path.join(repo, 'Shop.xcodeproj'))
    fs.writeFileSync(path.join(repo, 'Shop.xcodeproj', 'project.pbxproj'), conflicted)
    const ran: string[][] = []
    const runner: StepRunner = { run: async (step) => { ran.push([...step]); return { code: 0, tail: '' } } }
    const result = await createMobileBuilder({ runner, schemes: async () => ['Shop'], buildRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'pbx-build-')) })(repo, ['ios'], () => {})
    expect(result).toMatchObject({ outcome: 'failed', detail: expect.stringMatching(/unresolved merge conflict \(line 6\)/) })
    expect(ran.some((step) => step[0] === 'xcodebuild')).toBe(false)
    expect(await createMobileBuilder({ runner }).checkXcodeProject(repo)).toMatch(/line 6/)
  })
})

describe('[spec:xcode-json-project/json-project-build] a project stored as project.xcproj', () => {
  const json = `{
  // Xcode 27
  "files": [ { "kind": "group", "path": "Shop", "children": [ { "path": "Base.xcconfig", }, { "path": "a//b.swift" }, ], }, { "path": "Top.xcconfig" }, ],
  "targets": [
    { "name": "Shop", "product-type": "application", "build-settings": { "SDKROOT": "iphoneos", }, },
    { "name": "ShopKit", "product-type": "framework", },
    { "kind": "aggregate", },
  ], /* end */
  "build-settings": { "NOTE": "a \\"quoted\\", ] value", },
}`

  it('reads targets, build settings and .xcconfig paths from the JSON Xcode writes', () => {
    expect(readXcodeJsonProject(json)).toEqual({
      targets: [{ name: 'Shop', productType: 'application', buildSettings: { SDKROOT: 'iphoneos' } }, { name: 'ShopKit', productType: 'framework', buildSettings: {} }],
      buildSettings: { NOTE: 'a "quoted", ] value' },
      xcconfigs: ['Shop/Base.xcconfig', 'Top.xcconfig'],
    })
    expect(jsonApplicationTargets(json)).toEqual(['Shop'])
    for (const text of ['', 'x', '[]', '{}', '{ "targets": {} }', '// !$*UTF8*$!\n{ objects = {}; }']) expect(readXcodeJsonProject(text)).toBeNull()
    expect(jsonApplicationTargets('x')).toEqual([])
  })

  it('reads a conflicted file by its first side and says how to resolve it', () => {
    const conflicted = json.replace('    { "name": "ShopKit", "product-type": "framework", },\n', '<<<<<<< HEAD\n    { "name": "ShopKit", "product-type": "framework", },\n||||||| base\n=======\n    { "name": "Pay", "product-type": "application", },\n>>>>>>> feature/pay\n')
    expect(readXcodeJsonProject(conflicted)).toBeNull()
    expect(jsonApplicationTargets(conflictFirstSide(conflicted))).toEqual(['Shop'])
    expect(conflictFirstSide(json)).toBe(json)
    expect(xcodeProjectProblem('Shop.xcodeproj/project.xcproj', conflicted, null)).toBe('Shop.xcodeproj/project.xcproj has an unresolved merge conflict (line 6). Keep the entries of both sides, delete the <<<<<<< ======= >>>>>>> lines, then build again.')
  })

  it('stops the build before xcodebuild when the JSON project has conflict markers', async () => {
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'xcproj-'))
    fs.mkdirSync(path.join(repo, 'Shop.xcodeproj'))
    fs.writeFileSync(path.join(repo, 'Shop.xcodeproj', 'project.xcproj'), json.replace('  "targets": [\n', '<<<<<<< HEAD\n  "targets": [\n=======\n  "targets": [\n>>>>>>> feature/pay\n'))
    const ran: string[][] = []
    const runner: StepRunner = { run: async (step) => { ran.push([...step]); return { code: 0, tail: '' } } }
    const result = await createMobileBuilder({ runner, schemes: async () => ['Shop'], buildRoot: fs.mkdtempSync(path.join(os.tmpdir(), 'xcproj-build-')) })(repo, ['ios'], () => {})
    expect(result).toMatchObject({ outcome: 'failed', detail: expect.stringMatching(/project\.xcproj has an unresolved merge conflict \(line 4\)/) })
    expect(ran.some((step) => step[0] === 'xcodebuild')).toBe(false)
  })
})
