import { z } from 'zod'

/** The `action` field of a tool: one of its operations. */
export function actionEnum<const A extends readonly [string, ...string[]]>(actions: A) {
  return z.enum(actions).describe('Operation to perform')
}

/** The arguments one action of a tool takes. */
export interface ActionFields {
  required?: readonly string[]
  /** At least one of these must be present. */
  oneOf?: readonly string[]
  optional?: readonly string[]
}
