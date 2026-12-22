/**
 * The demo never asks to notify: in a page, the browser would ask the visitor on behalf of the
 * whole site. To the app it is a person who said no, so it keeps to what it shows inside.
 */
export function refuseNotifications(on: Window = window): void {
  class Refused extends EventTarget {
    static readonly permission: NotificationPermission = 'denied'
    static requestPermission(): Promise<NotificationPermission> { return Promise.resolve('denied') }
  }
  Object.defineProperty(on, 'Notification', { configurable: true, value: Refused })
}
