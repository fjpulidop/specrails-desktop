# From Intent to Spec

Say what you want. The agent looks at your project and writes your request down as an **Intent**: what you will be able to do, and how you will know that it is done. You read one card and press one button. From then on it is a **Spec**: what the agent builds, and what its work is checked against.

## What happens

1. **You say what you want**, in your own words, in a mission.
2. **The agent looks at your project.** While it defines what to build, it only reads: it cannot change anything. If your folder is behind the [integration branch](../building/5-checkouts-and-ports.md) that builds start from, it looks at what that branch has, and the card tells you.
3. **It presents the Intent** on one card. A row above the message box shows it, and the panel opens by itself the first time; **Esc** closes it.
4. **Auto Check reads it** with fresh eyes, and the agent settles what comes up.
5. **You say yes.** There is no need to wait for the reading: press, and it goes ahead as soon as it is read. If something comes up that only you can answer, it stops and tells you.

## What the card says

| On the card | What it tells you |
| --- | --- |
| The title and the first line | What you will be able to do when it is done |
| **Yours to decide** | What only you can answer, three questions at most |
| **When it is done** | The criteria: what has to be true, one line each, and how each one is checked |
| **What I will do if you say nothing** | What the agent decided for you, why, and the other way of doing it |
| **How you will see it** | What to do first to see it working |
| **Careful** | Above the buttons: what cannot be undone, or what other people will notice |
| **What comes after it** | What you asked for and this one leaves for later |
| At the end, folded | **Problem**, **What I leave out**, **What has to be respected**, **What I found** in the project and what **Auto Check** said |

An Intent says what and why, never how. If a part of the how matters to you, say it: it goes under **What has to be respected**. When a screen changes shape, the agent adds a sketch without being asked. With several repositories, the card also says which ones the work changes.

## Answer what is yours

Each question comes with the answers that fit your project, and with an example in figures when it helps. Choose one, write your own under **Something else…**, or choose **Let the agent decide**. What your answer adds, and what it takes out, is read right under the question. If it changes something that was not prepared, the agent writes it in and it is read again; a yes you give meanwhile waits for that.

An answer is **Recommended** only when your own words or your project ask for it, or when nearly anyone would take it. If you leave the question alone, your yes takes that one, and the card says so beside the buttons. When each answer would give you something different, none is recommended and the question waits for you: until you answer it, nothing is saved or built.

## Change what you do not like

- **What the agent decided**: choose the other way, or write what you want instead. **Leave it as it was** goes back to what the agent decided.
- **A criterion**: write over it, remove it, or **Add a criterion**.
- **Everything else**: write over it on the card, or tell the agent in the conversation.

What you change by hand is read again before it is built. If the agent rewords something you wrote, the card shows what it said before.

Some criteria only you can judge, such as “it looks calm”. They say **For you to judge** and never hold a delivery back: the delivery lists them for you to look at.

An Intent can go on in another mission: open one and ask for it by its number, such as #12. From then on it is there, and the mission it came from says where it went.

## Say yes

One press accepts the whole card and saves it as a Spec. There is nothing to accept one by one.

- **Build it now**: the agent builds it in this conversation, with you.
- **Leave it to build alone**: it goes to a rail, in a mission of its own, and you go on with something else. The mission you defined it in is archived, and the new one takes its place. It stays if it has something else pending, and it comes back if you undo. **Limits…** sets the most time and money it may use.
- **Just save it**: to build it another day.

Saying it in the conversation counts too: “go ahead”, “leave it to build alone”. The Spec keeps the words you said yes with.

**Undo** takes your yes back while nothing is built. See [live or alone](../building/1-live-or-alone.md).

## What Auto Check does

Auto Check is a second reader. It knows what you wrote, but not what the agent answered. It reads the Intent as an agent that had to build it alone would, and marks what is vague, what no criterion covers and what it would have to guess. The agent of your mission answers what your project already answers and corrects the rest; what only you know becomes a question on the card. It reads twice at most, and the second time only what changed. If the Intent cannot be read, the card says why and offers **Try again**. When it is something that passes, such as having no connection, the yes you have given stays: it is tried again by itself, and then it goes ahead.

What it settled is at the end of the card, under **Auto Check**. If it would still change something, choose **Use it**, **Let the agent sort it out** or **It is fine as it is**. You can also say yes with that pending. If something comes up while your yes waits for the reading, the card shows it to you first and asks for a second press.

**Run Auto Check and save it**, under **More actions** while there is something left to settle, goes on without you: it takes the recommended answers, settles what is marked and saves the Spec. It does not start building, and it stops if there is something only you can answer.

## Small changes

When the agent sees that there is little to do, the card says **Small change** and is shorter. The rest is under **Details**, which says how many decisions the agent has taken for you. It is read once and built with less ceremony, but with the same guarantees: its own checkout, a proof of each criterion, an independent review and a pull request. **Take a closer look** treats it as any other.

## A plan of several Specs

For something bigger, the agent defines the first part, one you can use as soon as it is done, and lists everything else you named under **What comes after it**. **Define this too**, under that list, has it write the rest, and you have a plan: several Intents in order, beginning with the one in front of you, just as you left it. You can agree to that one without waiting for the others. One card shows the steps of a plan, each with what you will be able to do when it is done, and what you have to decide to begin. What later steps ask, and what the agent decided, is one line each, and opens. Open a step to read it whole or to change it. What several steps ask is asked once.

**Build the plan** accepts it and begins with the first step, here with you; the others follow on their own, one after another, as a [chain](../building/4-chains.md). One that still needs an answer of yours waits for it when its turn comes. **Leave it to build alone** builds them all without you, and **Just save it** leaves them saved.

## Specs without a conversation

An assistant connected through [MCP](../integrations/5-mcp-server.md) can present an Intent too. It is read in the same way, and the yes is still yours. An older Spec without criteria opens as an Intent the first time you build it.
