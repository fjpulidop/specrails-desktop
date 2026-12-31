import { z } from 'zod'
import type { ProjectRow } from '../../../desktop-db'
import { apiCall } from '../../tools/types'
import { shortHash } from '../core/canonical'
import { V2ToolError, result } from '../core/envelope'
import { formatRef } from '../core/refs'
import { defineTool, type V2CallContext } from '../core/registry'
import { untrusted } from '../core/untrusted'
import { F, WRITE_FIELDS, optionsOf } from '../core/views'

/**
 * WP9 `specrails_providers`: the AI providers of this machine (installed,
 * signed in, version floor, usage-limit state), their models and efforts, the
 * built-in default model per provider and the runtime connections (CLI and
 * OpenAI-compatible local engines). Everything goes through the app's routes.
 * The model a mission or a Spec runs with is chosen on it, not here.
 */

type Values = Record<string, unknown>
const rec = (v: unknown): Values => v && typeof v === 'object' && !Array.isArray(v) ? v as Values : {}
const str = (v: unknown): string | undefined => typeof v === 'string' && v.trim() ? v.trim() : undefined
const get = (ctx: V2CallContext, path: string) => apiCall(ctx, 'GET', path) as Promise<Values>
const send = (ctx: V2CallContext, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) => apiCall(ctx, method, path, body) as Promise<Values>
const bad = (ctx: V2CallContext, key: string, params: Record<string, string | number> = {}) => new V2ToolError('invalid_input', ctx.v2.t(`providers.error.${key}`, params))

/** Project of a call when one resolves (explicit, pin or session default); null otherwise. */
function maybeProject(ctx: V2CallContext, args: Values): ProjectRow | null {
  try { return ctx.v2.project(args) } catch { return null }
}

/** Every registered provider's models, built-in default and efforts per model. */
async function modelCatalog(ctx: V2CallContext): Promise<Values[]> {
  const body = await get(ctx, '/provider-models')
  return Array.isArray(body.providers) ? body.providers as Values[] : []
}

const defaultModelOf = (id: string, catalog: Values[]): string | null => str(catalog.find((c) => c.id === id)?.defaultModel) ?? null

function limitOf(view: Values | undefined): Values | null {
  if (!view) return null
  return { level: view.level ?? 'unknown', usedPercent: view.usedPercent ?? null, rejectedUntil: view.rejectedUntil ?? null, ...(view.rejectedIndefinitely === true ? { rejectedIndefinitely: true } : {}) }
}

const LOOPBACK = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i

/** Connections a save would add or change whose endpoint is off this machine. */
function remoteEndpoints(values: Values): string[] {
  const list = [...(Array.isArray(values.providers) ? values.providers : []), ...(values.upsert ? [values.upsert] : [])]
  return list.map((p) => str(rec(p).baseUrl)).filter((url): url is string => !!url && !LOOPBACK.test(url))
}

async function connections(ctx: V2CallContext): Promise<{ providers: Values[]; status: Values }> {
  const body = await get(ctx, '/runtime-providers')
  return { providers: Array.isArray(body.providers) ? body.providers as Values[] : [], status: rec(body.status) }
}

const projectRefs = (project: ProjectRow) => ({ project: formatRef('project', project.slug) })

