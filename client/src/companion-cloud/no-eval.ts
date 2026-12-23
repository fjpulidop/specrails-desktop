/** The page runs nothing that is made out of a text, and says so to the browser (its content policy): zod is not even to try. */
import { z } from 'zod'

z.config({ jitless: true })
