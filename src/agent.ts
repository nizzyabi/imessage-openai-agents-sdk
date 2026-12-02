import { Agent, type RunContext, tool } from '@openai/agents'
import { z } from 'zod'
import { createReturn, findOrder } from './orders.ts'

// What the agent knows about the conversation it is answering.
export type TurnContext = {
  // Instructions Keiki sends with every turn (agent settings, contact notes, channel rules).
  keikiInstructions: string
}

const style = `Keep replies short, like a text message: one to three sentences, plain text, no markdown.`

// The SDK calls this on every run, so each turn gets Keiki's instructions for that conversation.
const withKeiki =
  (base: string) =>
  (runContext: RunContext<TurnContext>) =>
    [base, style, runContext.context.keikiInstructions].filter(Boolean).join('\n\n')

const model = process.env.OPENAI_MODEL || undefined

export const lookupOrder = tool({
  name: 'lookup_order',
  description: 'Look up an order by its ID and return its item, status and delivery date.',
  parameters: z.object({ order_id: z.string().describe('The order ID, for example A1001') }),
  execute: async ({ order_id }) => (await findOrder(order_id)) ?? { error: `No order ${order_id}` },
})

export const startReturn = tool({
  name: 'start_return',
  description: 'Start a return for a delivered order and get a prepaid return label link.',
  parameters: z.object({
    order_id: z.string(),
    reason: z.string().describe('Why the customer is returning it, in their words'),
  }),
  execute: async ({ order_id, reason }) => {
    const order = await findOrder(order_id)
    if (!order) return { error: `No order ${order_id}` }
    if (!order.returnable) return { error: `Order ${order.id} can't be returned yet (status: ${order.status})` }
    return createReturn(order.id, reason)
  },
})

export const returnsAgent = new Agent<TurnContext>({
  name: 'Returns',
  handoffDescription: 'Handles returns and refunds for delivered orders.',
  instructions: withKeiki(
    `You handle returns for Acme.
Get the order ID, then look it up before anything else. If it can't be returned, say why and stop.
If it can, ask for the reason if you don't have it, start the return and send the label link.`,
  ),
  tools: [lookupOrder, startReturn],
  model,
})

export const agent = new Agent<TurnContext>({
  name: 'Acme assistant',
  instructions: withKeiki(
    `You are the assistant for Acme, a product people text on iMessage.
Answer order questions with lookup_order. Never guess an order's status.
Hand returns and refunds to the Returns agent.`,
  ),
  tools: [lookupOrder],
  handoffs: [returnsAgent],
  model,
})
