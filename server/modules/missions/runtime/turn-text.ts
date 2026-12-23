/**
 * What the agent says before a tool call and after it are two messages of one
 * turn, and the provider streams them with nothing in between. Returns the
 * delta that opens the second, with the paragraph break it lacks.
 */
export function afterToolCall(said: string, delta: string): string {
  if (!said.trim() || !delta) return delta
  const breaks = (/\n*$/.exec(said)?.[0].length ?? 0) + (/^\n*/.exec(delta)?.[0].length ?? 0)
  return '\n'.repeat(Math.max(0, 2 - breaks)) + delta
}
