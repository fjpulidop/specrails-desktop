import { describe, expect, it } from 'vitest'
import { CLOUD_OFF } from '../cloud-store'
import { builtElsewhere, isProjectShown, needsAttention, orderAfterMove, shownProfile, shownProjects, unopenedProjects } from '../profile-projects'
import { cloudProject, cloudView, profile } from './cloud-fixtures'

const projects = [{ id: 'shop' }, { id: 'blog' }, { id: 'notes' }]
const cloud = cloudView({ projects: [cloudProject('c-shop', 'work', 'shop'), cloudProject('c-api', 'work', null), cloudProject('c-old', 'home', 'removed-here')], profiles: [profile('work', 'Work'), profile('home', 'Home')] })

describe('the projects a profile shows', () => {
  it('is every one of them, the same list, while it is switched off or all are chosen', () => {
    expect(shownProfile(CLOUD_OFF)).toBe('all')
    expect(shownProjects(projects, 'all', cloud.projects)).toBe(projects)
    expect(unopenedProjects(projects, 'all', CLOUD_OFF.projects)).toEqual([])
  })
  it('is the ones in no profile for Local, and its own for a profile', () => {
    expect(shownProjects(projects, 'local', cloud.projects).map(({ id }) => id)).toEqual(['blog', 'notes'])
    expect(shownProjects(projects, 'work', cloud.projects).map(({ id }) => id)).toEqual(['shop'])
    expect(isProjectShown('work', cloud.projects, 'blog')).toBe(false)
  })
  it('names those of the profile that are not on this computer, also one that was removed from it', () => {
    expect(unopenedProjects(projects, 'work', cloud.projects).map(({ id }) => id)).toEqual(['c-api'])
    expect(unopenedProjects(projects, 'home', cloud.projects).map(({ id }) => id)).toEqual(['c-old'])
    expect(unopenedProjects(projects, 'local', cloud.projects)).toEqual([])
  })
  it('shows everything when the chosen profile is gone', () => {
    expect(shownProfile({ ...cloud, active: 'deleted' })).toBe('all')
  })
})

describe('moving one of the projects that are shown', () => {
  it('leaves the hidden ones where they were', () => {
    expect(orderAfterMove(['a', 'x', 'b', 'y', 'c'], ['a', 'b', 'c'], 2, 0)).toEqual(['c', 'x', 'a', 'y', 'b'])
    expect(orderAfterMove(['a', 'b', 'c'], ['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
  })
})

describe('what another computer builds', () => {
  const at = (here: boolean) => ({ id: 'x', name: 'Office', here, lastSeenAt: null })
  it('is found by the Spec or by its chain, only in its project and only when it is not this one', () => {
    const building = cloudView({ builds: [{ projectId: 'shop', item: { spec: 4 }, computer: at(false) }, { projectId: 'shop', item: { chain: 'K1' }, computer: at(false) }, { projectId: 'shop', item: { spec: 9 }, computer: at(true) }] })
    expect(builtElsewhere(building, 'shop', [{ spec: 4 }])?.computer.name).toBe('Office')
    expect(builtElsewhere(building, 'shop', [{ spec: 5 }, { chain: 'K1' }])).not.toBeNull()
    expect(builtElsewhere(building, 'shop', [{ spec: 9 }])).toBeNull()
    expect(builtElsewhere(building, 'blog', [{ spec: 4 }])).toBeNull()
    expect(builtElsewhere(CLOUD_OFF, 'shop', [{ spec: 4 }])).toBeNull()
  })
})

it('asks for the person only for what they alone can solve', () => {
  expect(needsAttention(cloudView())).toBe(false)
  expect(needsAttention(cloudView({ profiles: [profile('work', 'Work', { state: 'offline', pending: 3 })] }))).toBe(false)
  expect(needsAttention(cloudView({ profiles: [profile('work', 'Work', { state: 'attention' })] }))).toBe(true)
  expect(needsAttention(cloudView({ session: 'waiting' }))).toBe(true)
  // Another key is the person's to look at; one that is being removed again is not.
  expect(needsAttention(cloudView({ untrusted: [{ id: 'x', name: 'Office', why: 'other_key' }] }))).toBe(true)
  expect(needsAttention(cloudView({ untrusted: [{ id: 'x', name: 'Office', why: 'removed' }, { id: 'y', name: 'New', why: 'unknown' }] }))).toBe(false)
  expect(needsAttention(cloudView({ computers: [{ id: 'n', name: 'New', platform: 'linux', state: 'pending', here: false, lastSeenAt: '', letters: 'KQXM' }] }))).toBe(true)
})
