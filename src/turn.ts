import { type Agent, type AgentInputItem, assistant, getDefaultModel, run, user } from '@openai/agents'
import { completeWithRetry, createTurnClient, type KeikiTurn, keikiMessagesPrompt } from '@onkeiki/channels'
import { agent as defaultAgent, type TurnContext } from './agent.ts'

// Keiki's conversation history plus the new messages become the run's input.
export function turnInput(turn: KeikiTurn): AgentInputItem[] {
  return [
    ...turn.history.map(entry => (entry.role === 'assistant' ? assistant(entry.content) : user(entry.content))),
    user(keikiMessagesPrompt(turn.messages)),
  ]
}

// Runs one Keiki turn: typing indicator, the Agents SDK run, the reply, then completion.
// Keiki always gets a completion, so a failed or cancelled run never leaves the turn open.
export async function runTurn(
  turn: KeikiTurn,
  turnToken: string,
  options: { signal?: AbortSignal; agent?: Agent<TurnContext, any> } = {},
): Promise<void> {
  const client = createTurnClient({ turnUrl: turn.keiki.turnUrl, turnToken })
  const deadline = AbortSignal.timeout(Math.max(1_000, Date.parse(turn.deadline) - Date.now()))
  const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline

  try {
    if (!turn.silent) await client.typing()

    const result = await run(options.agent ?? defaultAgent, turnInput(turn), {
      context: { keikiInstructions: turn.instructions },
      maxTurns: 8,
      signal,
    })

    const text = String(result.finalOutput ?? '').trim()
    if (text && !turn.silent) {
      const sent = await client.message(text, { idempotencyKey: `${turn.turnId}:reply` })
      if (!sent.ok) throw new Error(`message_delivery_failed:${sent.code}`)
    }

    const usage = result.state.usage
    await completeWithRetry(client, {
      status: 'completed',
      usage: { model: process.env.OPENAI_MODEL || getDefaultModel(), tokensIn: usage.inputTokens, tokensOut: usage.outputTokens },
    })
  } catch (error) {
    const message = signal.aborted ? 'cancelled' : error instanceof Error ? error.message : String(error)
    console.error(`turn ${turn.turnId} failed: ${message}`)
    await completeWithRetry(client, { status: 'failed', error: message.slice(0, 500) }).catch(() => {})
  }
}
