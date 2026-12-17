// Fake ERP_SERVER and fake Directus for the server tests: small real HTTP servers on free local ports
// that answer like the real ones for the calls the attendance server makes, and record every request
// so a test can check what was sent (path, query, headers, body).
import http from "node:http";

/** Reads a request body as text. */
function readBody(req) {
    return new Promise((resolve) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
}

/** Starts an HTTP server on a free port; resolves to { server, url }. */
function listen(handler) {
    return new Promise((resolve) => {
        const server = http.createServer(handler);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            resolve({ server, url: `http://127.0.0.1:${port}` });
        });
    });
}

const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");

/** A token shaped like ERP_SERVER's: header.payload.signature, payload with sub (user id) and subsystems. */
export function makeToken(userId, sections) {
    return `${b64url({ alg: "HS256" })}.${b64url({ sub: String(userId), subsystems: sections })}.fake-signature`;
}

/**
 * Fake ERP_SERVER: POST /auth/login with { email, hashPassword }.
 * accounts: { [email]: { password, userId, sections, status?, body? } }; status forces that answer (403, 429, 500).
 */
export async function startFakeErp(accounts) {
    const calls = [];
    const { server, url } = await listen(async (req, res) => {
        const text = await readBody(req);
        let body = null;
        try { body = JSON.parse(text); } catch { body = null; }
        calls.push({ method: req.method, path: req.url, body });
        if (req.method !== "POST" || req.url !== "/auth/login") {
            res.writeHead(404).end();
            return;
        }
        const account = body && accounts[body.email];
        if (account?.status) {
            res.writeHead(account.status, { "Content-Type": "application/json" });
            res.end(account.body ? JSON.stringify(account.body) : "");
            return;
        }
        if (!account || account.password !== body.hashPassword) {
            res.writeHead(401).end(); // ERP_SERVER answers a wrong password with an empty 401
            return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ token: makeToken(account.userId, account.sections), rememberMeExpiration: null }));
    });
    return { url, calls, close: () => new Promise((r) => server.close(r)) };
}

/**
 * Fake Directus. Requires "Authorization: Bearer <key>" on every call (else 401, like Directus with a wrong key).
 * state.users: { [id]: row of `user` }; state.menus: { [userId]: ["/hrm/..."] } (user_access_modules);
 * state.tables: { [table]: rows } for /items/<table>; state.forbidden: tables that answer 403.
 */
export async function startFakeDirectus(key, state) {
    const calls = [];
    const { server, url } = await listen(async (req, res) => {
        const text = await readBody(req);
        const parsed = new URL(req.url, "http://fake");
        calls.push({
            method: req.method,
            path: parsed.pathname,
            query: parsed.searchParams,
            rawUrl: req.url,
            authorization: req.headers.authorization ?? null,
            cookie: req.headers.cookie ?? null,
            body: text ? JSON.parse(text) : null,
        });
        const send = (status, payload) => {
            res.writeHead(status, { "Content-Type": "application/json" });
            res.end(JSON.stringify(payload));
        };
        if (req.headers.authorization !== `Bearer ${key}`) return send(401, { errors: [{ message: "Invalid token" }] });

        const asset = parsed.pathname.match(/^\/assets\/([0-9a-f-]{36})$/);
        if (asset && req.method === "GET") {
            res.writeHead(200, { "Content-Type": "image/png", "Set-Cookie": "directus_session=should-not-pass" });
            res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47])); // the first bytes of a PNG
            return;
        }

        const single = parsed.pathname.match(/^\/items\/([A-Za-z_]+)\/([^/]+)$/);
        const many = parsed.pathname.match(/^\/items\/([A-Za-z_]+)$/);
        const table = (single ?? many)?.[1];
        if (!table) return send(404, { errors: [{ message: "Route doesn't exist" }] });
        if (state.forbidden?.includes(table)) return send(403, { errors: [{ message: "You don't have permission" }] });

        if (table === "user" && single && req.method === "GET") {
            const row = state.users[single[2]];
            return row ? send(200, { data: row }) : send(403, { errors: [{ message: "Forbidden" }] });
        }
        if (table === "user_access_modules" && many && req.method === "GET") {
            const userId = parsed.searchParams.get("filter[user_id][_eq]");
            const paths = state.menus[userId] ?? [];
            return send(200, { data: paths.map((p) => ({ module_id: { base_path: p } })) });
        }
        if (req.method === "GET" && many) return send(200, { data: state.tables?.[table] ?? [] });
        if (req.method === "POST" && many) return send(200, { data: { id: 101, ...JSON.parse(text) } });
        if (req.method === "PATCH" && single) return send(200, { data: { id: Number(single[2]), ...JSON.parse(text) } });
        return send(405, { errors: [{ message: "Method not allowed" }] });
    });
    return { url, calls, state, close: () => new Promise((r) => server.close(r)) };
}
