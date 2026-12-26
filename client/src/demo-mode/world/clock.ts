/** The demo's minute lasts five seconds: what an agent takes is told as what a build of its size takes. Every moment here is a `performance.now()`. */
const FASTER = 12

export const tookMs = (from: number, to = performance.now()): number => Math.round((to - from) * FASTER)
/** When it began, for whoever counts from then. */
export const sinceThen = (from: number): string => new Date(Date.now() - tookMs(from)).toISOString()
/** What was already going on when the scene opened. */
export const minutesAgo = (minutes: number): number => performance.now() - minutes * 60_000 / FASTER
