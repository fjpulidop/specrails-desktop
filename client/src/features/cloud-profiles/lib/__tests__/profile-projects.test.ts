import { describe, expect, it } from 'vitest'
import { CLOUD_OFF } from '../cloud-store'
import { builtElsewhere, isProjectShown, needsAttention, orderAfterMove, remoteToClone, shownProfile, shownProjects, specBuiltElsewhere, unopenedProjects } from '../profile-projects'
import { cloudProject, cloudView, profile } from './cloud-fixtures'
import type { Buildable, BuildView } from '../types'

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

it('offers to clone only what the app can: a repository of GitHub', () => {
  const of = (remote: string | null) => remoteToClone({ ...cloudProject('c-api', 'work', null), remote })
  expect(['github.com/acme/api', 'gitlab.com/acme/api', 'github.com.example.test/acme/api', 'github-work/acme/api', null].map(of)).toEqual(['github.com/acme/api', null, null, null, null])
})

describe('moving one of the projects that are shown', () => {
  it('leaves the hidden ones where they were', () => {
    expect(orderAfterMove(['a', 'x', 'b', 'y', 'c'], ['a', 'b', 'c'], 2, 0)).toEqual(['c', 'x', 'a', 'y', 'b'])
    expect(orderAfterMove(['a', 'b', 'c'], ['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c'])
  })
})

describe('what another computer builds', () => {
  const on = (name: string, item: Buildable): BuildView => ({ projectId: 'shop', item, computer: { id: name, name, here: name === 'Here', lastSeenAt: null } })
  it('is what has a turn of its own there, only in its project and only when it is not this one', () => {
    const building = cloudView({ builds: [on('Office', { spec: 4 }), on('Office', { chain: 'K1' }), on('Here', { spec: 9 })] })
    expect(builtElsewhere(building, 'shop', { spec: 4 })?.computer.name).toBe('Office')
    expect(builtElsewhere(building, 'shop', { chain: 'K1' })?.computer.name).toBe('Office')
    expect(builtElsewhere(building, 'shop', { spec: 9 })).toBeNull()
    expect(builtElsewhere(building, 'blog', { spec: 4 })).toBeNull()
    expect(builtElsewhere(CLOUD_OFF, 'shop', { spec: 4 })).toBeNull()
  })
  it('is not a Spec because of its chain: only its own turn says so, and then what is taken is the whole chain', () => {
    const chain = on('Office', { chain: 'K1' })
    // It is being built here, or it is finished: the chain goes on there without it.
    expect(specBuiltElsewhere({ builds: [on('Here', { spec: 3 }), chain] }, 'shop', 3, 'K1')).toBeNull()
    expect(specBuiltElsewhere({ builds: [chain] }, 'shop', 1, 'K1')).toBeNull()
    expect(specBuiltElsewhere({ builds: [on('Office', { spec: 5 }), chain] }, 'shop', 5, 'K1')).toBe(chain)
    // By itself, or in a chain that another one moves: only the Spec.
    const own = on('Office', { spec: 5 })
    expect(specBuiltElsewhere({ builds: [own, chain] }, 'shop', 5)).toBe(own)
    expect(specBuiltElsewhere({ builds: [own, on('Laptop', { chain: 'K1' })] }, 'shop', 5, 'K1')).toBe(own)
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
