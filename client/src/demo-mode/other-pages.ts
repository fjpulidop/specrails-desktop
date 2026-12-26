/**
 * Some links of the app open another page: a pull request, Jira, somebody's site. The frame of the demo
 * may not, and the pull requests of an example lead nowhere. It says so, as a link that does nothing
 * looks broken.
 */
import { notInTheDemo } from './world/not-in-the-demo'

export function stayOnThisPage(say: () => void, on: Window = window): void {
  const isOutside = (address: string | URL): boolean => new URL(address, on.location.href).origin !== on.location.origin
  on.open = address => {
    // A window of the app itself: the screen that asked for it tells the person why there is none.
    if (!address || !isOutside(address)) throw new Error(notInTheDemo())
    say()
    return null
  }
  // After the app, which has its own way to follow some of them.
  on.document.addEventListener('click', event => {
    const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]')
    if (event.defaultPrevented || !link || link.hasAttribute('download') || !isOutside(link.href)) return
    event.preventDefault()
    say()
  })
}
