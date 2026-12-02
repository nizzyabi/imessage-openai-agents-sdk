# Working on this repo

This is a public starter: a Hono server on Node that answers iMessage conversations through Keiki's external harness, with the agent built on the OpenAI Agents SDK (`@openai/agents`).

- Use only real `@onkeiki/*` and `@openai/agents` exports. Check the package's types in `node_modules` before using an API.
- Agent tools are channel-neutral (`lookup_order`, `start_return`, `reply`, `send_file`), never named after a channel (`imessage_*`).
- Secrets live only in environment variables. `.env` and `.env*.local` stay gitignored; `.env.example` lists every variable with no values.
- Keep the app small and readable: one file per concern in `src/`, no frameworks beyond Hono and the Agents SDK.
- README claims must match the code. Update the README in the same commit as the code it describes.
- Copy follows Keiki positioning: "Put your product in iMessage". Say "your product", not "your company" or "business". Don't name competitors, write comparison copy, or make unconfirmed claims.
- Before pushing, run `npm run typecheck`, `npm test` and `npm run build`.
