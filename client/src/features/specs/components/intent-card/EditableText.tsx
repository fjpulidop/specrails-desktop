import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '../../../../lib/utils'

const FIELD = 'block w-full resize-none rounded-control border border-transparent bg-transparent px-2 py-1 text-body text-foreground placeholder:text-muted-foreground transition-colors hover:border-border focus-visible:border-input focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 read-only:hover:border-transparent'

/** Text the person edits in place: it saves when they leave the field (or press ⌘↵), and follows the Spec while they are not in it. */
export function EditableText({ value, onCommit, label, placeholder, multiline = true, keepEmpty = false, autoFocus, onLeave, className, testId }: {
  value: string
  onCommit: (next: string) => void
  label: string
  placeholder?: string
  /** False: it is one sentence, and Enter says it. */
  multiline?: boolean
  /** Left empty, it says what it said: there is another way to remove it. */
  keepEmpty?: boolean
  autoFocus?: boolean
  /** They left it as it was. With something changed it stays, until what they said is part of the Spec. */
  onLeave?: () => void
  className?: string
  testId?: string
}) {
  const [draft, setDraft] = useState(value)
  const editing = useRef(false)
  /** Escape: what they typed is not said. */
  const left = useRef(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  // What the agent (or another window) changed shows at once, unless the person is typing here.
  useEffect(() => { if (!editing.current) setDraft(value) }, [value])
  useEffect(() => {
    if (!autoFocus) return
    ref.current?.focus()
    ref.current?.setSelectionRange(value.length, value.length)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, when it appears
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`
  }, [draft])
  // Measured while hidden or collapsed (a plan strip opening, a narrow pane) the height stays a sliver
  // and the text looks empty: measure again whenever the field's width changes.
  useEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return
    let width = node.clientWidth
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return
      width = node.clientWidth
      node.style.height = 'auto'
      node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const commit = (): void => {
    editing.current = false
    const next = left.current ? value.trim() : draft.trim()
    left.current = false
    if (next !== value.trim() && (next || !keepEmpty)) { onCommit(next); return }
    setDraft(value)
    onLeave?.()
  }
  return (
    <textarea
      ref={ref}
      rows={1}
      value={draft}
      aria-label={label}
      placeholder={placeholder}
      data-testid={testId}
      onFocus={() => { editing.current = true }}
      onChange={(event) => setDraft(multiline ? event.target.value : event.target.value.replace(/\n/g, ' '))}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Escape') { event.stopPropagation(); left.current = true; event.currentTarget.blur() }
        // While a word is being composed, Enter chooses it.
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229 && (!multiline || event.metaKey || event.ctrlKey)) { event.preventDefault(); event.currentTarget.blur() }
      }}
      className={cn(FIELD, className)}
    />
  )
}
