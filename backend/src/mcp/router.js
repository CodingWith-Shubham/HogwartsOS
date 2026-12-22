// Remote MCP endpoint (Streamable HTTP transport, stateless, JSON responses).
//
//   POST /mcp/<token>                    ← claude.ai custom connector URL
//   POST /mcp   Authorization: Bearer …  ← Claude Code / other MCP clients
//
// Tokens come from env:
//   MCP_CLIENT_TOKEN     → role "client"    (studio owner's Claude)
//   MCP_DEVELOPER_TOKEN  → role "developer" (you)
// If neither is set, the endpoint is disabled (404).

import { Router } from "express";
import crypto from "node:crypto";
import { TOOLS, PROMPTS, toolsForRole, toolSchema } from "./tools.js";

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "hogwarts-studio-crm", title: "Hogwarts Studio CRM", version: "1.0.0" };

const INSTRUCTIONS = `You are connected to the Hogwarts Studio CRM system map.
- You can explore how the CRM is built (screens, roles, API endpoints, database fields, source code) — read-only. There is no access to live business data (clients, payments, shoots).
- Start with get_system_overview, then get_module for the area the user is talking about.
- The user's goal is to send clear requirements (SRS) to their developer. When they describe a change, investigate how that area works today, ask clarifying questions, then draft: title, module, type, priority, description, current behaviour, expected behaviour, testable acceptance criteria, affected roles.
- ALWAYS show the full draft and get the user's explicit approval before calling submit_requirement.
- Use list_requirements / get_requirement to check status and developer questions; answer questions with comment_on_requirement.
- Explain things to the user in plain business language, not code, unless they ask for technical detail.`;

const RATE_LIMIT_PER_MIN = 120;
const hits = new Map();

function digest(s) {
    return crypto.createHash("sha256").update(String(s)).digest();
}

function roleForToken(token) {
    if (!token) return null;
    const d = digest(token);
    const candidates = [
        ["client", process.env.MCP_CLIENT_TOKEN],
        ["developer", process.env.MCP_DEVELOPER_TOKEN],
    ];
    for (const [role, secret] of candidates) {
        if (secret && secret.length >= 24 && crypto.timingSafeEqual(d, digest(secret))) return role;
    }
    return null;
}

function rateLimited(role) {
    const now = Date.now();
    const arr = (hits.get(role) || []).filter((t) => now - t < 60_000);
    arr.push(now);
    hits.set(role, arr);
    return arr.length > RATE_LIMIT_PER_MIN;
}

const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result });

async function handleMessage(msg, role) {
    if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
        // A response from the client, or junk. Responses need no reply.
        return msg && ("result" in msg || "error" in msg) ? null : rpcError(msg?.id, -32600, "Invalid Request");
    }
    const isNotification = msg.id === undefined || msg.id === null;
    if (isNotification) return null; // notifications/initialized, notifications/cancelled, …

    const { id, method, params = {} } = msg;
    try {
        switch (method) {
            case "initialize": {
                const requested = params.protocolVersion;
                return rpcResult(id, {
                    protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
                    capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
                    serverInfo: SERVER_INFO,
                    instructions: INSTRUCTIONS,
                });
            }
            case "ping":
                return rpcResult(id, {});
            case "tools/list":
                return rpcResult(id, { tools: toolsForRole(role).map(toolSchema) });
            case "tools/call": {
                const tool = TOOLS.find((t) => t.name === params.name);
                if (!tool || !tool.roles.includes(role)) return rpcError(id, -32602, `Unknown tool: ${params.name}`);
                const parsed = tool.input.safeParse(params.arguments ?? {});
                if (!parsed.success) {
                    const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ");
                    return rpcResult(id, { content: [{ type: "text", text: `Invalid arguments: ${detail}` }], isError: true });
                }
                try {
                    const text = await tool.run(parsed.data, { role });
                    console.log(`[mcp] ${role} ${tool.name}`);
                    return rpcResult(id, { content: [{ type: "text", text: String(text) }] });
                } catch (e) {
                    console.warn(`[mcp] ${role} ${tool.name} failed: ${e.message}`);
                    return rpcResult(id, { content: [{ type: "text", text: `Error: ${e.message}` }], isError: true });
                }
            }
            case "prompts/list":
                return rpcResult(id, { prompts: PROMPTS.map(({ render, ...p }) => p) });
            case "prompts/get": {
                const p = PROMPTS.find((x) => x.name === params.name);
                if (!p) return rpcError(id, -32602, `Unknown prompt: ${params.name}`);
                const args = params.arguments || {};
                for (const a of p.arguments) if (a.required && !args[a.name]) return rpcError(id, -32602, `Missing argument: ${a.name}`);
                return rpcResult(id, { description: p.description, messages: [{ role: "user", content: { type: "text", text: p.render(args) } }] });
            }
            case "resources/list":
                return rpcResult(id, { resources: [] });
            case "resources/templates/list":
                return rpcResult(id, { resourceTemplates: [] });
            default:
                return rpcError(id, -32601, `Method not found: ${method}`);
        }
    } catch (e) {
        console.error("[mcp] internal error", e);
        return rpcError(id, -32603, "Internal error");
    }
}

export function createMcpRouter() {
    const router = Router();

    const enabled = (req, res, next) =>
        process.env.MCP_CLIENT_TOKEN || process.env.MCP_DEVELOPER_TOKEN ? next() : res.status(404).json({ success: false, message: "Route not found" });

    const handle = async (req, res) => {
        const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
        const role = roleForToken(req.params.token || bearer);
        if (!role) return res.status(401).json(rpcError(null, -32001, "Unauthorized"));
        if (rateLimited(role)) return res.status(429).json(rpcError(null, -32002, "Too many requests, slow down."));

        const body = req.body;
        if (body === undefined || (typeof body === "object" && !Array.isArray(body) && !Object.keys(body).length)) {
            return res.status(400).json(rpcError(null, -32700, "Parse error: expected a JSON-RPC body with Content-Type: application/json"));
        }

        if (Array.isArray(body)) {
            const out = (await Promise.all(body.map((m) => handleMessage(m, role)))).filter(Boolean);
            return out.length ? res.json(out) : res.status(202).end();
        }
        const out = await handleMessage(body, role);
        return out ? res.json(out) : res.status(202).end();
    };

    // Stateless server: no SSE stream, no sessions to delete.
    const notAllowed = (req, res) => res.set("Allow", "POST").status(405).json(rpcError(null, -32000, "Method not allowed"));

    router.post("/", enabled, handle);
    router.post("/:token", enabled, handle);
    router.get(["/", "/:token"], enabled, notAllowed);
    router.delete(["/", "/:token"], enabled, notAllowed);
    return router;
}
