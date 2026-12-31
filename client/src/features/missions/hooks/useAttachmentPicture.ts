import { useCallback, useEffect, useState } from 'react'
import { fetchAgentAttachmentBlob, fetchPictureElsewhere, type PictureElsewhere } from '../lib/agent-api'

interface AttachmentPicture {
  /** An address of this window, for as long as whoever asked is on the screen. */
  src: string | null
  /** Why it could not be read. */
  error: string | null
}
const NOT_YET: AttachmentPicture = { src: null, error: null }

/** The picture of an attachment, asked for as everything of the app is: an address in the page would go without its key. */
export function useAttachmentPicture(conversationId: string | null | undefined, id: string | null): AttachmentPicture {
  const [picture, setPicture] = useState(NOT_YET)
  useEffect(() => {
    if (!conversationId || !id) return
    let isGone = false
    let src: string | null = null
    fetchAgentAttachmentBlob(conversationId, id)
      .then((blob) => {
        if (isGone) return
        src = URL.createObjectURL(blob)
        setPicture({ src, error: null })
      })
      .catch((error) => { if (!isGone) setPicture({ src: null, error: error instanceof Error ? error.message : String(error) }) })
    return () => {
      isGone = true
      if (src) URL.revokeObjectURL(src)
      setPicture(NOT_YET)
    }
  }, [conversationId, id])
  return picture
}

/** The same for one that is on another computer of the person. `error`: one word for why it did not come. Null `which`: it is not asked for. */
export function usePictureElsewhere(conversationId: string | null | undefined, which: PictureElsewhere | null, size: 'small' | 'large'): AttachmentPicture & { retry: () => void } {
  const [picture, setPicture] = useState(NOT_YET)
  const [tries, setTries] = useState(0)
  const { message, name, nth } = which ?? {}
  useEffect(() => {
    if (!conversationId || message === undefined || name === undefined || nth === undefined) return
    let isGone = false
    let src: string | null = null
    fetchPictureElsewhere(conversationId, { message, name, nth }, size)
      .then((blob) => {
        if (isGone) return
        src = URL.createObjectURL(blob)
        setPicture({ src, error: null })
      })
      .catch((error) => { if (!isGone) setPicture({ src: null, error: error instanceof Error ? error.message : String(error) }) })
    return () => {
      isGone = true
      if (src) URL.revokeObjectURL(src)
      setPicture(NOT_YET)
    }
  }, [conversationId, message, name, nth, size, tries])
  return { ...picture, retry: useCallback(() => setTries((count) => count + 1), []) }
}
