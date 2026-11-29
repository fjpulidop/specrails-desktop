import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { pbxprojConflictLines, xcodeProjectProblem } from '../xcode-project'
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
