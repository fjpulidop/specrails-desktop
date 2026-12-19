// install-config-path — where a project's app-managed data lives under the
// Specrails home: `$HOME/.specrails/projects/<slug>`. Its workspace, its spec
// records and its per-project files sit there, never in the person's repository.
//
// (The file keeps its historical name: it once also resolved the
// `install-config.yaml` an older Specrails wrote there. That file is no longer
// read or written; one left by an older version stays where it is, unused.)

import os from 'os'
import path from 'path'

/** `$HOME` override (mirrors `resolveHome` in artifact-registry / tests). */
function resolveHome(home?: string): string {
  return home ?? process.env.SPECRAILS_REGISTRY_HOME ?? os.homedir()
}

/** The per-project app-managed HOME dir: `$HOME/.specrails/projects/<slug>`. */
export function projectHomeDir(slug: string, home?: string): string {
  return path.join(resolveHome(home), '.specrails', 'projects', slug)
}
