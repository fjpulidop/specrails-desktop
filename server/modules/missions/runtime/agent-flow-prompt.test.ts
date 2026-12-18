import { describe, expect, it } from 'vitest'
import { FLOW_PRE_HAND_OFF_ADDENDUM, FLOW_PRE_HAND_OFF_REVIEW_ADDENDUM, FLOW_SCRIBE_ADDENDUM, FLOW_SUBAGENTS_ADDENDUM, FLOW_SYSTEM_PROMPT, INTENT_HANDOFF_FILE, buildFlowSystemPrompt } from './agent-flow-prompt'

describe('Intent persona prompt', () => {
  it('is static and byte-stable (no per-turn facts, same bytes on every build)', () => {
    expect(buildFlowSystemPrompt()).toBe(FLOW_SYSTEM_PROMPT)
    expect(FLOW_SYSTEM_PROMPT).not.toMatch(/\{\{|\$\{|\d{4}-\d{2}-\d{2}/)
  })

  it('[spec:project-agent-instructions/intent-applies-the-effective-instructions] [spec:project-agent-instructions/contradictions-are-raised-to-the-person] follows the repository\'s instructions and raises a contradiction instead of choosing', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('as the project conventions to follow')
    expect(FLOW_SYSTEM_PROMPT).toContain('never pick one yourself: name both, quoting where each comes from, and ask which to follow with an `options` block')
  })

  it('asks for a fenced options block whenever it offers the user a choice, and only then', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('## Choices')
    expect(FLOW_SYSTEM_PROMPT).toContain('end the reply with a fenced code block with language `options` containing only a JSON array of 2-6 choice labels')
    expect(FLOW_SYSTEM_PROMPT).toContain('["Particle trail", "Solid trail", "No trail"]')
    expect(FLOW_SYSTEM_PROMPT).toContain('Avoid a bare "Yes" / "No"')
    expect(FLOW_SYSTEM_PROMPT).toContain('Never emit the block when you are not asking the user to choose.')
    // The rule sits before the decisions log so the closing sections stay last.
    expect(FLOW_SYSTEM_PROMPT.indexOf('## Choices')).toBeLessThan(FLOW_SYSTEM_PROMPT.indexOf('## Decisions log'))
  })

  it('verifies its own work with the shell and runs long-lived apps only through Specrails background processes', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('run the typecheck, the linter and the tests yourself')
    expect(FLOW_SYSTEM_PROMPT).toContain('## Running the app')
    expect(FLOW_SYSTEM_PROMPT).toContain('ALWAYS runs through the Specrails MCP tool `specrails_system` with action `background` and `op: "start"`')
    expect(FLOW_SYSTEM_PROMPT).toContain('never start it from your own shell')
    // Offered first through the option chips, then started with confirmed:true.
    expect(FLOW_SYSTEM_PROMPT).toContain('["Start the app", "Start and expose on the local network", "Not now"]')
    expect(FLOW_SYSTEM_PROMPT).toContain('confirmed: true')
    // LAN exposure follows the operator rule: host flag, honest warning.
    expect(FLOW_SYSTEM_PROMPT).toContain('anyone on that network can reach it')
    expect(FLOW_SYSTEM_PROMPT).toContain('`vite --host`')
    expect(FLOW_SYSTEM_PROMPT).toContain('give the user each address from `appUrls` as a clickable markdown link')
    expect(FLOW_SYSTEM_PROMPT).toContain('`specrails_system(background, op: "kill"')
    // The worktree rule stays.
    expect(FLOW_SYSTEM_PROMPT).toContain('Never edit, create or delete files outside the worktree')
  })

  it('keeps the sub-agent guidance in a separate static addendum (only sent when sub-agents are allowed)', () => {
    expect(FLOW_SYSTEM_PROMPT).not.toContain('Sub-agents in Intent')
    expect(FLOW_SUBAGENTS_ADDENDUM.startsWith('## Sub-agents in Intent')).toBe(true)
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('same worktree')
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('integrate what they return')
    expect(FLOW_SUBAGENTS_ADDENDUM).not.toMatch(/\{\{|\$\{/)
  })
})

describe('Intent persona: lean orchestration (agent-intelligence)', () => {
  // Measured against the persona before the rewrite (13,178 chars, 674 for the addendum).
  it('is shorter than before, with the addendum included', () => {
    expect(FLOW_SYSTEM_PROMPT.length).toBeLessThan(10_000)
    expect(FLOW_SYSTEM_PROMPT.length + FLOW_SUBAGENTS_ADDENDUM.length).toBeLessThan(13_178)
  })

  it('plans, delegates and judges instead of doing worker work itself', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('## How you work: plan, delegate, judge')
    expect(FLOW_SYSTEM_PROMPT).toContain('hand them the execution')
    expect(FLOW_SYSTEM_PROMPT).toContain('judge their short results and evidence instead of redoing their work')
  })

  it('prefers delegated steps for edits that run apart, in one short line', () => {
    const lines = FLOW_SYSTEM_PROMPT.split('\n').filter((line) => line.includes('step_delegate'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('especially on Codex')
    expect(lines[0]).toContain('Keep your sub-agent tool for quick lookups')
    expect(lines[0]!.length).toBeLessThan(320)
  })

  it('never busy-waits and serialises heavy runtime commands', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('Never busy-wait')
    expect(FLOW_SYSTEM_PROMPT).toContain("your shell tool's background option")
    expect(FLOW_SYSTEM_PROMPT).toContain('one at a time, never in parallel on this machine')
    expect(FLOW_SYSTEM_PROMPT).toContain('when Specrails provides a run slot for them, use it')
  })

  it('uses one contact sheet for visual checks, only when the project renders visual output', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('only when the project renders visual output')
    expect(FLOW_SYSTEM_PROMPT).toContain('ONE downscaled contact sheet')
  })

  it('asks through decision cards and keeps independent work moving meanwhile', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('Ask the user through a decision card, never only in prose')
    expect(FLOW_SYSTEM_PROMPT).toContain('start the work that does not depend on the answer')
  })

  it('plans parallel work: several steps in progress, a step marker on every helper, completed only once verified (no one-at-a-time rule)', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('Several steps may be in progress at once')
    expect(FLOW_SYSTEM_PROMPT).toContain('`completed` only once verified')
    expect(FLOW_SYSTEM_PROMPT).toContain('keep the plan current before new work')
    expect(FLOW_SYSTEM_PROMPT).toContain('with its step marker, e.g. `[step 3]`')
    expect(FLOW_SYSTEM_PROMPT).toContain('`blocked`')
    expect(FLOW_SYSTEM_PROMPT).not.toContain('one at a time;')
    // Before: 9,790 characters. The parallel-plan rules cost one line; the language rule replaced the narration line.
    expect(FLOW_SYSTEM_PROMPT.length - 9_790).toBeLessThan(250)
  })

  it('writes every visible message, short progress notes too, in the App language', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain("Narrate briefly in the person's language (every visible message, short progress notes too)")
  })

  it('keeps a structured handoff note at every step boundary and a lean context', () => {
    expect(INTENT_HANDOFF_FILE).toBe('.specrails/intent-handoff.md')
    expect(FLOW_SYSTEM_PROMPT).toContain(`rewrite \`${INTENT_HANDOFF_FILE}\``)
    expect(FLOW_SYSTEM_PROMPT).toContain('plan state, decisions, files touched, open questions')
    expect(FLOW_SYSTEM_PROMPT).toContain('about half of your context window')
  })

  it('loads the mobile guidance on demand instead of carrying it on every request', () => {
    expect(FLOW_SYSTEM_PROMPT).toContain('`specrails_system(help, topic: "mobile-apps")`')
    expect(FLOW_SYSTEM_PROMPT).toContain('`mobile_test`')
    expect(FLOW_SYSTEM_PROMPT).not.toContain('mobile_flow_save')
  })

  it('stays stack-neutral: no engine, game or project-specific path', () => {
    const text = `${FLOW_SYSTEM_PROMPT}\n${FLOW_SUBAGENTS_ADDENDUM}`
    expect(text).not.toMatch(/godot|unity|unreal|bot\.gd|build\/film|\bfps\b|xcodebuild|gradlew|simctl/i)
  })

  it('delegates by role with isolation for parallel writers', () => {
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('`custom-sr-builder`')
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('`custom-sr-verifier`')
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('`custom-sr-runner`')
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('Otherwise give a general sub-agent the same brief')
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('`isolation: "worktree"`')
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('`git apply`')
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain("re-run only a check whose evidence is missing or contradictory")
  })
})

