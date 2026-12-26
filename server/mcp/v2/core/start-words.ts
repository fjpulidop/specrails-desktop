import type { NotStartedWhy } from '../../../modules/specs/domain/intent-card'
import { oneLine } from './envelope'
import { hasMessage, type Message } from './lang'

/** What some of them name, from the first detail of the refusal. */
const NAMED: Record<string, string> = { 'built-elsewhere': 'computer', 'delivered-elsewhere': 'computer', 'mission-elsewhere': 'computer', 'earlier-work-elsewhere': 'number' }

/** Why a building could not start, as a part of a sentence: as the window tells it when it has words for what refused it, else as it came. */
export function startWords({ reason, code = '', details = [] }: NotStartedWhy): string | Message {
  if (code === 'no-repository') return details.length ? { key: `core.start.no-repository_${details.length === 1 ? 'one' : 'other'}`, params: { specs: details.map(id => `#${id}`).join(', ') } } : { key: 'core.start.no-git-repository' }
  const key = `core.start.${code}`, name = Object.hasOwn(NAMED, code) ? NAMED[code] : undefined, [first = ''] = details
  return hasMessage(key) && (!name || first) ? { key, params: name ? { [name]: oneLine(first, 80) } : {} } : reason
}
