// Read-only queries over codebase-snapshot.json (built by buildSnapshot.js).
// Nothing here touches the repo on disk, the database, or the environment.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const snapshotPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "codebase-snapshot.json");

let cache = null;
export function snapshot() {
    if (!cache) {
        if (!fs.existsSync(snapshotPath)) {
            throw new Error("Codebase snapshot missing on the server. The developer needs to run `npm run mcp:snapshot` in backend/ and redeploy.");
        }
        cache = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
    }
    return cache;
}

// Business areas of the CRM, mapped to path keywords (lower-case substring match).
export const MODULES = {
    sales_pipeline: {
        label: "Sales pipeline: leads, proposals, payment links, deal stages",
        keywords: ["/client.", "/clients/", "/clients.", "sales/", "salesdashboard", "sales.models", "proposal", "pipeline/", "payment-link", "confirm-payment", "paymentstatus", "setaddonprice", "setrevisionprice", "lib/workflow", "use-workflow", "status-config"],
    },
    client_profiles: { label: "Client profiles & public onboarding form", keywords: ["clientprofile", "client-profile", "onboarding"] },
    shoots: { label: "Shoot scheduling, logistics, shoot team dashboards", keywords: ["shoot"] },
    editing: { label: "Editing projects, editor tasks, revisions, deliveries", keywords: ["editing", "editor", "revision", "assigneditor", "uploaddrivelink"] },
    corrections: { label: "Corrections raised on deliveries", keywords: ["correction"] },
    payments: { label: "Payments, verification, screenshots, installments", keywords: ["payment", "uploadscreenshot"] },
    finance: { label: "Finance dashboard & expenses", keywords: ["finance", "expense"] },
    upsell_crosssell: { label: "Upsell & cross-sell pipeline for existing clients", keywords: ["upsell"] },
    sales_targets: { label: "Sales targets per salesperson", keywords: ["salestarget", "sales-target"] },
    marketing: { label: "Marketing tasks dashboard", keywords: ["marketing"] },
    attendance_leave: { label: "Attendance check-in/out, leave & leave balances", keywords: ["attendance", "leave"] },
    notifications: { label: "In-app & push notifications", keywords: ["notification", "vapid", "pwa", "sw.js"] },
    dashboards_analytics: { label: "Management dashboards, analytics, realtime summaries", keywords: ["dashboard", "analytics", "realtime", "statcard"] },
    manager_tools: { label: "Manager task board & custom service routing", keywords: ["manager", "route-custom-service", "routecustomservice"] },
    auth_users_settings: { label: "Login, users, roles, profile, settings, navigation", keywords: ["auth", "user", "login", "password", "settings", "orgchart", "header", "sidebar", "navigation"] },
    chatbot: { label: "In-app AI chat assistant", keywords: ["chat"] },
};

function filesForModule(key) {
    const kws = MODULES[key].keywords;
    return Object.keys(snapshot().files).filter((p) => kws.some((k) => p.toLowerCase().includes(k)));
}

export function overview() {
    const s = snapshot();
    const kinds = {};
    for (const f of Object.values(s.files)) kinds[f.kind] = (kinds[f.kind] || 0) + 1;
    return {
        product: "Hogwarts Studio CRM: CRM + operations platform for a video production studio (leads → proposal → payment → shoot → editing → delivery → upsell), plus attendance, finance, marketing and team management.",
        snapshot: { commit: s.commit, generatedAt: s.generatedAt },
        architecture: {
            frontend: "Next.js 13 App Router + React 18 + TypeScript + Tailwind + Radix/shadcn UI. Pages in frontend/app/(dashboard)/*. The browser calls Next.js API route handlers in frontend/app/api/*, which proxy to the Express backend with the user's session.",
            backend: "Express 5 + Mongoose (MongoDB). All routes under /api/v1, wired in backend/src/app.js. Pattern: routes/ → controllers/ → models/. JWT auth for staff; some routes also accept n8n automation calls.",
            automations: "n8n workflows (proposal emails, payment links, payment confirmation, shoot scheduling + calendar invites, editor assignment, onboarding emails) triggered by webhooks from the frontend/backend.",
            jobs: "Cron job for attendance (backend/src/jobs/attendance.cron.js).",
        },
        staffRoles: ["super_admin", "admin", "manager", "sales", "shoot", "editor", "marketing"],
        modules: Object.fromEntries(Object.entries(MODULES).map(([k, v]) => [k, v.label])),
        counts: {
            backendApiRoutes: s.api.routes.length,
            frontendPages: s.frontend.pages.length,
            nextjsApiRoutes: s.frontend.apiRoutes.length,
            dataModels: s.models.length,
            filesByKind: kinds,
        },
        notes: [
            `Route files present but NOT mounted (inactive): ${s.api.unmountedRouteFiles.join(", ") || "none"}.`,
            `Generic UI primitives (shadcn) not included as source: ${s.uiPrimitives.join(", ")}.`,
            "Contact details, webhook hosts and secrets are redacted in this snapshot. There is no access to live CRM data.",
        ],
    };
}

