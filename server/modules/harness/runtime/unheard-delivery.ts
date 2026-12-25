/**
 * A delivery can take longer than the call that asked for it waits. The agent then asks again;
 * but if it ends its turn instead, nothing would tell it how the delivery ended, and the person
 * would take the work for ready. The end goes to it in a turn of its own.
 */
const LOOK_EVERY_MS = 2_000
/** Whoever waits to be told how the delivery under each key ends. */
const waiting = new Map<string, symbol>()

/** Whoever asked for the delivery under `key` has its answer, or asks again and will have it there: nothing else is told. */
export function deliveryAnswered(key: string): void { waiting.delete(key) }

/** `ended`: what to say once the delivery ends; nothing when there is nothing to say. It is said when the agent is not at work, unless it asks again before. */
export function tellHowItEnds(key: string, ended: Promise<string | undefined>, agent: { busy: () => boolean; say: (text: string) => void }, everyMs = LOOK_EVERY_MS): void {
  const mine = Symbol(key)
  waiting.set(key, mine)
  const look = (text: string): void => {
    if (waiting.get(key) !== mine) return
    if (agent.busy()) { setTimeout(look, everyMs, text).unref(); return }
    waiting.delete(key)
    agent.say(text)
  }
  void ended.catch(() => undefined).then(text => { if (text) look(text); else if (waiting.get(key) === mine) waiting.delete(key) })
}
