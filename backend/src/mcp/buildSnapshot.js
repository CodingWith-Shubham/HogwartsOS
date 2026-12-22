// Builds src/mcp/codebase-snapshot.json: a redacted, read-only copy of the
// CRM's source (backend + frontend) plus derived indexes (API routes, pages,
// data models). The deployed backend serves this file to the MCP connector,
// so the client's Claude can understand the system without access to the repo,
// the database, or any secrets.
//
// Run from backend/:   npm run mcp:snapshot
// Re-run (and commit the JSON) whenever the code changes.

import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import mongoose from "mongoose";

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, "../..");
const repoRoot = path.resolve(backendRoot, "..");
const outFile = path.join(here, "codebase-snapshot.json");

// ── What goes in ────────────────────────────────────────────────────────────
const INCLUDE_PREFIXES = [
  "backend/src/",
  "frontend/app/",
  "frontend/components/",
  "frontend/lib/",
  "frontend/hooks/",
];
const INCLUDE_FILES = [
  "README.md",
  "DASHBOARD_ANALYTICS_SUMMARY.md",
  "backend/package.json",
  "frontend/package.json",
  "frontend/next.config.js",
  "frontend/tailwind.config.ts",
];
const EXCLUDE = [
  /^backend\/src\/seed\.js$/, // real staff names / phones / emails
  /^backend\/src\/scripts\//, // one-off DB migration scripts
  /^backend\/src\/mcp\//, // this server itself
  /^frontend\/components\/ui\//, // generated shadcn primitives (listed by name only)
  /(^|\/)\.env/,
];
const TEXT_EXT = /\.(js|cjs|mjs|ts|tsx|jsx|json|md|css)$/;
const MAX_FILE_BYTES = 400_000;

