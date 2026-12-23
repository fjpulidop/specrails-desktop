import type { NextFunction, Request, Response } from 'express'
import type { DbInstance } from '../../../db'
import { elsewhereText, MISSION_ELSEWHERE, missionHome, type MissionElsewhere } from '../../agents/runtime/mission-home'

/** What is done from any computer with a mission that another one has: none of it says anything in it. A branch is a new mission, of this computer, and stopping it ends what still runs of it here (its route refuses it when nothing does). */
const ANYWHERE: ReadonlySet<string> = new Set(['POST /abort', 'POST /archive', 'POST /unarchive', 'POST /branch', 'POST /restore', 'DELETE /'])
const ANYWHERE_FIELDS: ReadonlySet<string> = new Set(['title', 'favorite'])

/** `coming`: it is on its way to this computer, so it is enough to wait. */
export function elsewhereRefusal(elsewhere: MissionElsewhere): { error: string; code: string; detail: string; details: string[]; coming?: true } {
  return { error: MISSION_ELSEWHERE, code: MISSION_ELSEWHERE, detail: elsewhereText(elsewhere), details: [elsewhere.name], ...(elsewhere.coming ? { coming: true } : {}) }
}

/**
 * Mounted over `/conversations/:id`: everything but reading is refused while another computer has the mission, unless it is
 * listed above. A route that is added later is refused too, until somebody decides that it is not.
 */
export function missionElsewhereGate(db: DbInstance) {
  return (request: Request, response: Response, next: NextFunction): void => {
    if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') { next(); return }
    const elsewhere = missionHome(db, String(request.params.id))?.elsewhere
    const fields = Object.keys((request.body ?? {}) as Record<string, unknown>)
    if (!elsewhere || ANYWHERE.has(`${request.method} ${request.path}`) || (request.method === 'PATCH' && request.path === '/' && fields.length > 0 && fields.every((field) => ANYWHERE_FIELDS.has(field)))) { next(); return }
    response.status(409).json(elsewhereRefusal(elsewhere))
  }
}
