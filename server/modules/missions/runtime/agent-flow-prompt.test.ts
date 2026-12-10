import { describe, expect, it } from 'vitest'
import { FLOW_SUBAGENTS_ADDENDUM, FLOW_SYSTEM_PROMPT, buildFlowSystemPrompt } from './agent-flow-prompt'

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
    expect(FLOW_SYSTEM_PROMPT.indexOf('## Running the app')).toBeLessThan(FLOW_SYSTEM_PROMPT.indexOf('## Choices'))
  })

  it('keeps the sub-agent guidance in a separate static addendum (only sent when sub-agents are allowed)', () => {
    expect(FLOW_SYSTEM_PROMPT).not.toContain('Sub-agents in Intent')
    expect(FLOW_SUBAGENTS_ADDENDUM.startsWith('## Sub-agents in Intent')).toBe(true)
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('same worktree')
    expect(FLOW_SUBAGENTS_ADDENDUM).toContain('integrate what they return')
    expect(FLOW_SUBAGENTS_ADDENDUM).not.toMatch(/\{\{|\$\{/)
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
})
