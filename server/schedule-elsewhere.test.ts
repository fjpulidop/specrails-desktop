import { describe, expect, it, vi } from 'vitest'
import type { CloudProfiles } from './modules/cloud-profiles/runtime/service'
import { CloudError } from './modules/cloud-profiles/runtime/refusal'
import { computerNamed } from './schedule-elsewhere'

const computers = [
  { id: 'c-mac', name: 'Mac', here: true, state: 'approved' }, { id: 'c-pc', name: 'PC de casa', state: 'approved' }, { id: 'c-two', name: 'Twin', state: 'approved' }, { id: 'c-three', name: 'twin', state: 'approved' },
  { id: 'c-new', name: 'New', state: 'pending' }, { id: 'c-phone', name: 'Phone', phone: true, state: 'approved' }, { id: 'c-none', name: null, state: 'approved' },
]
const scheduleThere = vi.fn(), cloud = { view: () => ({ computers }), scheduleThere } as unknown as CloudProfiles

describe('the computer that a proposal names', () => {
  it('is one of the person, by its name or its id', () => {
    expect([computerNamed(cloud, 'pc DE casa'), computerNamed(cloud, 'c-none'), computerNamed(cloud, 'c-two')].map(one => one?.name)).toEqual(['PC de casa', 'c-none', 'Twin'])
    expect(computerNamed(cloud, 'mac')).toBeNull()
  })
  it.each(['Twin', 'New', 'Phone', 'nobody'])('is none when they say %s', name => { expect(computerNamed(cloud, name)).toBeUndefined() })
  it('is none without Cloud', () => { expect(computerNamed(null, 'Mac')).toBeUndefined() })
  it('is asked by its own routes, and whatever does not come back is one more refusal', async () => {
    const pc = computerNamed(cloud, 'c-pc')!
    scheduleThere.mockResolvedValueOnce({ status: 200, answer: { seen: 'x' } }); expect(await pc.ask('/preview', { do: 'add' })).toEqual({ status: 200, answer: { seen: 'x' } })
    expect(scheduleThere).toHaveBeenLastCalledWith('c-pc', { method: 'POST', path: '/preview', body: { do: 'add' } })
    scheduleThere.mockResolvedValueOnce({ no: 'there-off' }); expect(await pc.ask('/items', {})).toEqual({ status: 409, answer: { code: 'there-off', error: 'there-off' } })
    scheduleThere.mockRejectedValueOnce(new CloudError('offline')); expect(await pc.ask('/items', {})).toMatchObject({ status: 503, answer: { code: 'offline' } })
  })
})