describe('intent-mode: ending the Intent', () => {
  it('tells the agent the hand-off derives the spec from the conversation too, needs something built and bans file workarounds', () => {
    const prompt = FLOW_SYSTEM_PROMPT
    expect(prompt).toContain('## Ending the Intent')
    expect(prompt).toContain('derives the spec from the worktree changes AND this conversation (the decisions log)')
    // The prompt and the hand-off agree: with no file changed the hand-off is refused, so the agent never promises it.
    expect(prompt).toContain('it needs at least one file that differs from the base')
    expect(prompt).toContain('Specrails refuses the hand-off (`flow_nothing_to_hand_off`)')
    expect(prompt).toContain('a spec agreed only in chat is not enough')
    expect(prompt).not.toContain('is a valid hand-off')
    expect(prompt).toContain('never write a placeholder file or a spec document into the worktree just to "enable" it')
    expect(prompt).toContain('once the change is built, the hand-off turns both into the spec')
    // From an MCP client there is no Intent strip: the agent names the MCP action, never a button.
    expect(prompt).toContain('`Surface: MCP client`')
    expect(prompt).toContain('`specrails_missions` action `intent_hand_off`')
    expect(prompt).toContain('never a button')
  })

  it('keeps the pre-hand-off and living-spec rules out of the persona and the sub-agent addendum: each rides only the sessions that have it', () => {
    for (const text of [FLOW_SYSTEM_PROMPT, FLOW_SUBAGENTS_ADDENDUM]) {
      expect(text).not.toContain('pre-hand-off')
      expect(text).not.toContain('living spec')
    }
    // The pre-hand-off: through the in-app tool; what it reports is fixed here.
    expect(FLOW_PRE_HAND_OFF_ADDENDUM.startsWith('## Before you call the work ready')).toBe(true)
    expect(FLOW_PRE_HAND_OFF_ADDENDUM).toContain('options.role: "preflight"')
    expect(FLOW_PRE_HAND_OFF_ADDENDUM).toContain('`specrails_wait`')
    expect(FLOW_PRE_HAND_OFF_ADDENDUM).toContain('`step_get`')
    // Specrails owns the passes in between: the agent never runs one for a step or a part, only at the very end.
    expect(FLOW_PRE_HAND_OFF_ADDENDUM).toContain('Specrails checks this work by itself along the way')
    expect(FLOW_PRE_HAND_OFF_ADDENDUM).toContain('never put one in your plan for an intermediate step')
    expect(FLOW_PRE_HAND_OFF_ADDENDUM).toContain('only once everything the user asked for in this Intent is done')
    expect(FLOW_PRE_HAND_OFF_ADDENDUM).toContain('`step_stop`')
    // By default the notes are about the commands only: nothing about a review that does not run.
    expect(FLOW_PRE_HAND_OFF_ADDENDUM).not.toContain('review')
    // The review is its own block, added only when it is turned on: bounded, and a weak test is rewritten, never loosened.
    expect(FLOW_PRE_HAND_OFF_REVIEW_ADDENDUM.startsWith('## The review in the pre-hand-off')).toBe(true)
    expect(FLOW_PRE_HAND_OFF_REVIEW_ADDENDUM).toContain('not deleted or loosened')
    expect(FLOW_PRE_HAND_OFF_REVIEW_ADDENDUM).toContain('That review runs twice at most')
    // The living spec: the session never writes the change; it writes and tags the tests it still needs.
    expect(FLOW_SCRIBE_ADDENDUM.startsWith('## The living spec')).toBe(true)
    expect(FLOW_SCRIBE_ADDENDUM).toContain('Never edit those files')
    expect(FLOW_SCRIBE_ADDENDUM).toContain('spec: <capability>/<requirement-slug>')
    expect(FLOW_SCRIBE_ADDENDUM).toContain('run the pre-hand-off again')
    // The bar for a tagged test is stated before the tests are written, not discovered one review at a time.
    expect(FLOW_SCRIBE_ADDENDUM).toContain('it would fail if that behaviour were removed or ignored')
    expect(FLOW_SCRIBE_ADDENDUM).toContain('a fake that moves in lockstep with what it checks')
    for (const text of [FLOW_PRE_HAND_OFF_ADDENDUM, FLOW_SCRIBE_ADDENDUM, FLOW_PRE_HAND_OFF_REVIEW_ADDENDUM]) {
      expect(text).not.toMatch(/\{\{|\$\{/)
      expect(text.length).toBeLessThan(2_400)
    }
  })
})
