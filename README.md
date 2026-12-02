# Put ChatGPT on iMessage with the OpenAI Agents SDK

Put your product in iMessage: an [OpenAI Agents SDK](https://openai.github.io/openai-agents-js/) agent that answers your customers' text messages through [Keiki](https://onkeiki.com).

Your agent, your model, your servers. Keiki runs the iMessage line and the conversation, and sends each new message to this server as a signed turn.

The example agent is a support assistant for a demo store: it looks up orders with a tool and hands returns to a second agent, so you can see tools and handoffs working over iMessage before you swap in your own.

## Deploy

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/nizzyabi/imessage-openai-agents-sdk)

The button reads [`render.yaml`](render.yaml) and asks for `OPENAI_API_KEY`, plus `OPENAI_MODEL`, `KEIKI_AGENT_ID` and `KEIKI_SIGNING_SECRET`, which can stay empty until you have the agent. Any host that runs a long-lived Node process works the same way.

Then point a Keiki agent at the deployed route. In the [Keiki dashboard](https://onkeiki.com), open the agent, set its harness to external, choose push and set the endpoint URL to `https://your-app.example.com/keiki/turn` (or set `harness` and `harness_config` with the [developer API](https://onkeiki.com/docs/external-harness)). [Attach an iMessage line](https://onkeiki.com/docs/channels#imessage-lines) to the agent and text it.

The server verifies Keiki's Ed25519 platform signature, so no secret is needed. That signature proves the turn came from Keiki, not which agent sent it, so set `KEIKI_AGENT_ID` to your agent's ID and the server rejects turns for any other agent. Or generate a signing secret on the same page and set it as `KEIKI_SIGNING_SECRET`, which ties requests to your agent by itself.

Run it locally:

```sh
cp .env.example .env         # add OPENAI_API_KEY
npm install
npm run dev                  # http://localhost:3000
cloudflared tunnel --url http://localhost:3000   # set <tunnel URL>/keiki/turn as the agent's endpoint
```

## How a text becomes a reply

1. A customer texts your iMessage line. Keiki POSTs a signed `keiki.turn` to `POST /keiki/turn` with the new messages, the conversation history and the agent's instructions.
2. [`src/keiki.ts`](src/keiki.ts) verifies the signature on the raw body, answers `202` right away, and starts the turn in the background.
3. [`src/turn.ts`](src/turn.ts) shows the typing indicator, runs the agent with the Agents SDK's `run()`, sends the final answer back to the thread, and completes the turn with token usage.
4. If Keiki cancels the turn, the run is aborted and the turn is closed as cancelled.

The heart of it, trimmed from [`src/turn.ts`](src/turn.ts):

```ts
const client = createTurnClient({ turnUrl: turn.keiki.turnUrl, turnToken })
await client.typing()

const result = await run(agent, turnInput(turn), {
  context: { keikiInstructions: turn.instructions },
  maxTurns: 8,
  signal,
})

await client.message(result.finalOutput, { idempotencyKey: `${turn.turnId}:reply` })
await completeWithRetry(client, { status: 'completed', usage })
```

## The agent

[`src/agent.ts`](src/agent.ts) is plain Agents SDK code:

```ts
export const agent = new Agent<TurnContext>({
  name: 'Acme assistant',
  instructions: withKeiki(`You are the assistant for Acme, a product people text on iMessage. ...`),
  tools: [lookupOrder],
  handoffs: [returnsAgent],
  model,
})
```

- **Tools.** `lookup_order` and `start_return` are `tool()`s with zod parameters. They read demo data from [`src/orders.ts`](src/orders.ts); replace those two functions with calls to your product's API.
- **Handoffs.** Returns go to the `Returns` agent, which has its own instructions and tools.
- **Keiki's instructions.** `withKeiki()` adds the instructions Keiki sends with each turn (your agent settings and contact notes from the dashboard) and a texting style rule to every agent's prompt.
- **Model.** `OPENAI_MODEL` sets the model for both agents. When it's empty, the Agents SDK default is used.

## Environment

| Variable | Required | What it does |
| --- | --- | --- |
| `OPENAI_API_KEY` | yes | Key the Agents SDK uses for the model and for exporting traces to the OpenAI dashboard. |
| `OPENAI_MODEL` | no | Model for both agents. Defaults to the Agents SDK default. |
| `KEIKI_SIGNING_SECRET` | no | Optional agent signing secret, generated in the Keiki dashboard. When unset, Keiki's platform signature is verified instead. |
| `KEIKI_AGENT_ID` | recommended | Your agent's ID. Turns for other agents get `401 unknown_agent`. Set this or `KEIKI_SIGNING_SECRET` before going live. |
| `PORT` | no | Port to listen on. Defaults to `3000`. |

## Test

```sh
npm test          # signature checks, a full turn against a fake Keiki API, tools, handoff, cancel, failure
npm run typecheck
npm run build
```

The tests run the real server and Agents SDK with a scripted model, so they need no API keys.

## Files

```
src/
  server.ts   starts the Node server
  app.ts      Hono routes: GET / and POST /keiki/turn
  keiki.ts    verifies Keiki's signature, acknowledges, starts or cancels turns
  turn.ts     one turn: typing, Agents SDK run, reply, completion
  agent.ts    the agents, their tools and handoff
  orders.ts   demo data; replace with your product's API
```

## FAQ

**Can I use my existing Agents SDK agent?** Yes. Import it in `src/turn.ts` in place of `agent` and pass Keiki's instructions through the run context, as `withKeiki()` does.

**Does the agent need Keiki-specific tools to reply?** No. The server sends the agent's final output to the thread, so any agent that returns text works.

**What happens when the customer texts again mid-turn?** Keiki sends the new text to the server as an arrival, which this starter acknowledges and leaves to Keiki, so the next turn answers it. If Keiki cancels a turn, the server aborts that run and no reply goes out.

**Does it work on WhatsApp too?** The same turn arrives from every channel you attach to the Keiki agent, so the code doesn't change.

## Links

- [Keiki external harness docs](https://onkeiki.com/docs/external-harness)
- [OpenAI Agents SDK for TypeScript](https://openai.github.io/openai-agents-js/)
- [Template page](https://onkeiki.com/templates/imessage-openai-agents-sdk)

## License

MIT
