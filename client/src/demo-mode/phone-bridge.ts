/**
 * A phone on the page around the demo: the Companion app itself, in its own frame. The page passes
 * the frames between them as they are (`specrails-demo:phone`), as the link of a paired phone would.
 * What answers them (`companion/door.ts`) carries the server's MCP tools: it is loaded when a phone
 * says hello, so a scene without one never pays for it.
 */
import type { CompanionDoor, OpenCompanionDoor, PhoneFrame } from './companion/protocol'

const FRAME = 'specrails-demo:phone'
// By pattern: the app's own program does not include the server's code, which has its own (`tsconfig.demo.json`).
const doors = import.meta.glob<{ openCompanionDoor: OpenCompanionDoor }>('./companion/door.ts')

export function welcomePhone(): void {
  const send = (frame: object): void => window.parent.postMessage({ type: FRAME, frame: JSON.stringify(frame) }, '*')
  let door: Promise<CompanionDoor> | null = null
  const open = async (): Promise<CompanionDoor> => (await doors['./companion/door.ts']!()).openCompanionDoor(send)
  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: string; frame?: unknown } | null
    if (event.source !== window.parent || data?.type !== FRAME || typeof data.frame !== 'string') return
    let frame: PhoneFrame
    try { frame = JSON.parse(data.frame) as PhoneFrame } catch { return }
    door ??= open()
    void door.then(opened => { if (frame.type === 'hello') send({ type: 'hello' }); else opened.receive(frame) })
  })
}
