import { Hono } from 'hono'
import { keikiTurn } from './keiki.ts'

export const app = new Hono()

app.get('/', c => c.text('OpenAI Agents SDK agent for iMessage. Keiki sends turns to POST /keiki/turn.'))
app.post('/keiki/turn', c => keikiTurn(c.req.raw))
