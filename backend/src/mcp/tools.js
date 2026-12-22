// MCP tools exposed by the Hogwarts Studio CRM connector.
//   role "client"    → the studio owner's Claude: read the system, submit/track SRS requests
//   role "developer" → you: same, plus moving requests through statuses
// No tool reads or writes live CRM business data (clients, payments, shoots…).

import mongoose from "mongoose";
import { z } from "zod";
import * as code from "./codebase.js";
import { SrsRequest, SRS_STATUSES, SRS_TYPES, SRS_PRIORITIES } from "../models/srsRequest.models.js";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const BOTH = ["client", "developer"];

const moduleKeys = Object.keys(code.MODULES);
const json = (v) => JSON.stringify(v, null, 1);

// ── SRS helpers ─────────────────────────────────────────────────────────────
async function nextSrsId() {
    const counters = mongoose.connection.collection("counters");
    const r = await counters.findOneAndUpdate(
        { _id: "srsRequest" },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: "after" }
    );
    const seq = (r?.value ?? r)?.seq;
    return `SRS-${String(seq).padStart(4, "0")}`;
}

async function findSrs(id) {
    const srsId = String(id).trim().toUpperCase().replace(/^(\d+)$/, (n) => `SRS-${n.padStart(4, "0")}`);
    const doc = await SrsRequest.findOne({ srsId });
    if (!doc) throw new Error(`No requirement ${srsId}. Use list_requirements to see existing IDs.`);
    return doc;
}

function formatSrs(d) {
    const lines = [
        `${d.srsId} — ${d.title}`,
        `Status: ${d.status} | Module: ${d.module} | Type: ${d.type} | Priority: ${d.priority}`,
        `Submitted: ${d.createdAt?.toISOString()} | Last update: ${d.updatedAt?.toISOString()}`,
        "",
        "Description:", d.description,
    ];
    if (d.currentBehaviour) lines.push("", "Current behaviour:", d.currentBehaviour);
    if (d.expectedBehaviour) lines.push("", "Expected behaviour:", d.expectedBehaviour);
    if (d.acceptanceCriteria?.length) lines.push("", "Acceptance criteria:", ...d.acceptanceCriteria.map((c, i) => `  ${i + 1}. ${c}`));
    if (d.affectedRoles?.length) lines.push("", `Affected roles: ${d.affectedRoles.join(", ")}`);
    if (d.relatedFiles?.length) lines.push(`Related files: ${d.relatedFiles.join(", ")}`);
    if (d.comments?.length) {
        lines.push("", "Comments:");
        for (const c of d.comments) lines.push(`  [${c.createdAt?.toISOString().slice(0, 16)}] ${c.author}: ${c.text}`);
    }
    if (d.history?.length) {
        lines.push("", "Status history:");
        for (const h of d.history) lines.push(`  ${h.at?.toISOString().slice(0, 16)} ${h.by}: ${h.from ?? "-"} → ${h.to}${h.note ? ` (${h.note})` : ""}`);
    }
    return lines.join("\n");
}

