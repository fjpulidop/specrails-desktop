/**
 * `GET /api/global-plugins/tapflow` (status), `POST …/install` (opens the installer terminal and returns
 * its session id), `POST …/activate`, `POST …/deactivate`, `POST …/uninstall`. Mounted by
 * `server/global-plugins-router.ts`.
 */
import type { Request, Response, Router } from 'express'
import type { TapflowPlugin } from '../application'
import type { ProjectContext } from '../../../project-registry'
import type { createFlowsService } from './flows-service'
import { mobileGradlePropertiesInfo, dismissMobileTestOffer, mobileTestOptions, mobileTestRunView, restartMobileTest, runDevice, setUpRunSigning, startMobileTest, type MobileOfferEnv, type MobileTestTargetRequest } from './mobile-offer'
import { validDeviceTarget, type createDeviceWindows } from './device-window'
import { appLogPageRequest, type AppLogsService } from './app-logs-service'
import type { MobileTestsService } from './mobile-tests-service'
import type { LiveReloadService } from './live-reload-service'
import type { DeviceControlsService } from './device-controls-service'
import type { AppDebugService } from './app-debug-service'

export function registerTapflowRoutes(router: Router, tapflow: TapflowPlugin, deviceWindows?: () => ReturnType<typeof createDeviceWindows>): void {
  // Device windows: a single-use link the native window opens (signed in to Tapflow), and release on close.
  router.post('/tapflow/device-window', (req: Request, res: Response) => {
    const target = validDeviceTarget((req.body ?? {}).target)
    const host = req.get('host') ?? ''
    if (!target || !deviceWindows) { res.status(400).json({ error: 'A device target is required.' }); return }
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) { res.status(400).json({ error: 'Device windows open from the local app only.' }); return }
    res.json({ url: `http://${host.replace(/^localhost/, '127.0.0.1')}/tapflow-window/${deviceWindows().issue(target)}`, title: target.name })
  })
  router.post('/tapflow/device-window/release', (req: Request, res: Response) => {
    const target = validDeviceTarget((req.body ?? {}).target)
    if (!target || !deviceWindows) { res.status(400).json({ error: 'A device target is required.' }); return }
    deviceWindows().release(target)
    res.json({ ok: true })
  })
  router.get('/tapflow', async (_req: Request, res: Response) => { res.json({ status: await tapflow.status() }) })
  const action = (name: 'install' | 'activate' | 'deactivate' | 'uninstall') => async (_req: Request, res: Response) => {
    try {
      const result = await tapflow[name]()
      res.status(result.ok ? 200 : 409).json(result)
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message, status: await tapflow.status() })
    }
  }
  router.post('/tapflow/install', action('install'))
  router.post('/tapflow/activate', action('activate'))
  router.post('/tapflow/deactivate', action('deactivate'))
  router.post('/tapflow/uninstall', action('uninstall'))
}

/**
 * Project routes of Test in Mobile Device, under `/api/projects/:projectId/mobile-test`:
 * - `POST /start` `{ target, platforms, devices?, conversationId? }` (202 `{ runId }`); `target` is
 *   `{ kind: 'delivery', deliveryId }`, `{ kind: 'checkout' }`, `{ kind: 'branch', branch }` or
 *   `{ kind: 'mission' }` (the Intent worktree of `conversationId`). A bare `deliveryId` still means a
 *   delivery (the mission card). `conversationId`: the mission the run shows in (Processes, Resources).
 * - `GET /options`: what the Loops start form offers; `GET /runs/:runId`: a run's state and devices.
 * - `POST /runs/:runId/open-device` `{ platform? }`: the app's main window opens the device (MCP).
 * - `POST /runs/:runId/release-device` `{ platform?, now? }`: shut the device down after the grace period, or now.
 * - `POST /dismiss` `{ deliveryId }`.
 */
/**
 * The app's log on a device (OpenSpec change `add-mobile-app-logs`): a page (filters, before / after / around),
 * the session's summary, and the whole session as a text file.
 */
