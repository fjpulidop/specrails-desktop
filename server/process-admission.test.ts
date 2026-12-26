import { afterEach, describe, expect, it } from 'vitest'
import {
  assertProcessAdmission,
  beginAppProcessQuiescence,
  beginProjectProcessQuiescence,
  captureProcessAdmission,
  isAppClosing,
  openProjectProcessAdmission,
  resetProcessAdmissionForTests,
} from './process-admission'
import { spawnAiCli } from './util/cli-prompt'

afterEach(() => resetProcessAdmissionForTests())

describe('process admission', () => {
  it('invalidates an in-flight project continuation before teardown yields', () => {
    const lease = captureProcessAdmission('project-a')

    beginProjectProcessQuiescence('project-a')

    expect(lease.isCurrent()).toBe(false)
    expect(() => lease.assertCurrent()).toThrow(/closed for project project-a/)
    expect(() => assertProcessAdmission('project-a')).toThrow(/closed/)
    expect(() => assertProcessAdmission('project-b')).not.toThrow()
  })

  it('uses a new generation when a project context is hydrated again', () => {
    const stale = captureProcessAdmission('project-a')
    beginProjectProcessQuiescence('project-a')
    openProjectProcessAdmission('project-a')

    expect(stale.isCurrent()).toBe(false)
    expect(captureProcessAdmission('project-a').isCurrent()).toBe(true)
  })

  it('closes every project and generic process spawn during app shutdown', () => {
    const generic = captureProcessAdmission()
    const project = captureProcessAdmission('project-a')
    beginProjectProcessQuiescence('project-c')
    expect(isAppClosing()).toBe(false)

    beginAppProcessQuiescence()

    expect(isAppClosing()).toBe(true)
    expect(generic.isCurrent()).toBe(false)
    expect(project.isCurrent()).toBe(false)
    expect(() => assertProcessAdmission()).toThrow(/application shutdown/)
    expect(() => assertProcessAdmission('project-b')).toThrow(/closed/)
    expect(() => spawnAiCli('definitely-not-a-real-binary', [])).toThrow(/application shutdown/)
  })
})

describe('awaitProcessAdmission', () => {
  it('waits for a project that is still hydrating and refuses at once during shutdown', async () => {
    const admission = await import('./process-admission')
    admission.resetProcessAdmissionForTests()
    admission.beginProjectProcessQuiescence('hydrating')
    let admitted = false
    const pending = admission.awaitProcessAdmission('hydrating', 5_000).then(() => { admitted = true })
    await Promise.resolve()
    expect(admitted).toBe(false)
    admission.openProjectProcessAdmission('hydrating')
    await pending
    expect(admitted).toBe(true)
    await expect(admission.awaitProcessAdmission('open-project')).resolves.toBeUndefined()
    admission.beginProjectProcessQuiescence('stuck')
    await expect(admission.awaitProcessAdmission('stuck', 20)).rejects.toThrow(/closed for project stuck/)
    admission.beginAppProcessQuiescence()
    await expect(admission.awaitProcessAdmission('hydrating', 5_000)).rejects.toThrow(/Process admission is closed/)
    admission.resetProcessAdmissionForTests()
  })
})
