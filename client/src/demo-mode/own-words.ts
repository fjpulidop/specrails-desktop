/**
 * What needs an account, or the visitor's own computer, the demo says no to in its own words. The app tells whatever was refused as
 * something that failed; here nothing has failed, so it is said as a note, and by itself.
 */
import { toast } from 'sonner'

const own = new Set<string>()
/** A sentence of the demo, for the refusal that carries it. */
export function inOwnWords(sentence: string): string { own.add(sentence); return sentence }

/** Installed before the app loads. */
export function tellOwnWordsAsNotes(): void {
  const { error } = toast
  const tell: typeof error = (title, options) => {
    const said = options?.description
    return typeof said === 'string' && own.has(said) ? toast.info(said, { ...options, description: undefined }) : error(title, options)
  }
  Object.assign(toast, { error: tell })
}
