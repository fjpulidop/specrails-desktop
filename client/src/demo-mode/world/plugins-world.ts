/** The plugins of the demo's computer: which are there and which are on. Installing one is only written down here. */
type Values = Record<string, unknown>
type Provider = 'claude' | 'codex'

let headroom = { installed: false, active: { claude: false, codex: false } as Record<Provider, boolean> }
const serena = new Set<string>()

const FILES = [{ path: '.mcp.json', op: 'modify' }, { path: '.serena/project.yml', op: 'create' }]
const NEEDS = [{ name: 'uv', installed: true, executable: true, meetsMinimum: true, version: '0.9.4' }]

export const pluginsWorld = {
  reset(): void { headroom = { installed: false, active: { claude: false, codex: false } }; serena.clear() },
  headroom: () => {
    const on = headroom.active.claude || headroom.active.codex
    return { state: {
      installed: headroom.installed, installSource: headroom.installed ? 'managed' : null, version: headroom.installed ? '1.8.0' : null, port: 8787, phase: on ? 'active' : headroom.installed ? 'installed' : 'idle',
      activeProviders: headroom.active, availableProviders: { claude: true, codex: true }, proxyRunning: on,
    } }
  },
  installHeadroom(installed: boolean) { headroom = { installed, active: { claude: false, codex: false } }; return pluginsWorld.headroom() },
  route(provider: Provider, on: boolean) { headroom = { ...headroom, active: { ...headroom.active, [provider]: on } }; return pluginsWorld.headroom() },
  tapflow: () => ({ status: { phase: 'not-installed', managed: true, version: null, port: 8790, issue: null, requirements: { ios: 'ok', android: 'ok' }, installerSessionId: null } }),
  /** The plugins of one project. */
  ofProject: (projectId: string): { plugins: Values[] } => ({ plugins: [{ name: 'serena', version: '1.2.0', description: '', whatItDoes: [], requirements: NEEDS, status: serena.has(projectId) ? 'installed' : 'not-installed' }] }),
  preview: () => ({ files: FILES, requirements: NEEDS }),
  install(projectId: string) { serena.add(projectId); return { ok: true, ...pluginsWorld.ofProject(projectId) } },
}
