// Who is behind a call to the app's own routes. The window (and the CLI) call them with the master
// token and nothing else. Whatever reaches the same routes from inside the app (MCP, a phone, the
// agent of a mission, an order of another computer) is marked by the internal client, so that a route
// can tell them apart. The mark is signed with a key that is made when the process starts and never
// leaves it: not in a file, an environment, a log or an answer.

import { createHmac, randomBytes } from 'crypto'
import type { NextFunction, Request, Response } from 'express'
import { safeEqual } from './auth'
import { AGENT, PERSON, SPECRAILS, type ChangeAuthor } from './modules/specs/domain/spec-history'

/** `app`: Specrails itself, carrying out something it was already told to do. */
export type MarkedCaller =
  | { kind: 'app' }
  | { kind: 'agent'; mission: string | null }
  | { kind: 'mcp' }
  | { kind: 'phone'; device: string }
  | { kind: 'order'; device: string }
  /** What the person left for an hour. `item`: the row it is for, which the history of the Spec keeps. */
  | { kind: 'schedule'; item?: string }
export type Caller = { kind: 'window' } | MarkedCaller

export const CALLER_HEADER = 'x-specrails-caller'

const key = randomBytes(32)
const signed = (told: string): string => createHmac('sha256', key).update(told).digest('base64url')

/** The header that says who a call of the app to itself is for. */
export function callerMark(caller: MarkedCaller): Record<string, string> {
  const told = Buffer.from(JSON.stringify(caller)).toString('base64url')
  return { [CALLER_HEADER]: `${told}.${signed(told)}` }
}

/** A mark that this process did not make. */
export class WrongCallerMark extends Error {
  constructor() { super('The mark that says who makes this call is not valid.'); this.name = 'WrongCallerMark' }
}

/** Who makes a request. Without a mark it is the window; a mark that is not ours throws and is never taken for the window. */
export function callerOf(req: Pick<Request, 'headers'>): Caller {
  const mark = req.headers[CALLER_HEADER]
  if (mark === undefined) return { kind: 'window' }
  const [told, signature, ...rest] = typeof mark === 'string' ? mark.split('.') : []
  if (!told || !signature || rest.length || !safeEqual(signature, signed(told))) throw new WrongCallerMark()
  return JSON.parse(Buffer.from(told, 'base64url').toString('utf8')) as MarkedCaller
}

/** Mounted before every route of the app, after its token is checked: a wrong mark goes no further. */
export function refuseWrongCaller(req: Request, res: Response, next: NextFunction): void {
  try { callerOf(req) } catch (error) {
    if (!(error instanceof WrongCallerMark)) throw error
    res.status(403).json({ error: 'wrong_caller', detail: error.message })
    return
  }
  next()
}

/** The person, sitting at this computer: its window, or their own assistant, which asks them first. */
export const isPersonHere = (req: Pick<Request, 'headers'>): boolean => ['window', 'mcp'].includes(callerOf(req).kind)

/** For what only that person decides. */
export function onlyPersonHere(req: Request, res: Response, next: NextFunction): void {
  if (isPersonHere(req)) next()
  else res.status(403).json({ error: 'person-only', detail: 'Only the person, at this computer, decides this.' })
}

/** For what the person decides wherever they are: also from their phone, or from another of their computers. */
export function onlyPerson(req: Request, res: Response, next: NextFunction): void {
  if (!['agent', 'app', 'schedule'].includes(callerOf(req).kind)) next()
  else res.status(403).json({ error: 'person-only', detail: 'Only the person decides this.' })
}

/**
 * For what the person decides with the thing in front of them: here, on their phone, or in words that the agent of their
 * mission passes on, which whoever answers looks for (`person-words.ts`). An order was given in front of another computer.
 */
export function onlyPersonOrTheirWords(req: Request, res: Response, next: NextFunction): void {
  if (!['app', 'order', 'schedule'].includes(callerOf(req).kind)) next()
  else res.status(403).json({ error: 'person-only', detail: 'Only the person decides this, with it in front of them.' })
}

/** Who a request changes a Spec for, in its history. What the body says of who worded it (`by`) is another thing. */
export function changeAuthor(req: Pick<Request, 'headers'>): ChangeAuthor {
  const caller = callerOf(req)
  switch (caller.kind) {
    case 'window': return PERSON
    case 'app': return SPECRAILS
    case 'agent': return AGENT
    case 'mcp': return { actor: 'person', via: 'mcp' }
    case 'phone': return { actor: 'person', via: 'companion' }
    case 'order': return { actor: 'person', via: 'order' }
    case 'schedule': return { actor: 'person', via: 'schedule', ...(caller.item ? { ref: caller.item } : {}) }
  }
}
