# Hogwarts Studio CRM — MCP connector

Lets the client's Claude (claude.ai / Claude desktop) understand how the CRM is built and send you
requirements (SRS). You pick them up from Claude Code through the same server.

## What it exposes

| Tool | Who | What |
|---|---|---|
| `get_system_overview` | client, developer | Product, architecture, roles, module list, counts |
| `get_module` | client, developer | Pages, endpoints, models and files for one module (shoots, payments, editing…) |
| `list_api_routes` | client, developer | Every Express endpoint (method, path, handler, who can call it) + Next.js API routes |
| `get_data_model` | client, developer | Mongoose models and their fields / enums |
| `list_frontend_pages` | client, developer | Every screen and which roles see it in the sidebar |
| `list_files`, `read_file`, `search_code` | client, developer | Read-only source browsing |
| `submit_requirement` | client, developer | Create an SRS request (`SRS-0001`, …) |
| `list_requirements`, `get_requirement` | client, developer | Track requests, see developer questions |
| `comment_on_requirement` | client, developer | Discussion thread on a request |
| `update_requirement` | client, developer | Edit (client: only while `submitted` / `needs_info`) |
| `set_requirement_status` | **developer only** | `in_review` → `needs_info` → `approved` → `in_progress` → `done` / `rejected` |

Plus a prompt, **write_requirement**, that walks the client's Claude through drafting a good SRS.

**Not exposed:** live CRM data (clients, payments, shoots, users), `.env`, `seed.js`, migration
scripts, n8n workflow files. Emails, phone numbers and webhook hosts are redacted in the snapshot.
SRS requests are stored in the `srsrequests` MongoDB collection (counter in `counters`).

## How the code view works

The server does not read the repo at runtime. `npm run mcp:snapshot` builds
`src/mcp/codebase-snapshot.json` (redacted source + route/page/model indexes) from the git-tracked
files. **Re-run it and commit the JSON whenever you ship changes**, otherwise the client sees old code:

```bash
cd backend
npm run mcp:snapshot
git add src/mcp/codebase-snapshot.json
```

## Setup (production, `api.hogwartsstudios.com`)

1. Generate two long random tokens:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Add them to the backend's `.env` on the server and restart:
   ```
   MCP_CLIENT_TOKEN=<token A>       # give to the client (inside the URL)
   MCP_DEVELOPER_TOKEN=<token B>    # keep for yourself
   ```
   With neither set, `/mcp` returns 404. Tokens shorter than 24 characters are ignored.
3. The client's Claude talks to the server over HTTPS. If nginx sits in front, it must pass `/mcp` through to Express.
   The client token is part of the URL, so turn off access logging for `/mcp` in nginx, or tokens end up in the logs:
   ```nginx
   location /mcp { access_log off; proxy_pass http://127.0.0.1:8000; proxy_set_header Host $host; }
   ```

## Client: connect in Claude

Claude → **Settings → Connectors → Add custom connector**
- Name: `Hogwarts Studio CRM`
- URL: `https://api.hogwartsstudios.com/mcp/<MCP_CLIENT_TOKEN>`
- Leave the OAuth fields empty.

On a Team or Enterprise plan, an org owner may need to add the connector first.
Then, in a chat, enable the connector and say e.g. *"Use the write_requirement prompt: I want shoot
staff to reschedule shoots themselves."*

## Developer: connect Claude Code

```bash
claude mcp add --transport http hogwarts-crm https://api.hogwartsstudios.com/mcp \
  --header "Authorization: Bearer <MCP_DEVELOPER_TOKEN>"
```

Then: *"List submitted requirements"*, *"Implement SRS-0003"*,
*"Ask the client on SRS-0004 whether managers also need this"* (→ `set_requirement_status needs_info`).

## Rotating access

To revoke the client's access, change `MCP_CLIENT_TOKEN` and restart. Give them the new URL.

## Protocol notes

Stateless Streamable HTTP (JSON-RPC 2.0 over `POST`, JSON responses, no SSE), protocol versions
2024-11-05 → 2025-11-25. It is implemented directly in `router.js`, with no SDK dependency.
Rate limit: 120 requests/min per role.
