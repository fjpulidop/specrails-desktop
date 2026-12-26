/** The gateway's event bus, in a page: the page's door gives it what changes. */
type Listener = (message: never) => void
const listeners = new Set<Listener>()
export class MobileEventBus {
  onMessage(listener: Listener): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }
  publish(message: unknown): void { for (const listener of [...listeners]) listener(message as never) }
}
const bus = new MobileEventBus()
export const getMobileEventBus = (): MobileEventBus => bus
