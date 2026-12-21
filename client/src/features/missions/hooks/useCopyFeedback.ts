import { useEffect, useRef, useState } from 'react'

/** Clipboard write with a short-lived "copied" flag (announced, not just drawn). */
export function useCopyFeedback(): { copied: boolean; failed: boolean; copy: (text: string) => Promise<void> } {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const [failed, setFailed] = useState(false)
  const copy = async (text: string): Promise<void> => {
    if (timer.current) clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(text)
      setFailed(false)
      setCopied(true)
      timer.current = setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard unavailable: say so instead of silently doing nothing.
      setCopied(false)
      setFailed(true)
      timer.current = setTimeout(() => setFailed(false), 1500)
    }
  }
  return { copied, failed, copy }
}
