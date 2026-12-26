/**
 * What a person reads calls things by the names they know: `#12`, not `spec:shop/12`. The phone shows the words of an
 * answer as they come, and a client's own dialog asks the person with them. An assistant keeps the reference: it is what
 * it calls with.
 */
import type { V2Envelope } from './envelope'
import type { Translate } from './lang'

const REF = /\b(?:spec:([\w.~%-]+)\/(\d+)|chain:([\w.~%-]+)\/(K\d+)|mission:([\w-]+))/g

export interface Known {
  t: Translate
  /** The title of a mission, or null when it has none. */
  mission(id: string): string | null
  /** The name of a project, by its slug, where nothing else says which one it is. */
  project?(slug: string): string
}

export const spoken = (text: string, { t, mission, project }: Known): string => text.replace(REF, (_ref, ofSpec: string | undefined, spec: string | undefined, ofChain: string | undefined, chain: string | undefined, id: string | undefined) => {
  if (id !== undefined) { const title = mission(id); return title ? t('missions.word.named', { title }) : t('missions.word.untitled') }
  const name = spec === undefined ? String(chain) : `#${spec}`
  return project ? `${name} (${project((ofSpec ?? ofChain)!)})` : name
})

/** An answer as a phone shows it: its words, what a yes would do and why something waits. What it is called with stays as it is. */
export function spokenAnswer(envelope: V2Envelope, known: Known): V2Envelope {
  const say = (text: string): string => spoken(text, known), summary = say(envelope.summary)
  if (envelope.ok) return { ...envelope, summary, ...(envelope.warnings ? { warnings: envelope.warnings.map(say) } : {}) }
  const { error } = envelope, preview = error.preview as { effect?: unknown } | undefined
  return { ...envelope, summary, error: { ...error, message: say(error.message), ...(typeof preview?.effect === 'string' ? { preview: { ...preview, effect: say(preview.effect) } } : {}) } }
}
