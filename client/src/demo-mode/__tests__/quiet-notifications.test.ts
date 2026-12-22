import { afterEach, describe, expect, it, vi } from 'vitest'
import { showNativeNotification } from '../../lib/attention/native-notify'
import { refuseNotifications } from '../quiet-notifications'

describe('the notifications of the demo', () => {
  const original = Object.getOwnPropertyDescriptor(window, 'Notification')
  afterEach(() => { if (original) Object.defineProperty(window, 'Notification', original); else Reflect.deleteProperty(window, 'Notification') })

  it('never ask the visitor for permission', async () => {
    const asked = vi.fn(() => Promise.resolve('granted' as NotificationPermission))
    Object.defineProperty(window, 'Notification', { configurable: true, value: Object.assign(vi.fn(), { permission: 'default', requestPermission: asked }) })
    refuseNotifications()
    expect(await showNativeNotification({ title: 'A Spec needs you', body: 'Card payments' })).toBe(false)
    expect(asked).not.toHaveBeenCalled()
  })
})