/** WP9. AI providers, models and runtime connections. */
export const providersTool = defineTool({
  name: 'specrails_providers',
  title: 'Providers',
  description: 'AI providers (sign-in, CLI versions, usage limits), their models and efforts, runtime connections (runtime_*).',
  owner: 'WP9',
  fields: {
    ...WRITE_FIELDS,
    provider: z.string(),
    id: z.string().describe('Runtime connection id'),
    values: F.object(),
  },
  actions: {
    list: {
      tier: 'read',
      doc: 'Installed, signed-in, version, usage limit and default model per provider. options.refresh: true re-detects.',
      handler: async (ctx, args) => {
        const refresh = optionsOf(args).refresh === true
        const [snapshot, quota, catalog, runtime] = await Promise.all([
          get(ctx, `/providers/detected${refresh ? '?refresh=1' : ''}`),
          get(ctx, '/provider-quota').catch(() => ({ providers: [] }) as Values),
          modelCatalog(ctx).catch(() => [] as Values[]),
          connections(ctx).catch(() => ({ providers: [] as Values[], status: {} as Values })),
        ])
        const quotaById = new Map((Array.isArray(quota.providers) ? quota.providers as Values[] : []).map((view) => [String(view.providerId), view]))
        const detected = rec(snapshot.providers)
        const project = maybeProject(ctx, args)
        const items = Object.values(detected).map((raw) => {
          const p = rec(raw)
          const id = String(p.id)
          return {
            id, name: p.displayName ?? id, kind: p.kind ?? 'cli', usable: p.usable === true, installed: p.installed === true,
            ...(p.version ? { version: p.version } : {}), ...(p.meetsMinimum === false ? { meetsMinimum: false } : {}),
            auth: p.authState ?? 'unknown', ...(p.error ? { issue: p.error } : {}), ...(p.vetoed ? { vetoed: true } : {}),
            limit: limitOf(quotaById.get(id)), defaultModel: defaultModelOf(id, catalog),
            ...(project && project.provider === id ? { projectDefault: true } : {}),
          }
        })
        const usable = items.filter((item) => item.usable).map((item) => item.id)
        const limited = items.filter((item) => item.limit?.level === 'rejected').map((item) => item.id)
        return result({
          items,
          connections: runtime.providers.map((c) => ({ id: c.id, kind: c.kind, ...(c.cli ? { cli: c.cli } : {}), ...(c.baseUrl ? { baseUrl: c.baseUrl } : {}), reachable: rec(runtime.status[String(c.id)]).reachable === true })),
          ...(project ? { project: { slug: project.slug, provider: project.provider ?? 'claude' } } : {}),
        }, {
          summary: ctx.v2.t(limited.length ? 'providers.summary.list_limited' : 'providers.summary.list', { usable: usable.join(', ') || '-', count: usable.length, limited: limited.join(', ') }),
          ...(project ? { refs: projectRefs(project) } : {}),
          untrusted: untrusted('/data/items/*/issue'),
        })
      },
    },
    models: {
      tier: 'read',
      required: ['provider'],
      doc: 'Models with their efforts and the built-in default model (archived: older versions).',
      handler: async (ctx, args) => {
        const id = String(args.provider)
        const catalog = await modelCatalog(ctx)
        const entry = catalog.find((c) => c.id === id)
        if (!entry) throw new V2ToolError('not_found', ctx.v2.t('providers.error.unknown_provider', { provider: id, providers: catalog.map((c) => c.id).join(', ') }))
        const efforts = rec(entry.effortsByModel)
        const models = (Array.isArray(entry.models) ? entry.models as Values[] : []).map((m) => ({ value: m.value, label: m.label, ...(m.default ? { default: true } : {}), ...(m.archived ? { archived: true } : {}), efforts: efforts[String(m.value)] ?? [] }))
        const detail = ctx.v2.view === 'detail'
        return result({
          provider: id, name: entry.displayName ?? id, defaultModel: entry.defaultModel ?? null, supportsEffort: entry.supportsEffort === true,
          models,
          ...(detail ? { customModelAliases: entry.customModelAliases === true } : {}),
        }, { summary: ctx.v2.t('providers.summary.models', { provider: id, count: models.length, model: String(entry.defaultModel ?? '-') }) })
      },
    },
    test: {
      tier: 'write',
      required: ['provider'],
      doc: 'Re-detects a CLI provider (install, version, sign-in) or probes a local connection.',
      handler: async (ctx, args) => {
        const id = String(args.provider)
        const { providers } = await connections(ctx)
        const local = providers.find((c) => c.id === id && c.kind === 'openai-compatible')
        if (local) {
          const probe = await send(ctx, 'POST', '/runtime-providers/test', { baseUrl: local.baseUrl, ...(local.apiKeyEnv ? { apiKeyEnv: local.apiKeyEnv } : {}) })
          return result({ provider: id, kind: 'local', ok: probe.reachable === true, ...probe }, {
            summary: ctx.v2.t(probe.reachable === true ? 'providers.summary.test_ok' : 'providers.summary.test_failed', { provider: id, issue: String(probe.error ?? probe.authState ?? '') }),
            untrusted: untrusted('/data/error'),
          })
        }
        const snapshot = await get(ctx, '/providers/detected?refresh=1')
        const row = rec(rec(snapshot.providers)[id])
        if (!row.id) throw new V2ToolError('not_found', ctx.v2.t('providers.error.unknown_provider', { provider: id, providers: Object.keys(rec(snapshot.providers)).join(', ') }))
        const ok = row.usable === true && row.authState !== 'unauthenticated'
        const issue = row.error ?? (row.authState === 'unauthenticated' ? ctx.v2.t('providers.issue.signed_out') : !row.installed ? ctx.v2.t('providers.issue.not_installed') : '')
        return result({ provider: id, kind: 'cli', ok, installed: row.installed === true, usable: row.usable === true, auth: row.authState ?? 'unknown', ...(row.version ? { version: row.version } : {}), ...(issue ? { issue } : {}) }, {
          summary: ctx.v2.t(ok ? 'providers.summary.test_ok' : 'providers.summary.test_failed', { provider: id, issue: String(issue) }),
          untrusted: untrusted('/data/issue'),
        })
      },
    },
    runtime_list: {
      tier: 'read',
      handler: async (ctx) => {
        const body = await get(ctx, '/runtime-providers')
        const providers = Array.isArray(body.providers) ? body.providers as Values[] : []
        return result({ connections: providers, status: rec(body.status), localEnginesEnabled: body.localEnginesEnabled === true },
          { summary: ctx.v2.t('providers.summary.runtime_list', { count: providers.length }) })
      },
    },
    runtime_save: {
      tier: 'write',
      confirm: (args) => remoteEndpoints(rec(args.values)).length ? 'external' : null,
      required: ['values'],
      doc: 'values.providers replaces the list; values.upsert {id,…} or values.remove (id) edits one. A remote baseUrl confirms.',
      preview: async (ctx, args) => {
        const { providers } = await connections(ctx)
        return { effect: ctx.v2.t('providers.effect.runtime_save', { urls: remoteEndpoints(rec(args.values)).join(', ') }), version: `r${shortHash(providers)}` }
      },
      handler: async (ctx, args) => {
        const values = rec(args.values)
        const { providers: current } = await connections(ctx)
        let next: Values[]
        if (Array.isArray(values.providers)) next = values.providers as Values[]
        else if (values.upsert || values.remove) {
          const upsert = values.upsert ? rec(values.upsert) : null
          if (upsert && !str(upsert.id)) throw bad(ctx, 'connection_id')
          next = current.filter((c) => c.id !== values.remove && c.id !== upsert?.id)
          if (upsert) next.push({ ...(current.find((c) => c.id === upsert.id) ?? {}), ...upsert })
        } else throw bad(ctx, 'runtime_values')
        if (!next.length) throw bad(ctx, 'runtime_empty')
        const body = await send(ctx, 'PUT', '/runtime-providers', { providers: next })
        const saved = Array.isArray(body.providers) ? body.providers as Values[] : next
        return result({ connections: saved, status: rec(body.status) }, { summary: ctx.v2.t('providers.summary.runtime_save', { count: saved.length }) })
      },
    },
    runtime_test: {
      tier: 'write',
      required: ['id'],
      doc: 'Probes a saved connection by id (options.baseUrl/apiKeyEnv test an unsaved one; id is then a label).',
      handler: async (ctx, args) => {
        const options = optionsOf(args)
        const id = String(args.id)
        let baseUrl = str(options.baseUrl), apiKeyEnv = str(options.apiKeyEnv)
        if (!baseUrl) {
          const { providers } = await connections(ctx)
          const saved = providers.find((c) => c.id === id)
          if (!saved) throw new V2ToolError('not_found', ctx.v2.t('providers.error.unknown_connection', { id, ids: providers.map((c) => c.id).join(', ') }))
          if (saved.kind !== 'openai-compatible') {
            throw bad(ctx, 'cli_connection', { id, cli: String(saved.cli ?? id) })
          }
          baseUrl = str(saved.baseUrl); apiKeyEnv = str(saved.apiKeyEnv)
        }
        const probe = await send(ctx, 'POST', '/runtime-providers/test', { baseUrl, ...(apiKeyEnv ? { apiKeyEnv } : {}) })
        return result({ id, ok: probe.reachable === true, ...probe }, {
          summary: ctx.v2.t(probe.reachable === true ? 'providers.summary.test_ok' : 'providers.summary.test_failed', { provider: id, issue: String(probe.error ?? '') }),
          untrusted: untrusted('/data/error'),
        })
      },
    },
  },
})