function registerAppLogRoutes(router: Router, ctx: (req: Request) => ProjectContext, logs: () => AppLogsService): void {
  const fail = (res: Response, result: { status: number; error: string }) => res.status(result.status).json({ error: result.error })
  router.get('/logs/:sessionId', (req: Request, res: Response) => {
    const result = logs().page(ctx(req).project.id, String(req.params.sessionId), appLogPageRequest(req.query as Record<string, unknown>))
    if (!result.ok) { fail(res, result); return }
    res.json(result.value)
  })
  router.get('/logs/:sessionId/summary', (req: Request, res: Response) => {
    const result = logs().summary(ctx(req).project.id, String(req.params.sessionId))
    if (!result.ok) { fail(res, result); return }
    res.json(result.value)
  })
  router.get('/logs/:sessionId/digest', (req: Request, res: Response) => {
    const result = logs().digest(ctx(req).project.id, String(req.params.sessionId), appLogPageRequest(req.query as Record<string, unknown>))
    if (!result.ok) { fail(res, result); return }
    res.json(result.value)
  })
  router.post('/logs/:sessionId/console', async (req: Request, res: Response) => {
    const result = await logs().captureConsole(ctx(req).project.id, String(req.params.sessionId))
    if (!result.ok) { fail(res, result); return }
    res.json(result.value)
  })
  router.get('/logs/:sessionId/download', (req: Request, res: Response) => {
    const result = logs().download(ctx(req).project.id, String(req.params.sessionId))
    if (!result.ok) { fail(res, result); return }
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="${result.value.filename.replace(/[^\w.-]+/g, '_')}"`)
    res.send(result.value.text)
  })
}

/** The app's own tests (OpenSpec change `add-mobile-app-tests`): start a run, read one, the mission's latest. */
function registerAppTestRoutes(router: Router, ctx: (req: Request) => ProjectContext, tests: MobileTestsService): void {
  const platformsOf = (value: unknown) => Array.isArray(value) ? value.filter((platform): platform is 'ios' | 'android' => platform === 'ios' || platform === 'android') : []
  const scopesOf = (value: unknown) => Array.isArray(value) ? value.filter((scope): scope is 'unit' | 'device' | 'lint' => scope === 'unit' || scope === 'device' || scope === 'lint') : []
  router.post('/tests/run', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { conversationId?: unknown; platforms?: unknown; scopes?: unknown }
    const started = tests.run(ctx(req), {
      conversationId: typeof body.conversationId === 'string' && body.conversationId ? body.conversationId : null,
      platforms: platformsOf(body.platforms), scopes: scopesOf(body.scopes),
    })
    res.status(202).json({ runId: started.runId })
  })
  router.get('/tests/runs/:runId', (req: Request, res: Response) => {
    const view = tests.get(ctx(req), String(req.params.runId))
    if (!view) { res.status(404).json({ error: 'Test run not found' }); return }
    res.json(view)
  })
  router.get('/tests/latest', (req: Request, res: Response) => {
    const conversationId = typeof req.query.conversationId === 'string' && req.query.conversationId ? req.query.conversationId : null
    res.json({ run: tests.latest(ctx(req), conversationId) })
  })
}

/** Live reload (OpenSpec change `add-mobile-live-reload`): a run's devices' reload state, and applying the code. */
function registerLiveReloadRoutes(router: Router, ctx: (req: Request) => ProjectContext, reload: LiveReloadService): void {
  router.get('/runs/:runId/reload', (req: Request, res: Response) => {
    const views = reload.views(ctx(req), String(req.params.runId))
    if (!views) { res.status(404).json({ error: 'Mobile test run not found' }); return }
    res.json({ devices: views })
  })
  router.post('/runs/:runId/reload', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { platform?: unknown; full?: unknown }
    const result = await reload.reload(ctx(req), { runId: String(req.params.runId), ...(body.platform === 'ios' || body.platform === 'android' ? { platform: body.platform } : {}), full: body.full === true })
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return }
    res.json({ outcome: result.outcome, device: result.view })
  })
}

/** Device controls (OpenSpec change `add-mobile-device-controls`): what a run's device can do, and doing it. */
function registerDeviceControlRoutes(router: Router, ctx: (req: Request) => ProjectContext, controls: DeviceControlsService): void {
  router.get('/runs/:runId/device', (req: Request, res: Response) => {
    const devices = controls.capabilities(ctx(req), String(req.params.runId))
    if (!devices) { res.status(404).json({ error: 'This run has no app running on a device.', code: 'no_device' }); return }
    res.json({ devices })
  })
  router.post('/runs/:runId/device', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const result = await controls.run(ctx(req), { runId: String(req.params.runId), ...(body.platform === 'ios' || body.platform === 'android' ? { platform: body.platform } : {}), command: body })
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code, ...(result.reason ? { reason: result.reason } : {}) }); return }
    res.json(result)
  })
}

/** Debugging a launched app (OpenSpec change `add-mobile-app-debug`): its CPU and memory, its network requests. */
function registerAppDebugRoutes(router: Router, ctx: (req: Request) => ProjectContext, debug: AppDebugService): void {
  const platformOf = (value: unknown) => (value === 'ios' || value === 'android' ? value : undefined)
  router.get('/runs/:runId/debug/perf', (req: Request, res: Response) => {
    const platform = platformOf(req.query.platform)
    const result = debug.perf(ctx(req), { runId: String(req.params.runId), ...(platform ? { platform } : {}) })
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return }
    res.json(result)
  })
  router.get('/runs/:runId/debug/network', (req: Request, res: Response) => {
    const platform = platformOf(req.query.platform)
    const result = debug.network(ctx(req), {
      runId: String(req.params.runId), ...(platform ? { platform } : {}), failedOnly: req.query.failed === '1',
      ...(typeof req.query.query === 'string' ? { query: req.query.query } : {}), ...(req.query.limit ? { limit: Number(req.query.limit) } : {}),
    })
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code, ...('reason' in result ? { reason: result.reason } : {}) }); return }
    res.json(result)
  })
}

export function registerMobileTestRoutes(router: Router, env: MobileOfferEnv, flows?: FlowsService, logs?: () => AppLogsService, tests?: MobileTestsService, reload?: LiveReloadService, device?: DeviceControlsService, debug?: AppDebugService): void {
  const ctx = (req: Request) => (req as Request & { projectCtx?: ProjectContext }).projectCtx!
  if (flows) registerFlowRoutes(router, ctx, flows)
  if (logs) registerAppLogRoutes(router, ctx, logs)
  if (tests) registerAppTestRoutes(router, ctx, tests)
  if (reload) registerLiveReloadRoutes(router, ctx, reload)
  if (device) registerDeviceControlRoutes(router, ctx, device)
  if (debug) registerAppDebugRoutes(router, ctx, debug)
  router.post('/start', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { deliveryId?: unknown; target?: unknown; platforms?: unknown; devices?: unknown; conversationId?: unknown; temporarySigning?: unknown; uninstall?: unknown }
    const target = parseTarget(body.target, body.deliveryId)
    if (!target || !Array.isArray(body.platforms)) { res.status(400).json({ error: 'target (or deliveryId) and platforms are required', code: 'invalid_input' }); return }
    const devices = body.devices && typeof body.devices === 'object' ? body.devices as Record<string, unknown> : {}
    const result = await startMobileTest(ctx(req), {
      target,
      platforms: body.platforms.filter((p): p is 'ios' | 'android' => p === 'ios' || p === 'android'),
      devices: { ...(typeof devices.ios === 'string' ? { ios: devices.ios } : {}), ...(typeof devices.android === 'string' ? { android: devices.android } : {}) },
      ...(typeof body.conversationId === 'string' && body.conversationId ? { conversationId: body.conversationId } : {}),
      // The person's choice on a failed run's card (an agent's MCP action has no such argument).
      ...(body.temporarySigning === true ? { temporarySigning: true } : {}),
      ...(Array.isArray(body.uninstall) ? { uninstall: body.uninstall.filter((name): name is string => typeof name === 'string') } : {}),
    }, env)
    if (!result.ok) { res.status(result.status).json({ error: result.error, ...(result.code ? { code: result.code } : {}) }); return }
    res.status(202).json({ runId: result.runId })
  })
  // "Run again" on a failed run, optionally signed with the temporary key (OpenSpec change `explain-missing-android-signing-file`).
  router.post('/runs/:runId/again', async (req: Request, res: Response) => {
    const result = await restartMobileTest(ctx(req), String(req.params.runId), { temporarySigning: (req.body ?? {}).temporarySigning === true, ...(typeof (req.body ?? {}).uninstall === 'string' ? { uninstall: (req.body as { uninstall: string }).uninstall } : {}) }, env)
    if (!result.ok) { res.status(result.status).json({ error: result.error, ...(result.code ? { code: result.code } : {}) }); return }
    res.status(202).json({ runId: result.runId })
  })
  // The signing file the run's project reads, written from the person's values. Nothing of the body is logged.
  router.post('/runs/:runId/signing', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    const text = (value: unknown) => (typeof value === 'string' ? value : '')
    const result = await setUpRunSigning(ctx(req), String(req.params.runId), { keystorePath: text(body.keystorePath), storePassword: text(body.storePassword), keyAlias: text(body.keyAlias), keyPassword: text(body.keyPassword) }, env)
    if (!result.ok) { res.status(result.status).json({ error: result.error, code: result.code }); return }
    res.json({ ok: true, files: result.files.length })
  })
  // For the project's settings (OpenSpec change `pass-flavor-properties-to-android-build`): value-free.
  router.get('/gradle-properties', (req: Request, res: Response) => {
    res.json(mobileGradlePropertiesInfo(ctx(req), env))
  })
  router.get('/options', async (req: Request, res: Response) => {
    res.json(await mobileTestOptions(ctx(req), env))
  })
  router.post('/runs/:runId/open-device', (req: Request, res: Response) => {
    const c = ctx(req)
    const platform = (req.body ?? {}).platform
    const target = runDevice(c, String(req.params.runId), platform === 'ios' || platform === 'android' ? platform : undefined)
    if (!target) { res.status(409).json({ error: 'This run has no running device to open (it is still building, or it failed).', code: 'no_device' }); return }
    // The main window holds device windows (and releases them on close): it opens this one.
    c.broadcast({ type: 'mobile_test.open_device', projectId: c.project.id, target } as never)
    res.json({ ok: true, device: target })
  })
  router.post('/runs/:runId/release-device', async (req: Request, res: Response) => {
    const c = ctx(req)
    const body = (req.body ?? {}) as { platform?: unknown; now?: unknown }
    const target = runDevice(c, String(req.params.runId), body.platform === 'ios' || body.platform === 'android' ? body.platform : undefined)
    if (!target) { res.status(409).json({ error: 'This run has no device to release.', code: 'no_device' }); return }
    if (!env.releaseDevice) { res.status(409).json({ error: 'Tapflow is not set up by Specrails.', code: 'tapflow_not_installed' }); return }
    await env.releaseDevice(target, body.now === true)
    res.json({ ok: true, device: target, now: body.now === true })
  })
  router.get('/runs/:runId', (req: Request, res: Response) => {
    const view = mobileTestRunView(ctx(req), String(req.params.runId))
    if (!view) { res.status(404).json({ error: 'Mobile test run not found' }); return }
    res.json(view)
  })
  router.post('/dismiss', (req: Request, res: Response) => {
    const deliveryId = (req.body ?? {}).deliveryId
    if (typeof deliveryId !== 'string') { res.status(400).json({ error: 'deliveryId is required' }); return }
    res.json({ ok: dismissMobileTestOffer(ctx(req), deliveryId) })
  })
}

function parseTarget(target: unknown, deliveryId: unknown): MobileTestTargetRequest | null {
  if (target === undefined) return typeof deliveryId === 'string' && deliveryId ? { kind: 'delivery', deliveryId } : null
  const t = target as Record<string, unknown> | null
  if (!t || typeof t !== 'object') return null
  if (t.kind === 'checkout') return { kind: 'checkout' }
  if (t.kind === 'mission') return { kind: 'mission' }
  if (t.kind === 'delivery' && typeof t.deliveryId === 'string' && t.deliveryId) return { kind: 'delivery', deliveryId: t.deliveryId }
  if (t.kind === 'branch' && typeof t.branch === 'string' && t.branch.trim() && t.branch.length <= 250) return { kind: 'branch', branch: t.branch.trim() }
  return null
}

type FlowsService = ReturnType<typeof createFlowsService>
const conversationOf = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null)

/**
 * App flows of the project, as the mission (`conversationId`) sees them (its Intent worktree, else the
 * repository): `GET /flows`, `GET|PUT|DELETE /flows/:file`, `POST /flows/run` `{ files?, conversationId? }`.
 */
function registerFlowRoutes(router: Router, ctx: (req: Request) => ProjectContext, flows: FlowsService): void {
  router.get('/flows', (req: Request, res: Response) => {
    res.json(flows.list(ctx(req), conversationOf(req.query.conversationId)))
  })
  router.get('/flows/:file', (req: Request, res: Response) => {
    const flow = flows.read(ctx(req), String(req.params.file), conversationOf(req.query.conversationId))
    if (!flow) { res.status(404).json({ error: 'No such flow.', code: 'flow_not_found' }); return }
    res.json(flow)
  })
  router.put('/flows/:file', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { yaml?: unknown; description?: unknown; name?: unknown; conversationId?: unknown }
    if (typeof body.yaml !== 'string' || !body.yaml.trim()) { res.status(400).json({ error: 'yaml is required', code: 'invalid_input' }); return }
    const name = typeof body.name === 'string' && body.name.trim() ? body.name : String(req.params.file).replace(/\.ya?ml$/, '')
    const out = await flows.save(ctx(req), { name, yaml: body.yaml, description: typeof body.description === 'string' ? body.description : null }, conversationOf(body.conversationId))
    if (!out.ok) { res.status(out.code === 'outside_intent' ? 409 : 422).json({ error: out.error, code: out.code }); return }
    res.status(out.created ? 201 : 200).json(out)
  })
  router.delete('/flows/:file', (req: Request, res: Response) => {
    const out = flows.delete(ctx(req), String(req.params.file), conversationOf(req.query.conversationId))
    if (!out.ok) { res.status(out.code === 'outside_intent' ? 409 : 404).json({ error: out.error, code: out.code }); return }
    res.json({ ok: true })
  })
  router.post('/flows/run', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as { files?: unknown; conversationId?: unknown }
    const files = Array.isArray(body.files) ? body.files.filter((file): file is string => typeof file === 'string') : undefined
    const out = await flows.run(ctx(req), { ...(files ? { files } : {}), conversationId: conversationOf(body.conversationId) })
    if (!out.ok) { res.status(out.status).json({ error: out.error, code: out.code }); return }
    res.status(202).json(out)
  })
}
