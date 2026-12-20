/**
 * The order of the board's Specs as the person dragged them, per project:
 * loaded when the project changes and saved on every change.
 */
import { useCallback, useEffect, useState } from 'react'
import { loadSpecOrder, saveSpecOrder } from '../lib/spec-order'

export type SpecOrderUpdater = (updater: (prev: number[] | null) => number[] | null) => void

export function useSpecOrder(activeProjectId: string | null): { specOrderIds: number[] | null; updateSpecOrder: SpecOrderUpdater } {
  const [specOrderIds, setSpecOrderIds] = useState<number[] | null>(() => loadSpecOrder(activeProjectId))

  useEffect(() => { setSpecOrderIds(loadSpecOrder(activeProjectId)) }, [activeProjectId])

  const updateSpecOrder: SpecOrderUpdater = useCallback((updater) => {
    setSpecOrderIds((prev) => {
      const next = updater(prev)
      saveSpecOrder(activeProjectId, next)
      return next
    })
  }, [activeProjectId])

  return { specOrderIds, updateSpecOrder }
}
