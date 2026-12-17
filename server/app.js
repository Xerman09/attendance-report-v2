// The attendance server. It replaces `vite preview` and its open /api pass-through:
//   - serves the built pages (dist/), which hold no data and no key;
//   - signs people in with their VOS email and password, checked by ERP_SERVER (POST /auth/login), and lets in
//     only those who may open the attendance menus in VOS (see access.js);
//   - keeps the Directus key to itself and passes on only the /api calls the user's level allows (see
//     allow-list.js), with its own key, never the browser's headers or cookies.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { accessLevel, isYes } from "./access.js";
import { checkApiRequest, checkWriteBody } from "./allow-list.js";
import { createSessionStore, parseCookies, sessionCookie, clearedCookie, COOKIE_NAME } from "./sessions.js";

const BODY_LIMIT = 64 * 1024;
const UPSTREAM_TIMEOUT_MS = 60_000;
const USER_LOOKUP_FIELDS = ["user_id", "user_email", "user_fname", "user_lname", "role", "isAdmin", "is_deleted", "isDeleted"];

const CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json", ".map": "application/json", ".svg": "image/svg+xml",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
    ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8",
};

const MESSAGES = {
    wrongPassword: "Wrong email or password.",
    noAccess: "Your VOS account does not have the attendance report or attendance approval menu. Ask your administrator for access.",
    passwordReset: "Please change your password in VOS first, then sign in here.",
    accountClosed: "This account cannot sign in.",
    accountLocked: "Too many failed sign-ins for this account. Please try again later.",
    tooManyTries: "Too many sign-in attempts. Please try again in a minute.",
    signInDown: "The sign-in service cannot be reached right now. Please try again shortly.",
    accessDown: "Your access could not be checked right now. Please try again shortly.",
    dataDown: "The attendance data cannot be reached right now. Please try again shortly.",
    signedOut: "Please sign in.",
    otherSite: "This request did not come from the attendance app.",
};

class UpstreamError extends Error {}
class BodyError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

/** Sends a JSON answer. */
function sendJson(res, status, payload, headers = {}) {
    const body = payload === undefined ? "" : JSON.stringify(payload);
    res.writeHead(status, { ...(body ? { "Content-Type": "application/json; charset=utf-8" } : {}), ...headers });
    res.end(body);
}

/** Reads a request body up to the limit; too large = 413, after reading what was sent (so the browser gets the answer). */
function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let tooLarge = false;
        req.on("data", (chunk) => {
            size += chunk.length;
            if (size > BODY_LIMIT) {
                tooLarge = true;
                if (size > 16 * BODY_LIMIT) req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => (tooLarge ? reject(new BodyError(413, "The request is too large.")) : resolve(Buffer.concat(chunks).toString("utf8"))));
        req.on("error", reject);
    });
}

/** Reads a JSON request body; anything but a JSON content type or valid JSON = 400. */
async function readJson(req) {
    const type = String(req.headers["content-type"] ?? "").toLowerCase();
    const text = await readBody(req);
    if (!type.startsWith("application/json")) throw new BodyError(400, "Send JSON (Content-Type: application/json).");
    try {
        return JSON.parse(text);
    } catch {
        throw new BodyError(400, "The request body is not valid JSON.");
    }
}

/** "host:port" in lower case, without the default ports, so "x" and "x:443" compare equal. */
function normalizeHost(value) {
    return String(value ?? "").trim().toLowerCase().replace(/:(80|443)$/, "");
}

/** The host name of a Host header, without the port (IPv6 addresses keep their brackets). */
function hostName(value) {
    const host = String(value ?? "").trim().toLowerCase();
    if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
    return host.split(":")[0];
}

/** Decodes the middle part of a token (no signature check: the token came straight from ERP_SERVER, not from a browser). */
function tokenPayload(token) {
    const part = String(token ?? "").split(".")[1];
    if (!part) return null;
    try {
        return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    } catch {
        return null;
    }
}

