import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { GetPromptResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

/**
 * MCP prompts of the v2 surface (slash commands in Claude Code:
 * `/mcp__specrails__start-my-day`; prompts in Codex). Each is a short recipe
 * over the v2 catalog. They describe calls only: every call keeps its tier and
 * the confirmation protocol, and nothing here approves anything. The calls
 * named are checked against the catalog (prompts.test.ts).
 */

const user = (text: string): GetPromptResult => ({ messages: [{ role: 'user', content: { type: 'text', text } }] })

/** `, project:"shop-api"` when the person named one. */
const projectArg = (project?: string) => (project?.trim() ? `, project:${JSON.stringify(project.trim())}` : '')
const CLOSE = 'Answer in my language (pass it as lang). Show every preview before you confirm anything, and wait for my yes.'
/** The menu rule every prompt ends with: choices the person answers by keyboard (a number) or in their own words. */
const MENU = 'Give me every decision as a menu: your client\'s question tool, else a numbered list (recommended first, last "Something else — write it" in my language: menuOther); I answer with a number or my own words. End every step with next choices.'

interface V2Prompt {
  name: string
  title: string
  description: string
  args: Record<string, string>
  render: (args: Record<string, string | undefined>) => GetPromptResult
}

export const V2_PROMPTS: readonly V2Prompt[] = [
  {
    name: 'start-my-day',
    title: 'Start my day',
    description: 'What needs me, what is being built and what it costs, with one proposal per item.',
    args: { project: 'Only this project (optional)' },
    render: ({ project }) => user([
      'Brief me on Specrails.',
      `1. specrails_overview(action:"app"${projectArg(project)}): what needs me, the Specs being built alone, what was delivered, spend today and quotas.`,
      `2. specrails_inbox(action:"list"${projectArg(project)}): what waits, most urgent first.`,
      '3. Reply in at most 10 lines: what is being built and today\'s spend, then a numbered menu of the items that need me (what, why it waits), most urgent first.',
      '4. When I pick one, show its choices (data.choices / state.offers: label and effect, recommended first). Run an offer only after I choose; then specrails_wait(action:"until") on its refs instead of checking back.',
      MENU,
      CLOSE,
    ].join('\n')),
  },
  {
    name: 'review-waiting',
    title: 'Review what is waiting',
    description: 'Amendments, deliveries and stopped Specs waiting for me, one at a time, with the recommended decision.',
    args: { project: 'Only this project (optional)' },
    render: ({ project }) => user([
      'Walk me through what waits for my word.',
      `1. specrails_inbox(action:"list", filter:{kind:["amendment","delivery","start","stopped","engine","chain","abandoned"]}${projectArg(project)}).`,
      '2. One at a time, read the Spec with specrails_specs(action:"record", ref): of an amendment, the criterion now and as proposed, and why; of a delivery, each criterion with its proof, the verification and the findings; of a stopped Spec, the rule and why; of an engine, what its item says to do.',
      '3. Tell me in a few lines, then the decisions as a menu (label and effect).',
      '4. Act only on my word: an amendment with specrails_specs(action:"record", ref, options:{op:"answer", amendment, accept}); a delivery with options:{op:"deliver"}; an engine, once I have done it, with options:{op:"retry"}; a stopped Spec waits for my choice.',
      MENU,
      CLOSE,
    ].join('\n')),
  },
  {
    name: 'why-stopped',
    title: 'Why did this Spec stop',
    description: 'Explain why a Spec stopped or cannot be delivered, and propose one next step.',
    args: { spec: 'Spec ref (spec:<project>/<n>); default: the most recent stopped Spec' },
    render: ({ spec }) => user([
      spec?.trim() ? `Explain why ${spec.trim()} stopped.` : 'Find the most recent Specrails Spec that stopped or cannot be delivered, and explain why.',
      `1. ${spec?.trim() ? `specrails_specs(action:"record", ref:${JSON.stringify(spec.trim())})` : 'specrails_inbox(action:"list", filter:{kind:["stopped"]}) and pick the latest, then specrails_specs(action:"record", ref)'}: the rule that stopped it and why.`,
      '2. specrails_specs(action:"record", ref, options:{op:"state"}): the last verification (new, preexisting, flaky and environment failures) and what stands between it and a delivery. One that is at rest has not stopped: its hold says what it waits for.',
      '3. Answer in at most 6 lines: the cause (observed vs. likely), then the ways forward as a menu: take it up live in its mission, build it alone again with more room, or discard it; the recommended first with why.',
      '4. Change nothing until I choose.',
      MENU,
      CLOSE,
    ].join('\n')),
  },
  {
    name: 'build-alone',
    title: 'Build a Spec alone',
    description: 'Start a saved Spec on a rail with its rules, then report when it is delivered or stops.',
    args: { spec: 'Spec ref or number', project: 'Its project (optional with a ref)' },
    render: ({ spec, project }) => user([
      `Build ${spec?.trim() ? `the Spec ${spec.trim()}` : 'the Spec I name'} alone with Specrails.`,
      `1. specrails_specs(action:"record", ref${projectArg(project)}): stop and tell me if it is still an Intent, already building or delivered.`,
      '2. Show me its rules (the machine, keep the bar, the limit, what only a person has, no progress, Specrails failure) and ask as a menu (1. Start with these rules · 2. Change a rule first · 3. Something else).',
      '3. Change a rule only on my word (options:{op:"rule", rule, value}). On my yes, specrails_specs(action:"record", ref, options:{op:"start", mode:"alone"}).',
      '4. Then specrails_wait(action:"until", refs:[the Spec ref]) and tell me whether it was delivered (the pull request), stopped (the rule and why) or asks me to sign in (specrails_inbox says what to type).',
      MENU,
      CLOSE,
    ].join('\n')),
  },
  {
    name: 'launch-chain',
    title: 'Launch a chain of Specs',
    description: 'Put saved Specs in order as a chain, launch it after my yes and follow it.',
    args: { project: 'The project (optional when one is selected)', chain: 'Chain id (K1…); default: the one that is ready' },
    render: ({ project, chain }) => user([
      `Launch ${chain?.trim() ? `the chain ${chain.trim()}` : 'the chain that is ready'} with Specrails.`,
      `1. specrails_specs(action:"record", options:{op:"chains"}${projectArg(project)}): each chain with its Specs in order and its standing.`,
      '2. Show me the order, which Specs are saved and which are still Intents (an Intent must be saved before the chain can run), and the rules every Spec will get.',
      '3. On my yes, specrails_specs(action:"record", options:{op:"launch_chain", chain}).',
      '4. Follow it with specrails_wait(action:"until", refs:[the chain ref]); when one Spec stops, tell me the rule and why and give me the ways forward as a menu.',
      MENU,
      CLOSE,
    ].join('\n')),
  },
  {
    name: 'spend',
    title: 'What did we spend',
    description: 'Spend, subscription usage and limits in plain words, with what is close to a limit.',
    args: { project: 'Only this project (optional)' },
    render: ({ project }) => user([
      'How much are we spending on AI with Specrails, and how close are we to any limit?',
      `1. specrails_insights(action:"spend"${projectArg(project)}) for billed vs. estimated spend and the costliest work.`,
      '2. specrails_insights(action:"usage") for subscription windows and resets; specrails_insights(action:"limits") for the spend limits.',
      '3. Answer in at most 8 lines with numbers, labelling estimates as estimates. Change no limit unless I ask.',
      '4. End with a short menu of next steps (e.g. see the costliest Specs, set a spend limit, nothing).',
      MENU,
      CLOSE,
    ].join('\n')),
  },
]

export function registerV2Prompts(server: McpServer): void {
  for (const prompt of V2_PROMPTS) {
    const argsSchema = Object.fromEntries(Object.entries(prompt.args).map(([name, description]) => [name, z.string().max(200).optional().describe(description)]))
    server.registerPrompt(prompt.name, { title: prompt.title, description: prompt.description, argsSchema }, (args: Record<string, string | undefined>) => prompt.render(args))
  }
}
