/** The script of Companion's page: `specrailsCloud.open(options)`. */
import './no-eval'
import '../server-in-page/node-globals'
import { CONTRACT, open, type Door, type Options } from './door'

declare global { var specrailsCloud: { readonly contract: number; open(options: Options): Promise<Door> } }
globalThis.specrailsCloud = Object.freeze({ contract: CONTRACT, open: (options: Options) => open(options) })