/** Creates the attendance server (not yet listening). deps.now = clock, replaceable in tests. */
export function createServer(config, deps = {}) {
    const now = deps.now ?? Date.now;
    const sessions = createSessionStore({ hours: config.sessionHours, now });
    const failedSignIns = new Map(); // client address -> times of recent wrong passwords
    const distDir = path.resolve(config.distDir);

    // ---- calls to Directus and ERP_SERVER

    function directus(pathAndQuery, init = {}) {
        return fetch(config.directusUrl + pathAndQuery, {
            ...init,
            headers: { Authorization: `Bearer ${config.directusToken}`, ...(init.headers ?? {}) },
            redirect: "manual",
            signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
    }

    /** Looks up who the user is and their level now: { user, level }. Throws UpstreamError if Directus fails. */
    async function lookUpAccess(userId, sections) {
        const userQuery = new URLSearchParams({ fields: USER_LOOKUP_FIELDS.join(",") });
        const menuQuery = new URLSearchParams({ "filter[user_id][_eq]": String(userId), fields: "module_id.base_path", limit: "-1" });
        let userRes;
        let menuRes;
        try {
            [userRes, menuRes] = await Promise.all([
                directus(`/items/user/${userId}?${userQuery}`),
                directus(`/items/user_access_modules?${menuQuery}`),
            ]);
        } catch (err) {
            throw new UpstreamError(`Directus not reachable: ${err.message}`);
        }
        if (userRes.status !== 200 || menuRes.status !== 200) {
            throw new UpstreamError(`Directus answered ${userRes.status} / ${menuRes.status} to the access lookup`);
        }
        const row = (await userRes.json())?.data ?? {};
        const menuRows = (await menuRes.json())?.data ?? [];
        const level = accessLevel({
            role: row.role,
            isAdmin: row.isAdmin,
            isDeleted: isYes(row.is_deleted) || isYes(row.isDeleted),
            sections,
            menuPaths: menuRows.map((m) => m?.module_id?.base_path).filter(Boolean),
        });
        const user = { user_id: row.user_id, user_email: row.user_email, user_fname: row.user_fname, user_lname: row.user_lname };
        return { user, level };
    }

    // ---- request checks

    function sameSite(req) {
        const origin = req.headers.origin;
        if (!origin) return true;
        let originHost;
        try {
            originHost = new URL(origin).host;
        } catch {
            return false;
        }
        const forwarded = config.trustProxy ? String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim() : "";
        return normalizeHost(originHost) === normalizeHost(forwarded || req.headers.host);
    }

    function clientAddress(req) {
        if (config.trustProxy) {
            const parts = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
            if (parts.length > 0) return parts.at(-1); // the address the proxy itself saw
        }
        return req.socket.remoteAddress ?? "unknown";
    }

    function recentFailures(address) {
        const windowStart = now() - config.signInLimit.windowSeconds * 1000;
        for (const [key, times] of failedSignIns) {
            const kept = times.filter((t) => t > windowStart);
            if (kept.length === 0) failedSignIns.delete(key);
            else failedSignIns.set(key, kept);
        }
        return failedSignIns.get(address)?.length ?? 0;
    }

    function noteFailure(address) {
        failedSignIns.set(address, [...(failedSignIns.get(address) ?? []), now()]);
    }

    /** The current session (re-checked against VOS after the re-check time), or null. */
    async function currentSession(req) {
        const id = parseCookies(req.headers.cookie)[COOKIE_NAME];
        const session = sessions.get(id);
        if (!session) return null;
        if (now() - session.checkedAt > config.recheckMinutes * 60_000) {
            const { user, level } = await lookUpAccess(session.userId, session.sections);
            if (!level) {
                sessions.remove(id);
                return null;
            }
            sessions.update(id, { user, level, checkedAt: now() });
        }
        return { id, ...sessions.get(id) };
    }

    // ---- /auth

    async function signIn(req, res) {
        if (req.method !== "POST") return sendJson(res, 405, { message: "Use POST." }, { Allow: "POST" });
        if (!sameSite(req)) return sendJson(res, 403, { message: MESSAGES.otherSite });
        const address = clientAddress(req);
        const body = await readJson(req);
        const email = typeof body?.email === "string" ? body.email.trim() : "";
        const password = typeof body?.password === "string" ? body.password : "";
        if (!email || !password) return sendJson(res, 400, { message: "Enter your email and password." });
        if (recentFailures(address) >= config.signInLimit.max) return sendJson(res, 429, { message: MESSAGES.tooManyTries });

        let erp;
        try {
            erp = await fetch(`${config.erpServerUrl}/auth/login`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, hashPassword: password }),
                redirect: "manual",
                signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
            });
        } catch (err) {
            console.error(`[sign-in] ERP_SERVER not reachable: ${err.message}`);
            return sendJson(res, 502, { message: MESSAGES.signInDown });
        }
        const erpBody = await erp.json().catch(() => null);

        if (erp.status === 401) {
            noteFailure(address);
            console.log(`[sign-in] ${email}: wrong email or password`);
            return sendJson(res, 401, { message: MESSAGES.wrongPassword });
        }
        if (erp.status === 403) {
            const reset = erpBody?.token === "PASSWORD_RESET_REQUIRED";
            console.log(`[sign-in] ${email}: refused by ERP_SERVER (${reset ? "password reset required" : "account closed"})`);
            return sendJson(res, 403, { message: reset ? MESSAGES.passwordReset : MESSAGES.accountClosed });
        }
        if (erp.status === 429) {
            console.log(`[sign-in] ${email}: account locked by ERP_SERVER`);
            return sendJson(res, 429, { message: MESSAGES.accountLocked });
        }
        const payload = erp.status === 200 ? tokenPayload(erpBody?.token) : null;
        const userId = /^[0-9]+$/.test(String(payload?.sub ?? "")) ? Number(payload.sub) : null;
        if (userId === null) {
            console.error(`[sign-in] ERP_SERVER answered ${erp.status} without a usable sign-in`);
            return sendJson(res, 502, { message: MESSAGES.signInDown });
        }

        const sections = Array.isArray(payload.subsystems) ? payload.subsystems.map(String) : [];
        let access;
        try {
            access = await lookUpAccess(userId, sections);
        } catch (err) {
            console.error(`[sign-in] ${email}: ${err.message}`);
            return sendJson(res, 502, { message: MESSAGES.accessDown });
        }
        if (!access.level) {
            console.log(`[sign-in] ${email}: no attendance menu`);
            return sendJson(res, 403, { message: MESSAGES.noAccess });
        }

        const id = sessions.create({ userId, sections, user: access.user, level: access.level, checkedAt: now() });
        console.log(`[sign-in] ${email}: signed in, level ${access.level}`);
        return sendJson(res, 200, { user: access.user, level: access.level }, {
            "Set-Cookie": sessionCookie(id, { secure: config.cookieSecure, maxAgeSeconds: config.sessionHours * 3600 }),
        });
    }

    async function showSession(req, res) {
        if (req.method !== "GET") return sendJson(res, 405, { message: "Use GET." }, { Allow: "GET" });
        const session = await currentSession(req);
        if (!session) return sendJson(res, 401, { message: MESSAGES.signedOut });
        return sendJson(res, 200, { user: session.user, level: session.level });
    }

    function signOut(req, res) {
        if (req.method !== "POST") return sendJson(res, 405, { message: "Use POST." }, { Allow: "POST" });
        if (!sameSite(req)) return sendJson(res, 403, { message: MESSAGES.otherSite });
        sessions.remove(parseCookies(req.headers.cookie)[COOKIE_NAME]);
        res.writeHead(204, { "Set-Cookie": clearedCookie({ secure: config.cookieSecure }) });
        res.end();
    }

    // ---- /api

    async function api(req, res, rawPath, rawQuery) {
        const writing = req.method !== "GET" && req.method !== "HEAD";
        if (writing && !sameSite(req)) return sendJson(res, 403, { message: MESSAGES.otherSite });
        const session = await currentSession(req);
        if (!session) return sendJson(res, 401, { message: MESSAGES.signedOut });

        const verdict = checkApiRequest({ method: req.method, rawPath, rawQuery, level: session.level });
        if (!verdict.ok) return sendJson(res, verdict.status, { message: verdict.message });

        let body;
        if (verdict.kind === "write") {
            const checked = checkWriteBody(verdict.table, await readJson(req), session.userId);
            if (!checked.ok) return sendJson(res, checked.status, { message: checked.message });
            body = JSON.stringify(checked.body);
        }

        let upstream;
        try {
            upstream = await directus(verdict.directusPath + (verdict.directusQuery ? `?${verdict.directusQuery}` : ""), {
                method: req.method,
                ...(body !== undefined ? { body, headers: { "Content-Type": "application/json" } } : {}),
            });
        } catch (err) {
            console.error(`[api] Directus not reachable: ${err.message}`);
            return sendJson(res, 502, { message: MESSAGES.dataDown });
        }
        if (upstream.status === 401) {
            console.error("[api] Directus refused the server's key");
            return sendJson(res, 502, { message: MESSAGES.dataDown });
        }
        const bytes = Buffer.from(await upstream.arrayBuffer());
        const type = upstream.headers.get("content-type");
        res.writeHead(upstream.status, { ...(type ? { "Content-Type": type } : {}), "Content-Length": bytes.length });
        res.end(bytes);
    }

    // ---- pages

    function sendFile(req, res, file, cacheControl) {
        const type = CONTENT_TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
        fs.stat(file, (err, stat) => {
            if (err || !stat.isFile()) return sendJson(res, 404, { message: "Not found." });
            res.writeHead(200, { "Content-Type": type, "Content-Length": stat.size, "Cache-Control": cacheControl });
            if (req.method === "HEAD") return res.end();
            fs.createReadStream(file).pipe(res);
        });
    }

    function page(req, res, rawPath) {
        if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { message: "Not allowed." }, { Allow: "GET, HEAD" });
        const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
        const asset = rawPath.match(/^\/assets\/([^/]+)$/);
        if (rawPath.startsWith("/assets/")) {
            if (!asset || !SAFE_NAME.test(asset[1]) || asset[1].includes("..")) return sendJson(res, 404, { message: "Not found." });
            return sendFile(req, res, path.join(distDir, "assets", asset[1]), "public, max-age=31536000, immutable");
        }
        const lastSegment = rawPath.split("/").at(-1);
        if (lastSegment.includes(".") || rawPath.includes("%")) {
            // looks like a file: only plain names at the top of the site folder (never hidden files)
            const name = rawPath.slice(1);
            if (!SAFE_NAME.test(name) || name.includes("..") || name === "index.html") return sendJson(res, 404, { message: "Not found." });
            return sendFile(req, res, path.join(distDir, name), "no-cache");
        }
        // a screen address: the same page for all of them; the page's router shows the screen
        const index = path.join(distDir, "index.html");
        if (!fs.existsSync(index)) return sendJson(res, 500, { message: "The app is not built yet (npm run build)." });
        return sendFile(req, res, index, "no-cache");
    }

    // ---- the server

    async function handle(req, res) {
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("X-Frame-Options", "DENY");
        res.setHeader("Referrer-Policy", "no-referrer");

        if (config.allowedHosts.length > 0) {
            const allowed = config.allowedHosts.map((h) => h.toLowerCase());
            if (!allowed.includes(hostName(req.headers.host))) return sendJson(res, 403, { message: "Unknown host name." });
        }

        const url = String(req.url ?? "");
        if (!url.startsWith("/")) return sendJson(res, 400, { message: "Bad address." });
        const q = url.indexOf("?");
        const rawPath = q === -1 ? url : url.slice(0, q);
        const rawQuery = q === -1 ? "" : url.slice(q + 1);

        if (rawPath === "/api" || rawPath.startsWith("/api/") || rawPath === "/auth" || rawPath.startsWith("/auth/")) {
            res.setHeader("Cache-Control", "no-store");
            if (rawPath === "/auth/login") return await signIn(req, res);
            if (rawPath === "/auth/session") return await showSession(req, res);
            if (rawPath === "/auth/logout") return signOut(req, res);
            if (rawPath.startsWith("/auth")) return sendJson(res, 404, { message: "Not found." });
            return await api(req, res, rawPath, rawQuery);
        }
        return page(req, res, rawPath);
    }

    return http.createServer((req, res) => {
        handle(req, res).catch((err) => {
            if (err instanceof BodyError) return sendJson(res, err.status, { message: err.message });
            if (err instanceof UpstreamError) {
                console.error(`[api] ${err.message}`);
                return sendJson(res, 502, { message: MESSAGES.accessDown });
            }
            console.error("[server] unexpected error:", err);
            if (!res.headersSent) sendJson(res, 500, { message: "Server error." });
            else res.end();
        });
    });
}
