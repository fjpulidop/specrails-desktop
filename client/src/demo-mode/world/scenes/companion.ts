/**
 * Scene "Companion": the board of the Rails scene with a paired phone beside it. A mission begun on
 * the computer waits for an answer; from the phone the person gives it, agrees to the Intent, launches,
 * and merges, and each side follows the other because both are screens of the same app.
 */
import { missionWorld, newMission } from '../mission-world'
import { DEMO_PROJECT } from '../project'
import type { Scene, SceneTurn } from '../scene'
import { spentOn } from '../spending-world'
import { companionSceneText } from './companion-text'
import { orderAgain } from './mcp'
import { mcpSceneText } from './mcp-text'
import { railsScene, script } from './rails'
import { railsSceneText } from './rails-text'

const AGAIN = 55, MISSION = 'demo-mission-55'

export function companionScene(language: string, now = Date.now()): Scene {
  const text = companionSceneText(language), rails = railsSceneText(language), { again } = mcpSceneText(language), board = railsScene(language, now)
  const ago = (minutes: number): string => new Date(now - minutes * 60_000).toISOString()

  async function reply({ conversation, text: answer, stage, define }: SceneTurn): Promise<void> {
    if (conversation.id !== MISSION || missionWorld.get(MISSION)?.title === again.title) return stage.say(text.anything)
    await stage.tool({ tool: 'Read', input: 'src/cart/cart.ts' })
    await stage.tool({ tool: 'Grep', input: 'priceAt', output: 'src/orders/order-line.ts\nsrc/cart/cart.ts' })
    await define(orderAgain(again, MISSION, { question: text.price, answer: answer.trim() }))
    missionWorld.name(MISSION, again.title)
    await stage.say(text.understood)
  }

  return {
    ...board,
    id: 'companion',
    phone: true,
    missions: [
      {
        conversation: newMission(MISSION, text.asked, ago(3)),
        messages: [
          { id: `${MISSION}-ask`, conversation_id: MISSION, role: 'user', content: text.asked, created_at: ago(5), delivery_status: 'delivered' },
          { id: `${MISSION}-question`, conversation_id: MISSION, role: 'assistant', content: text.question, created_at: ago(3) },
        ],
      },
      ...board.missions,
    ],
    builds: { ...board.builds, [AGAIN]: script(AGAIN, again, rails) },
    spending: { projects: [{ id: DEMO_PROJECT.id, name: DEMO_PROJECT.name, weight: 0.62, specs: spentOn(board.records, board.past), missions: text.talks }] },
    reply,
  }
}
