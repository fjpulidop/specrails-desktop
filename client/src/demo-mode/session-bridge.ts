/**
 * The terminal of the page around the demo (`world/agent-session.ts`): the demo tells it everything
 * it has to show (`specrails-demo:session`), and it sends back what the person writes in it
 * (`specrails-demo:prompt`) and what they answer (`specrails-demo:answer`).
 */
import { agentSession, type SessionState } from './world/agent-session'

export function shareSession(): void {
  if (!agentSession.active) return
  const send = (session: SessionState): void => window.parent.postMessage({ type: 'specrails-demo:session', session }, '*')
  agentSession.onChange(send)
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window.parent) return
    const data = event.data as { type?: string; text?: unknown; yes?: unknown } | null
    if (data?.type === 'specrails-demo:prompt' && typeof data.text === 'string') void agentSession.prompt(data.text)
    else if (data?.type === 'specrails-demo:answer') agentSession.answer(data.yes === true)
  })
  send(agentSession.state)
}
