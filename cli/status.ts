import { detectWebManager, httpGet } from './desktop-client'



// ---------------------------------------------------------------------------
// --status handler
// ---------------------------------------------------------------------------

export async function handleStatus(port: number): Promise<number> {
  const baseUrl = `http://127.0.0.1:${port}`
  const detection = await detectWebManager(port)

  if (!detection.running) {
    process.stdout.write(`manager: not running (${baseUrl})\n`)
    return 1
  }

  try {
    const healthRes = await httpGet(`${baseUrl}/api/health`)
    if (healthRes.status !== 200) {
      process.stdout.write(`manager: not running (${baseUrl})\n`)
      return 1
    }

    const health = JSON.parse(healthRes.body) as {
      status?: string
      version?: string
      uptime?: number
      projects?: number
      mode?: string
      apiVersion?: number
    }

    const version = health.version ? `  (v${health.version})` : ''
    process.stdout.write(`manager: running${version}\n`)
    process.stdout.write(`mode:        ${health.mode ?? 'unknown'}\n`)
    if (health.projects !== undefined) {
      process.stdout.write(`projects:    ${health.projects}\n`)
    }
    if (health.apiVersion !== undefined) {
      process.stdout.write(`api:         v${health.apiVersion}\n`)
    }

    return 0
  } catch {
    process.stdout.write(`manager: not running (${baseUrl})\n`)
    return 1
  }
}