// ── Tool definitions ────────────────────────────────────────────────────────
export const TOOLS = [
    {
        name: "get_system_overview",
        title: "System overview",
        description: "Start here. Summary of the Hogwarts Studio CRM: what it does, architecture (Next.js frontend, Express/MongoDB backend, n8n automations), staff roles, the list of business modules, and counts of pages/routes/models.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({}),
        run: () => json(code.overview()),
    },
    {
        name: "get_module",
        title: "Module details",
        description: "Everything related to one business module: its frontend pages (with which roles see them), Next.js API routes, backend API endpoints, data models and source files. Use this before writing a requirement for that area.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({ module: z.enum(moduleKeys).describe("Module key from get_system_overview") }),
        run: ({ module }) => json(code.moduleDetail(module)),
    },
    {
        name: "list_api_routes",
        title: "List API routes",
        description: "All backend Express endpoints (method, path, handler, who can call it) and Next.js API routes. Optional text filter, e.g. 'shoot' or 'payments'.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({ filter: z.string().optional().describe("Case-insensitive text to filter by") }),
        run: (a) => json(code.apiRoutes(a)),
    },
    {
        name: "get_data_model",
        title: "Data models",
        description: "Database models (MongoDB collections). Without a name: lists all models. With a name (e.g. 'Client', 'Shoot', 'Payment'): every field with type, allowed values (enums), required/default, and references.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({ name: z.string().optional().describe("Model name, e.g. Shoot") }),
        run: (a) => json(code.dataModels(a)),
    },
    {
        name: "list_frontend_pages",
        title: "Frontend pages",
        description: "Every screen (URL) in the CRM web app, its source file, sidebar label, and which staff roles see it in the sidebar.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({}),
        run: () => json(code.frontendPages()),
    },
    {
        name: "list_files",
        title: "List source files",
        description: "List source files in the snapshot, optionally under a path prefix (e.g. 'backend/src/controllers/' or 'frontend/components/sales/') and/or of one kind.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({
            path_prefix: z.string().optional(),
            kind: z.enum(["doc", "config", "backend-route", "backend-controller", "backend-model", "backend-middleware", "backend-validator", "backend-service", "backend-job", "backend-core", "frontend-page", "frontend-api-route", "frontend-app", "frontend-component", "frontend-hook", "frontend-lib"]).optional(),
        }),
        run: (a) => code.listFiles(a).join("\n") || "No files match.",
    },
    {
        name: "read_file",
        title: "Read source file",
        description: "Read a source file (read-only, max 600 lines per call, with line numbers). Paths are repo-relative, e.g. 'backend/src/controllers/shoot.controllers.js'.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({
            path: z.string(),
            start_line: z.number().int().min(1).optional(),
            end_line: z.number().int().min(1).optional(),
        }),
        run: (a) => code.readFile(a),
    },
    {
        name: "search_code",
        title: "Search source code",
        description: "Search all source files for text (or a regex). Returns file:line matches. Good for finding where a field, label, status or button is used.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({
            query: z.string().min(1),
            regex: z.boolean().optional(),
            case_sensitive: z.boolean().optional(),
            path_prefix: z.string().optional(),
            max_results: z.number().int().min(1).max(150).optional(),
        }),
        run: (a) => code.searchCode(a),
    },

    // ── SRS inbox ───────────────────────────────────────────────────────────
    {
        name: "submit_requirement",
        title: "Submit requirement (SRS)",
        description:
            "Submit a new requirement / change request to the developer. Only call this after showing the user the full drafted requirement and getting their explicit OK. " +
            "Write it in plain business language; be specific about current vs expected behaviour, and give testable acceptance criteria. Returns the new SRS ID.",
        roles: BOTH,
        annotations: WRITE,
        input: z.object({
            title: z.string().min(5).max(200).describe("Short summary, e.g. 'Allow rescheduling a shoot from the Shoot dashboard'"),
            module: z.string().describe(`Main module affected. One of: ${moduleKeys.join(", ")} (or 'other')`),
            type: z.enum(SRS_TYPES),
            priority: z.enum(SRS_PRIORITIES),
            description: z.string().min(10).describe("What is needed and why (business reason)"),
            current_behaviour: z.string().optional().describe("How the system behaves today"),
            expected_behaviour: z.string().optional().describe("How it should behave after the change"),
            acceptance_criteria: z.array(z.string()).min(1).describe("Testable conditions, e.g. 'Sales user sees a Reschedule button on confirmed shoots'"),
            affected_roles: z.array(z.string()).optional().describe("Staff roles affected, e.g. ['sales','manager']"),
            related_files: z.array(z.string()).optional().describe("Source files you found relevant (optional)"),
        }),
        run: async (a, ctx) => {
            const doc = await SrsRequest.create({
                srsId: await nextSrsId(),
                title: a.title,
                module: a.module,
                type: a.type,
                priority: a.priority,
                description: a.description,
                currentBehaviour: a.current_behaviour || "",
                expectedBehaviour: a.expected_behaviour || "",
                acceptanceCriteria: a.acceptance_criteria,
                affectedRoles: a.affected_roles || [],
                relatedFiles: a.related_files || [],
                submittedBy: ctx.role,
                history: [{ by: ctx.role, to: "submitted" }],
            });
            return `Submitted ${doc.srsId}: "${doc.title}". Status: submitted. The developer has been given this requirement; track it with get_requirement("${doc.srsId}").`;
        },
    },
    {
        name: "list_requirements",
        title: "List requirements",
        description: "List submitted requirements (SRS) with their current status. Filter by status or module.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({
            status: z.enum(SRS_STATUSES).optional(),
            module: z.string().optional(),
            limit: z.number().int().min(1).max(200).optional(),
        }),
        run: async ({ status, module, limit = 50 }) => {
            const q = {};
            if (status) q.status = status;
            if (module) q.module = module;
            const docs = await SrsRequest.find(q).sort({ createdAt: -1 }).limit(limit).lean();
            if (!docs.length) return "No requirements found.";
            return docs
                .map((d) => `${d.srsId} [${d.status}] (${d.priority}, ${d.type}, ${d.module}) ${d.title} — ${d.comments?.length || 0} comment(s), updated ${d.updatedAt.toISOString().slice(0, 10)}`)
                .join("\n");
        },
    },
    {
        name: "get_requirement",
        title: "Get requirement",
        description: "Full details of one requirement: description, acceptance criteria, comments/questions from the developer, and status history.",
        roles: BOTH,
        annotations: READ_ONLY,
        input: z.object({ srs_id: z.string().describe("e.g. SRS-0003 or 3") }),
        run: async ({ srs_id }) => formatSrs(await findSrs(srs_id)),
    },
    {
        name: "comment_on_requirement",
        title: "Comment on requirement",
        description: "Add a comment to a requirement: answer the developer's question, add detail, or (developer) ask the client something. A client reply on a 'needs_info' requirement moves it back to 'in_review'.",
        roles: BOTH,
        annotations: WRITE,
        input: z.object({ srs_id: z.string(), text: z.string().min(1).max(10000) }),
        run: async ({ srs_id, text }, ctx) => {
            const doc = await findSrs(srs_id);
            doc.comments.push({ author: ctx.role, text });
            if (ctx.role === "client" && doc.status === "needs_info") {
                doc.history.push({ by: "client", from: doc.status, to: "in_review", note: "client replied" });
                doc.status = "in_review";
            }
            await doc.save();
            return `Comment added to ${doc.srsId}. Status: ${doc.status}.`;
        },
    },
    {
        name: "update_requirement",
        title: "Edit requirement",
        description: "Edit the details of a requirement you submitted. Only allowed while its status is 'submitted' or 'needs_info'. Only pass the fields to change.",
        roles: BOTH,
        annotations: WRITE,
        input: z.object({
            srs_id: z.string(),
            title: z.string().min(5).max(200).optional(),
            module: z.string().optional(),
            type: z.enum(SRS_TYPES).optional(),
            priority: z.enum(SRS_PRIORITIES).optional(),
            description: z.string().min(10).optional(),
            current_behaviour: z.string().optional(),
            expected_behaviour: z.string().optional(),
            acceptance_criteria: z.array(z.string()).min(1).optional(),
            affected_roles: z.array(z.string()).optional(),
        }),
        run: async ({ srs_id, ...a }, ctx) => {
            const doc = await findSrs(srs_id);
            if (ctx.role === "client" && !["submitted", "needs_info"].includes(doc.status)) {
                throw new Error(`${doc.srsId} is '${doc.status}' and can no longer be edited. Add a comment instead.`);
            }
            const map = { current_behaviour: "currentBehaviour", expected_behaviour: "expectedBehaviour", acceptance_criteria: "acceptanceCriteria", affected_roles: "affectedRoles" };
            for (const [k, v] of Object.entries(a)) if (v !== undefined) doc[map[k] || k] = v;
            await doc.save();
            return `${doc.srsId} updated.\n\n${formatSrs(doc)}`;
        },
    },

    // ── Developer only ──────────────────────────────────────────────────────
    {
        name: "set_requirement_status",
        title: "Set requirement status (developer)",
        description: "Developer only. Move a requirement to a new status (in_review, needs_info, approved, in_progress, done, rejected). The note is also posted as a comment the client can see.",
        roles: ["developer"],
        annotations: WRITE,
        input: z.object({
            srs_id: z.string(),
            status: z.enum(SRS_STATUSES),
            note: z.string().max(10000).optional().describe("Shown to the client, e.g. the question for needs_info or the reason for rejected"),
        }),
        run: async ({ srs_id, status, note }) => {
            const doc = await findSrs(srs_id);
            doc.history.push({ by: "developer", from: doc.status, to: status, note: note || "" });
            doc.status = status;
            if (note) doc.comments.push({ author: "developer", text: note });
            await doc.save();
            return `${doc.srsId} → ${status}.`;
        },
    },
];

export const PROMPTS = [
    {
        name: "write_requirement",
        title: "Write a requirement for the CRM",
        description: "Turn an idea or problem into a clear, developer-ready requirement (SRS) for the Hogwarts Studio CRM, then submit it.",
        arguments: [{ name: "idea", description: "What you want changed, added or fixed, in your own words", required: true }],
        render: ({ idea }) =>
            `I want to request a change to the Hogwarts Studio CRM:\n\n"${idea}"\n\n` +
            "Please:\n" +
            "1. Use get_system_overview and get_module (and read_file/search_code where useful) to understand how this part of the CRM works today.\n" +
            "2. Ask me any questions needed to make the requirement unambiguous (who uses it, which roles, edge cases).\n" +
            "3. Draft the requirement: title, module, type, priority, description, current behaviour, expected behaviour, acceptance criteria, affected roles.\n" +
            "4. Show me the draft and wait for my OK before calling submit_requirement.",
    },
];

export function toolsForRole(role) {
    return TOOLS.filter((t) => t.roles.includes(role));
}

export function toolSchema(t) {
    const { $schema, ...schema } = z.toJSONSchema(t.input);
    return { name: t.name, title: t.title, description: t.description, inputSchema: schema, annotations: { title: t.title, ...t.annotations } };
}