// ── Redaction ───────────────────────────────────────────────────────────────
function redact(text) {
  return text
    // Webhook hosts (n8n endpoints can be triggered without auth)
    .replace(/https?:\/\/[A-Za-z0-9.-]+(?=\/webhook)/g, "https://[webhook-host-redacted]")
    .replace(/https?:\/\/n8n\.[A-Za-z0-9.-]+/g, "https://[n8n-host-redacted]")
    // JWT-looking tokens
    .replace(/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g, "[token-redacted]")
    // MongoDB connection strings
    .replace(/mongodb(\+srv)?:\/\/[^\s'"`]+/g, "mongodb://[redacted]")
    // Email addresses
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, "[email-redacted]")
    // Indian mobile numbers (optionally +91 / 91 prefixed)
    .replace(/(?<![\w.])(?:\+?91[\s-]?)?[6-9]\d{9}(?![\w])/g, "[phone-redacted]");
}

// ── Classification ──────────────────────────────────────────────────────────
function classify(p) {
  if (p.endsWith(".md")) return "doc";
  if (p.startsWith("backend/src/routes/")) return "backend-route";
  if (p.startsWith("backend/src/controllers/")) return "backend-controller";
  if (p.startsWith("backend/src/models/")) return "backend-model";
  if (p.startsWith("backend/src/middlewares/")) return "backend-middleware";
  if (p.startsWith("backend/src/validators/")) return "backend-validator";
  if (p.startsWith("backend/src/services/")) return "backend-service";
  if (p.startsWith("backend/src/jobs/")) return "backend-job";
  if (p.startsWith("backend/src/")) return "backend-core";
  if (/^frontend\/app\/api\/.*route\.ts$/.test(p)) return "frontend-api-route";
  if (/^frontend\/app\/.*page\.tsx$/.test(p)) return "frontend-page";
  if (p.startsWith("frontend/app/")) return "frontend-app";
  if (p.startsWith("frontend/components/")) return "frontend-component";
  if (p.startsWith("frontend/hooks/") || p.startsWith("frontend/lib/hooks/")) return "frontend-hook";
  if (p.startsWith("frontend/lib/")) return "frontend-lib";
  return "config";
}

// ── Backend API route index ─────────────────────────────────────────────────
const AUTH_MIDDLEWARE = {
  verifyJWT: "staff login (JWT)",
  verifyJWTOrN8N: "staff login or n8n automation",
  verifyN8n: "n8n automation only",
  n8nAuth: "n8n automation only",
  verifyPublicClientToken: "public client onboarding link",
};

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function splitArgs(argStr) {
  const out = [];
  let depth = 0, cur = "";
  for (const ch of argStr) {
    if ("([{".includes(ch)) depth++;
    if (")]}".includes(ch)) depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// Reads balanced parentheses starting at src[i] === "("
function readParens(src, i) {
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === "(") depth++;
    else if (src[j] === ")") { depth--; if (depth === 0) return { inner: src.slice(i + 1, j), end: j + 1 }; }
  }
  return { inner: src.slice(i + 1), end: src.length };
}

function parseRouteFile(src) {
  src = stripComments(src);
  const routes = [];
  let routerWideAuth = null;
  const re = /router\.(get|post|put|patch|delete|use|route)\s*\(/g;
  let m;
  while ((m = re.exec(src))) {
    const kind = m[1];
    const { inner, end } = readParens(src, m.index + m[0].length - 1);
    const args = splitArgs(inner);
    if (kind === "use") {
      const auth = args.find((a) => AUTH_MIDDLEWARE[a]);
      if (auth) routerWideAuth = auth;
      continue;
    }
    const pushRoute = (method, p, handlerArgs) => {
      const mws = handlerArgs.slice(0, -1);
      const auth = mws.find((a) => AUTH_MIDDLEWARE[a]) || routerWideAuth;
      routes.push({
        method: method.toUpperCase(),
        path: p,
        handler: handlerArgs.at(-1) || null,
        middleware: mws.filter((a) => !AUTH_MIDDLEWARE[a]),
        access: auth ? AUTH_MIDDLEWARE[auth] : "public",
      });
    };
    const pathArg = (args[0] || "").replace(/^['"`]|['"`]$/g, "");
    if (kind === "route") {
      // chained .get(...).post(...)
      let k = end;
      const chain = /^\s*\.(get|post|put|patch|delete)\s*\(/;
      let cm;
      while ((cm = chain.exec(src.slice(k)))) {
        const open = k + cm[0].length - 1;
        const r = readParens(src, open);
        pushRoute(cm[1], pathArg, splitArgs(r.inner));
        k = r.end;
      }
      re.lastIndex = k;
    } else {
      pushRoute(kind, pathArg, args.slice(1));
    }
  }
  return routes;
}

function buildApiIndex(files) {
  const appSrc = files["backend/src/app.js"]?.content || "";
  const imports = {};
  for (const m of appSrc.matchAll(/import\s+(\w+)\s+from\s+['"]\.\/routes\/([\w.-]+)['"]/g)) {
    imports[m[1]] = `backend/src/routes/${m[2]}`;
  }
  const mounts = {};
  for (const m of appSrc.matchAll(/app\.use\(\s*['"]([^'"]+)['"]\s*,\s*(\w+)\s*\)/g)) {
    if (imports[m[2]]) mounts[imports[m[2]]] = m[1];
  }
  const routes = [];
  const unmounted = [];
  for (const [p, f] of Object.entries(files)) {
    if (f.kind !== "backend-route") continue;
    const base = mounts[p];
    if (!base) { unmounted.push(p); continue; }
    for (const r of parseRouteFile(fs.readFileSync(path.join(repoRoot, p), "utf8"))) {
      const full = (base + (r.path === "/" ? "" : r.path)).replace(/\/+/g, "/");
      routes.push({ ...r, path: full, file: p });
    }
  }
  return { routes, unmountedRouteFiles: unmounted };
}

// ── Frontend indexes ────────────────────────────────────────────────────────
function urlFromAppPath(p, suffix) {
  const rel = p.slice("frontend/app".length, -suffix.length).replace(/\/\([^)]+\)/g, "");
  return rel === "" ? "/" : rel.replace(/\/$/, "") || "/";
}

function buildFrontendIndex(files) {
  const navSrc = files["frontend/lib/navigation.ts"]?.content || "";
  const nav = {};
  for (const m of navSrc.matchAll(/label:\s*'([^']+)',\s*href:\s*'([^']+)'[^}]*roles:\s*\[([^\]]*)\]/g)) {
    nav[m[2]] = { label: m[1], roles: m[3].match(/'([^']+)'/g).map((s) => s.slice(1, -1)) };
  }
  const pages = [];
  const apiRoutes = [];
  for (const [p, f] of Object.entries(files)) {
    if (f.kind === "frontend-page") {
      const url = urlFromAppPath(p, "/page.tsx");
      pages.push({ url, file: p, navLabel: nav[url]?.label || null, rolesInSidebar: nav[url]?.roles || null });
    } else if (f.kind === "frontend-api-route") {
      const url = urlFromAppPath(p, "/route.ts");
      const methods = [...f.content.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
      apiRoutes.push({ url, methods: [...new Set(methods)], file: p });
    }
  }
  pages.sort((a, b) => a.url.localeCompare(b.url));
  apiRoutes.sort((a, b) => a.url.localeCompare(b.url));
  return { pages, apiRoutes };
}

// ── Data models (introspected from the real Mongoose schemas) ───────────────
function describeSchema(schema) {
  const fields = [];
  schema.eachPath((name, type) => {
    if (name === "__v") return;
    const o = type.options || {};
    const f = { name, type: type.instance };
    if (type.instance === "Array" && type.caster) f.itemType = type.caster.instance;
    if (type.schema) f.fields = describeSchema(type.schema);
    const en = type.enumValues?.length ? type.enumValues : type.caster?.enumValues;
    if (en?.length) f.enum = en;
    if (o.required) f.required = true;
    if (o.ref || type.caster?.options?.ref) f.ref = o.ref || type.caster.options.ref;
    if (o.unique) f.unique = true;
    if (o.default !== undefined && typeof o.default !== "function") f.default = o.default;
    fields.push(f);
  });
  return fields;
}

async function buildModelIndex(files) {
  const models = [];
  for (const p of Object.keys(files).filter((p) => files[p].kind === "backend-model")) {
    const before = new Set(mongoose.modelNames());
    try {
      await import(pathToFileURL(path.join(repoRoot, p)).href);
    } catch (e) {
      console.warn(`  ! could not load ${p}: ${e.message}`);
      continue;
    }
    for (const name of mongoose.modelNames().filter((n) => !before.has(n))) {
      const model = mongoose.model(name);
      models.push({
        name,
        collection: model.collection.collectionName,
        file: p,
        timestamps: Boolean(model.schema.options.timestamps),
        fields: describeSchema(model.schema),
      });
    }
  }
  return models.sort((a, b) => a.name.localeCompare(b.name));
}

// ── Main ────────────────────────────────────────────────────────────────────
async function main() {
  const tracked = execSync("git ls-files", { cwd: repoRoot, encoding: "utf8" }).split("\n").filter(Boolean);
  const files = {};
  const uiPrimitives = [];
  for (const p of tracked) {
    if (p.startsWith("frontend/components/ui/")) uiPrimitives.push(path.basename(p, ".tsx"));
    const included = INCLUDE_FILES.includes(p) || INCLUDE_PREFIXES.some((pre) => p.startsWith(pre));
    if (!included || EXCLUDE.some((re) => re.test(p)) || !TEXT_EXT.test(p)) continue;
    const abs = path.join(repoRoot, p);
    if (!fs.existsSync(abs) || fs.statSync(abs).size > MAX_FILE_BYTES) continue;
    const content = redact(fs.readFileSync(abs, "utf8").replace(/\r\n/g, "\n"));
    files[p] = { kind: classify(p), lines: content.split("\n").length, content };
  }

  const api = buildApiIndex(files);
  const frontend = buildFrontendIndex(files);
  const models = await buildModelIndex(files);

  let commit = null;
  try { commit = execSync("git rev-parse --short HEAD", { cwd: repoRoot, encoding: "utf8" }).trim(); } catch {}

  const snapshot = {
    generatedAt: new Date().toISOString(),
    commit,
    uiPrimitives,
    api,
    frontend,
    models,
    files,
  };
  fs.writeFileSync(outFile, JSON.stringify(snapshot));
  const kb = Math.round(fs.statSync(outFile).size / 1024);
  console.log(
    `MCP snapshot written: ${Object.keys(files).length} files, ${api.routes.length} backend routes, ` +
    `${frontend.pages.length} pages, ${frontend.apiRoutes.length} Next.js API routes, ${models.length} models (${kb} KB) @ ${commit}`
  );
  await mongoose.disconnect().catch(() => {});
}

main().catch((e) => { console.error(e); process.exit(1); });
