import {
  KeikiSignatureError,
  KeikiSigningSecretMissingError,
  KeikiTurnKeysUnavailableError,
  verifyKeikiDispatch,
} from '@onkeiki/channels'
import { runTurn } from './turn.ts'

// Turns still running, so a cancellation from Keiki can stop the model mid-run.
const running = new Map<string, AbortController>()

// Keiki POSTs one signed request per turn. Verify the raw body, acknowledge with 202
// right away, and answer in the background through the turn API.
// With KEIKI_SIGNING_SECRET set, the request is checked against it; without it, against
// Keiki's Ed25519 platform signature, and the turn token Keiki sends authenticates the reply.
// The platform signature proves Keiki sent the turn, not which agent it is for, so
// KEIKI_AGENT_ID limits the server to your agent.
export async function keikiTurn(request: Request): Promise<Response> {
  let verified
  try {
    verified = await verifyKeikiDispatch(
      { rawBody: await request.text(), headers: request.headers },
      { signingSecret: process.env.KEIKI_SIGNING_SECRET || undefined, turnKeys: {} },
    )
  } catch (error) {
    if (error instanceof KeikiSignatureError) return Response.json({ error: error.code }, { status: 401 })
    if (error instanceof KeikiSigningSecretMissingError) return Response.json({ error: 'signing_secret_missing' }, { status: 401 })
    // Keiki's public keys couldn't be fetched: a 503 makes Keiki retry the turn.
    if (error instanceof KeikiTurnKeysUnavailableError) return Response.json({ error: 'turn_keys_unavailable' }, { status: 503 })
    throw error
  }

  const agentId = process.env.KEIKI_AGENT_ID
  const forAgent = verified.kind === 'turn' ? verified.turn.agentId : verified.kind === 'cancelled' ? verified.cancelled.agentId : undefined
  if (agentId && forAgent !== undefined && forAgent !== agentId) return Response.json({ error: 'unknown_agent' }, { status: 401 })

  if (verified.kind === 'turn') {
    const { turn, turnToken } = verified
    if (!running.has(turn.turnId)) {
      const controller = new AbortController()
      running.set(turn.turnId, controller)
      void runTurn(turn, turnToken, { signal: controller.signal }).finally(() => running.delete(turn.turnId))
    }
  } else if (verified.kind === 'cancelled') {
    running.get(verified.cancelled.turnId)?.abort()
  }
  // Arrivals and reactions are acknowledged and left to Keiki: an arrival the turn
  // doesn't consume is answered by the next turn.
  return Response.json({ accepted: true }, { status: 202 })
}
