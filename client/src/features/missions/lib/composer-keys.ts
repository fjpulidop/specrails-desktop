/**
 * Keyboard chords of the mission composer, in one place so the composer, the
 * `/help` panel and the shortcuts cheatsheet say the same thing. Keys are
 * written the macOS way (⌘, ⌥, ⇧, ↵); `keyboardLabel` turns them into Ctrl /
 * Alt / Shift / Enter off macOS.
 */
import { isMacKeyboard } from '../../../lib/keyboard-label'

/** Esc once asks to interrupt; the turn stops after this grace, or at once on a second Esc. */
export const INTERRUPT_GRACE_MS = 1_500

/** ⌘↵ on macOS, Ctrl+Enter elsewhere: send whatever the palette shows. */
export function isSendChord(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = isMacKeyboard()): boolean {
  if (event.key !== 'Enter' || event.altKey || event.shiftKey) return false
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

/** ⌘K on macOS, Ctrl+K elsewhere: focus the mission composer (again: the command palette). */
export function isFocusComposerChord(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = isMacKeyboard()): boolean {
  if (event.key.toLowerCase() !== 'k' || event.altKey || event.shiftKey) return false
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

/** Places where ⌘K keeps its own meaning (a dialog's palette, a terminal's clear, a code editor). */
export function keepsOwnCommandK(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.closest !== 'function') return false
  return !!el.closest('[role="dialog"], .xterm, .specrails-xterm-container, .monaco-editor, .cm-editor, [data-code-editor]')
}

export interface ComposerShortcut {
  keys: string
  /** i18n key in the `agent` namespace. */
  labelKey: string
}

/** What the composer answers to, in the order `/help` lists it. */
export const COMPOSER_SHORTCUTS: readonly ComposerShortcut[] = [
  { keys: '↵', labelKey: 'keys.send' },
  { keys: '⌘↵', labelKey: 'keys.sendChord' },
  { keys: '⇧↵', labelKey: 'keys.newLine' },
  { keys: 'Esc', labelKey: 'keys.interrupt' },
  { keys: '↑', labelKey: 'keys.editQueued' },
  { keys: '⌘K', labelKey: 'keys.focusComposer' },
  { keys: '⇧⇥', labelKey: 'keys.cycleTier' },
  { keys: '⌥1–9', labelKey: 'keys.pickReply' },
]