export function moduleDetail(key) {
    if (!MODULES[key]) throw new Error(`Unknown module "${key}". Valid: ${Object.keys(MODULES).join(", ")}`);
    const s = snapshot();
    const set = new Set(filesForModule(key));
    const byKind = {};
    for (const p of set) (byKind[s.files[p].kind] ||= []).push(p);
    return {
        module: key,
        description: MODULES[key].label,
        frontendPages: s.frontend.pages.filter((p) => set.has(p.file)),
        nextjsApiRoutes: s.frontend.apiRoutes.filter((r) => set.has(r.file)),
        backendApiRoutes: s.api.routes.filter((r) => set.has(r.file)).map(({ method, path, handler, access }) => ({ method, path, handler, access })),
        dataModels: s.models.filter((m) => set.has(m.file)).map((m) => m.name),
        filesByKind: byKind,
    };
}

export function apiRoutes({ filter } = {}) {
    const s = snapshot();
    const f = filter?.toLowerCase();
    const match = (o) => !f || JSON.stringify(o).toLowerCase().includes(f);
    return {
        backend: s.api.routes.filter(match),
        nextjs: s.frontend.apiRoutes.filter(match),
        unmountedRouteFiles: s.api.unmountedRouteFiles,
    };
}

export function dataModels({ name } = {}) {
    const s = snapshot();
    if (!name) return s.models.map((m) => ({ name: m.name, collection: m.collection, file: m.file, fieldCount: m.fields.length }));
    const m = s.models.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (!m) throw new Error(`No model "${name}". Available: ${s.models.map((x) => x.name).join(", ")}`);
    return m;
}

export function frontendPages() {
    return snapshot().frontend.pages;
}

export function listFiles({ path_prefix = "", kind } = {}) {
    const s = snapshot();
    return Object.entries(s.files)
        .filter(([p, f]) => p.startsWith(path_prefix) && (!kind || f.kind === kind))
        .map(([p, f]) => `${p}  (${f.kind}, ${f.lines} lines)`);
}

const MAX_LINES_PER_READ = 600;

export function readFile({ path: p, start_line = 1, end_line }) {
    const s = snapshot();
    const norm = p.replace(/\\/g, "/").replace(/^\.?\//, "");
    const f = s.files[norm];
    if (!f) {
        const base = path.posix.basename(norm).toLowerCase();
        const near = Object.keys(s.files).filter((k) => k.toLowerCase().includes(base)).slice(0, 10);
        throw new Error(`File not in snapshot: ${norm}.${near.length ? ` Did you mean: ${near.join(", ")}` : " Use list_files or search_code to find files."}`);
    }
    const lines = f.content.split("\n");
    const start = Math.max(1, start_line);
    const end = Math.min(lines.length, end_line ?? start + MAX_LINES_PER_READ - 1, start + MAX_LINES_PER_READ - 1);
    const body = lines.slice(start - 1, end).map((l, i) => `${String(start + i).padStart(5)}  ${l}`).join("\n");
    const more = end < lines.length ? `\n\n[showing lines ${start}-${end} of ${lines.length}; call again with start_line=${end + 1} for more]` : "";
    return `${norm}  (${f.kind}, ${lines.length} lines)\n\n${body}${more}`;
}

export function searchCode({ query, regex = false, case_sensitive = false, path_prefix = "", max_results = 40 }) {
    const s = snapshot();
    let re;
    try {
        re = new RegExp(regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), case_sensitive ? "" : "i");
    } catch (e) {
        throw new Error(`Invalid regex: ${e.message}`);
    }
    const hits = [];
    let total = 0;
    for (const [p, f] of Object.entries(s.files)) {
        if (!p.startsWith(path_prefix)) continue;
        const lines = f.content.split("\n");
        for (let i = 0; i < lines.length; i++) {
            if (re.test(lines[i])) {
                total++;
                if (hits.length < max_results) hits.push(`${p}:${i + 1}: ${lines[i].trim().slice(0, 220)}`);
            }
        }
    }
    if (!hits.length) return `No matches for ${JSON.stringify(query)}${path_prefix ? ` under ${path_prefix}` : ""}.`;
    return `${total} match(es)${total > hits.length ? `, showing first ${hits.length}` : ""}:\n${hits.join("\n")}`;
}
