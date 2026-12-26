import { useActiveLive, usePieceCalls, usePieceText } from '../useAgentLive'

/** The person's turn that runs in the open mission: what it is saying, or the calls it is making. */
export function useLiveTurn() {
  const live = useActiveLive()
  const id = live.turn?.piece?.id ?? ''
  return { ...live, text: usePieceText(id) ?? '', calls: usePieceCalls(id) }
}
