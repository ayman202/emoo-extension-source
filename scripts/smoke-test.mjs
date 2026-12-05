/**
 * Smoke test for a BUILT extension: boots its background script in Node with a stubbed
 * WebExtension API and fails if it logs an error or never reports "extension loaded successfully".
 *
 * It catches build-time problems that typecheck and `vite build` cannot, e.g. a build-time
 * constant that was not replaced (the bundle then crashes at startup inside the browser).
 * It does NOT replace testing in a real browser.
 *
 * Usage:  node scripts/smoke-test.mjs <chrome|firefox>     (run `npm run build:<target>` first)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const SELF = fileURLToPath(import.meta.url);

// ---------------------------------------------------------------- child mode: boot the bundle
if (process.env.SMOKE_CHILD) {
    const mk = (p = "api", root = false) => new Proxy(root ? {} : function () {}, {
        get(_, k) {
            if (k === "then") return undefined;
            if (k === Symbol.toPrimitive) return () => p;
            if (k === "id") return "stub-extension-id";
            if (k === "getURL") return (x) => "moz-extension://stub/" + x;
            if (k === "getManifest") return () => ({ manifest_version: 2, version: "0.0.0" });
            if (k === "getUILanguage") return () => "en-US";
            if (k === "getMessage") return (m) => m;
            if (k === "get") return async () => ({});
            if (k === "addListener" || k === "removeListener" || k === "hasListener") return () => false;
            return mk(p + "." + String(k));
        },
        apply() { return Promise.resolve(mk(p + "()")); },
    });
    globalThis.chrome = mk("chrome", true);
    globalThis.browser = mk("browser", true);
    globalThis.window = globalThis;
    globalThis.self = globalThis;
    globalThis.document = mk("document");
    globalThis.location = new URL("moz-extension://stub/background.html");
    try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Firefox", language: "en-US" }, configurable: true }); } catch {}
    globalThis.addEventListener = () => {};
    globalThis.removeEventListener = () => {};
    globalThis.MutationObserver = class { observe() {} disconnect() {} };

    const errors = [];
    process.on("uncaughtException", (e) => errors.push(e));
    process.on("unhandledRejection", (e) => errors.push(e));
    const origLog = console.log;
    let loaded = false;
    console.error = (...a) => errors.push(a.map((x) => (x && x.message) || String(x)).join(" "));
    console.warn = () => {};
    console.log = (...a) => { if (String(a[0]).includes("extension loaded successfully")) loaded = true; };

    try { await import(pathToFileURL(process.env.SMOKE_ENTRY).href); } catch (e) { errors.push(e); }
    await new Promise((r) => setTimeout(r, 1500));

    console.log = origLog;
    const lines = errors.map((e) => String((e && e.message) || e).split("\n")[0]);
    console.log(JSON.stringify({ loaded, errors: lines }));
    process.exit(0);
}

// ---------------------------------------------------------------- parent mode
const target = process.argv[2];
if (!["chrome", "firefox"].includes(target)) {
    console.error("usage: node scripts/smoke-test.mjs <chrome|firefox>");
    process.exit(2);
}
const dist = path.resolve("dist", target);
if (!fs.existsSync(path.join(dist, "manifest.json"))) {
    console.error(`dist/${target} not found. Run: npm run build:${target}`);
    process.exit(2);
}
const manifest = JSON.parse(fs.readFileSync(path.join(dist, "manifest.json"), "utf8"));

/** Finds the first real script of the background page / service worker. */
function findEntry() {
    const bg = manifest.background ?? {};
    let file = bg.service_worker ?? bg.page ?? bg.scripts?.[0];
    if (!file) throw new Error("manifest has no background entry");
    for (let i = 0; i < 5; i++) {
        const text = fs.readFileSync(path.join(dist, file), "utf8");
        if (file.endsWith(".html")) {
            const m = text.match(/<script[^>]*\ssrc="([^"]+)"/);
            if (!m) throw new Error(`no <script src> in ${file}`);
            file = m[1].replace(/^\//, "");
        } else {
            const m = text.match(/^\s*import\s+["']([^"']+)["'];?\s*$/);
            if (!m) return file;                    // a real bundle, not a tiny loader
            file = m[1].replace(/^\//, "");
        }
    }
    return file;
}

const entry = findEntry();
const work = fs.mkdtempSync(path.join(os.tmpdir(), "emoo-smoke-"));
fs.cpSync(dist, path.join(work, "ext"), { recursive: true });
fs.writeFileSync(path.join(work, "ext", "package.json"), '{"type":"module"}');

const res = spawnSync(process.execPath, [SELF], {
    env: { ...process.env, SMOKE_CHILD: "1", SMOKE_ENTRY: path.join(work, "ext", entry) },
    encoding: "utf8",
    timeout: 30000,
});
fs.rmSync(work, { recursive: true, force: true });

let out;
try { out = JSON.parse(res.stdout.trim().split("\n").pop()); }
catch { console.error("smoke test could not run:\n" + (res.stdout || "") + (res.stderr || "")); process.exit(1); }

if (out.loaded && out.errors.length === 0) {
    console.log(`PASS [${target}] ${entry}: background started without errors`);
} else {
    console.error(`FAIL [${target}] ${entry}: loaded=${out.loaded}`);
    out.errors.slice(0, 5).forEach((m) => console.error("  - " + m.slice(0, 200)));
    process.exit(1);
}
