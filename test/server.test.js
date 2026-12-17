// The attendance server end to end, over real HTTP: it serves the pages, signs people in with their VOS email and
// password (checked by ERP_SERVER), keeps the Directus key to itself, and passes on only the /api calls the
// user's level allows. Directus and ERP_SERVER are local fakes that record what they were sent.
import { describe, test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "../server/app.js";
import { startFakeErp, startFakeDirectus } from "./helpers/fakes.js";

const KEY = "server-side-directus-key";
const UUID = "3f2b8c1e-9a4d-4c2b-8e1f-0a1b2c3d4e5f";
const VIEW_MENU = "/hrm/workforce/attendance-report/todays-report";
const EDIT_MENU = "/hrm/employee-admin/approval/attendance-approval";

// ---- the people
const accounts = {
    "admin@test": { password: "pw", userId: 1, sections: [] },
    "viewer@test": { password: "pw", userId: 2, sections: ["hrm"] },
    "approver@test": { password: "pw", userId: 3, sections: ["hrm"] },
    "nomenu@test": { password: "pw", userId: 4, sections: ["hrm"] },
    "nosection@test": { password: "pw", userId: 5, sections: ["fm"] },
    "deleted@test": { password: "pw", userId: 6, sections: ["hrm"] },
    "locked@test": { status: 429 },
    "reset@test": { status: 403, body: { token: "PASSWORD_RESET_REQUIRED", rememberMeExpiration: null } },
    "gone@test": { status: 403, body: { message: "Account no longer exists" } },
};
const userRow = (id, email, over = {}) => ({
    user_id: id, user_email: email, user_fname: `F${id}`, user_lname: `L${id}`, role: "USER", isAdmin: 0,
    is_deleted: false, isDeleted: false, ...over,
});
const freshState = () => ({
    users: {
        1: userRow(1, "admin@test", { role: "ADMIN", isAdmin: 1 }),
        2: userRow(2, "viewer@test"),
        3: userRow(3, "approver@test"),
        4: userRow(4, "nomenu@test"),
        5: userRow(5, "nosection@test"),
        6: userRow(6, "deleted@test", { is_deleted: true }),
    },
    menus: { 2: [VIEW_MENU], 3: [EDIT_MENU], 4: ["/hrm/clearance/hub"], 5: [VIEW_MENU], 6: [EDIT_MENU] },
    tables: { attendance_log: [{ log_id: 1, user_id: 2, log_date: "2026-12-01" }], department: [{ department_id: 14 }] },
    forbidden: ["oncall_list"],
});

// ---- a built page to serve
function makeDist() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ar-site-"));
    const dist = path.join(root, "dist");
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Attendance Report</title><div id=app></div>");
    fs.writeFileSync(path.join(dist, "assets", "index-abc123.js"), "console.log('app');");
    fs.writeFileSync(path.join(dist, "assets", "index-abc123.css"), "body{}");
    fs.writeFileSync(path.join(dist, ".env"), "DIRECTUS_TOKEN=must-not-be-served");
    fs.writeFileSync(path.join(root, "secret.txt"), "outside the site folder");
    return { root, dist };
}

// ---- raw HTTP (fetch would tidy up "../" and set its own Host, which the tests need to control)
function request(base, method, rawPath, { headers = {}, body } = {}) {
    const url = new URL(base);
    const payload = body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body));
    return new Promise((resolve, reject) => {
        const req = http.request({
            host: url.hostname, port: url.port, method, path: rawPath,
            headers: { ...(payload !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
        }, (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
                const raw = Buffer.concat(chunks);
                const text = raw.toString("utf8");
                let json = null;
                try { json = JSON.parse(text); } catch { json = null; }
                resolve({ status: res.statusCode, headers: res.headers, raw, text, json });
            });
        });
        req.on("error", reject);
        if (payload !== undefined) req.write(payload);
        req.end();
    });
}

/** Starts fakes + the attendance server; returns helpers. */
async function startAll(overrides = {}) {
    const erp = await startFakeErp(accounts);
    const directus = await startFakeDirectus(KEY, freshState());
    const { root, dist } = makeDist();
    let clock = Date.parse("2026-12-16T08:00:00+08:00");
    const config = {
        directusUrl: directus.url, directusToken: KEY, erpServerUrl: erp.url, port: 0, host: "127.0.0.1",
        cookieSecure: false, sessionHours: 10, recheckMinutes: 5, trustProxy: false, allowedHosts: [],
        signInLimit: { max: 5, windowSeconds: 60 }, distDir: dist, ...overrides,
    };
    const server = createServer(config, { now: () => clock });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = (method, rawPath, opts) => request(base, method, rawPath, opts);
    async function signIn(email, password = "pw", headers = {}) {
        const res = await call("POST", "/auth/login", { body: { email, password }, headers });
        const setCookie = res.headers["set-cookie"]?.[0] ?? null;
        const cookie = setCookie ? setCookie.split(";")[0] : null;
        return { ...res, setCookie, cookie };
    }
    return {
        erp, directus, base, call, signIn, root,
        advance: (ms) => { clock += ms; },
        close: async () => {
            await new Promise((r) => server.close(r));
            await erp.close();
            await directus.close();
            fs.rmSync(root, { recursive: true, force: true });
        },
    };
}

describe("sign-in", () => {
    let app;
    before(async () => { app = await startAll(); });
    after(async () => { await app.close(); });
    beforeEach(() => { app.erp.calls.length = 0; app.directus.calls.length = 0; });

    test("a report-menu holder signs in with the VOS email and password and gets the view level", async () => {
        const res = await app.signIn("viewer@test");
        assert.equal(res.status, 200);
        assert.deepEqual(res.json, {
            user: { user_id: 2, user_email: "viewer@test", user_fname: "F2", user_lname: "L2" }, level: "view",
        });
        assert.deepEqual(app.erp.calls[0].body, { email: "viewer@test", hashPassword: "pw" }, "ERP_SERVER checks the password");
        assert.match(res.setCookie, /^ar_session=[A-Za-z0-9_-]{43}; /);
        assert.match(res.setCookie, /HttpOnly/);
        assert.match(res.setCookie, /SameSite=Strict/);
        assert.doesNotMatch(res.text, /fake-signature|token/i, "the ERP_SERVER token never reaches the browser");
    });

    test("the server never asks Directus for a password field and always uses its own key", async () => {
        await app.signIn("viewer@test");
        assert.ok(app.directus.calls.length > 0);
        for (const c of app.directus.calls) {
            assert.doesNotMatch(c.rawUrl, /password|hash_|otp|reset_token/i);
            assert.equal(c.authorization, `Bearer ${KEY}`);
        }
    });

    test("an admin and an approval-menu holder get the edit level", async () => {
        assert.equal((await app.signIn("admin@test")).json.level, "edit");
        assert.equal((await app.signIn("approver@test")).json.level, "edit");
    });

    test("a wrong password: 401, no session", async () => {
        const res = await app.signIn("viewer@test", "wrong");
        assert.equal(res.status, 401);
        assert.equal(res.setCookie, null);
        assert.match(res.json.message, /email or password/i);
    });

    test("right password but no attendance menu, menu without the HRM section, or a deleted account: 403, no session", async () => {
        for (const email of ["nomenu@test", "nosection@test", "deleted@test"]) {
            const res = await app.signIn(email);
            assert.equal(res.status, 403, email);
            assert.equal(res.setCookie, null, email);
            assert.ok(res.json.message, email);
        }
    });

    test("ERP_SERVER's own refusals come through as plain messages", async () => {
        const locked = await app.signIn("locked@test");
        assert.equal(locked.status, 429);
        assert.match(locked.json.message, /try again/i);
        const reset = await app.signIn("reset@test");
        assert.equal(reset.status, 403);
        assert.match(reset.json.message, /change your password in VOS/i);
        const gone = await app.signIn("gone@test");
        assert.equal(gone.status, 403);
        for (const r of [locked, reset, gone]) assert.equal(r.setCookie, null);
    });

    test("missing email or password: 400 without asking ERP_SERVER", async () => {
        for (const body of [{}, { email: "viewer@test" }, { password: "pw" }, { email: "", password: "" }, { email: 5, password: [] }]) {
            const res = await app.call("POST", "/auth/login", { body });
            assert.equal(res.status, 400, JSON.stringify(body));
        }
        const notJson = await app.call("POST", "/auth/login", { body: "email=a&password=b", headers: { "Content-Type": "text/plain" } });
        assert.equal(notJson.status, 400);
        assert.equal(app.erp.calls.length, 0);
    });

    test("sign-in only by POST", async () => {
        assert.equal((await app.call("GET", "/auth/login")).status, 405);
    });

    test("a sign-in from another site is refused (Origin check)", async () => {
        const res = await app.signIn("viewer@test", "pw", { Origin: "http://evil.example" });
        assert.equal(res.status, 403);
        assert.equal(app.erp.calls.length, 0);
        const same = await app.signIn("viewer@test", "pw", { Origin: app.base });
        assert.equal(same.status, 200);
    });
});

describe("sign-in limit per browser", () => {
    test("after the set number of wrong passwords from one address, further tries wait, without asking ERP_SERVER", async () => {
        const app = await startAll({ signInLimit: { max: 2, windowSeconds: 60 } });
        try {
            assert.equal((await app.signIn("viewer@test", "x")).status, 401);
            assert.equal((await app.signIn("viewer@test", "y")).status, 401);
            const before = app.erp.calls.length;
            const blocked = await app.signIn("viewer@test", "pw");
            assert.equal(blocked.status, 429);
            assert.match(blocked.json.message, /try again/i);
            assert.equal(app.erp.calls.length, before, "ERP_SERVER not asked while waiting");
            app.advance(61_000);
            assert.equal((await app.signIn("viewer@test", "pw")).status, 200, "allowed again after the window");
        } finally { await app.close(); }
    });

    test("successful sign-ins do not count towards the limit", async () => {
        const app = await startAll({ signInLimit: { max: 2, windowSeconds: 60 } });
        try {
            for (let i = 0; i < 4; i++) assert.equal((await app.signIn("viewer@test")).status, 200);
        } finally { await app.close(); }
    });

    test("X-Forwarded-For is ignored unless TRUST_PROXY is on (else anyone could pick a new address per try)", async () => {
        const app = await startAll({ signInLimit: { max: 1, windowSeconds: 60 } });
        try {
            await app.signIn("viewer@test", "x", { "X-Forwarded-For": "10.0.0.1" });
            assert.equal((await app.signIn("viewer@test", "x", { "X-Forwarded-For": "10.0.0.2" })).status, 429);
        } finally { await app.close(); }
        const proxied = await startAll({ signInLimit: { max: 1, windowSeconds: 60 }, trustProxy: true });
        try {
            await proxied.signIn("viewer@test", "x", { "X-Forwarded-For": "10.0.0.1" });
            assert.equal((await proxied.signIn("viewer@test", "x", { "X-Forwarded-For": "10.0.0.2" })).status, 401);
            // the proxy adds the address it saw at the END; earlier entries can be made up by the browser
            assert.equal((await proxied.signIn("viewer@test", "x", { "X-Forwarded-For": "10.0.0.9, 10.0.0.1" })).status, 429);
        } finally { await proxied.close(); }
    });
});

describe("session", () => {
    let app;
    before(async () => { app = await startAll(); });
    after(async () => { await app.close(); });

    test("GET /auth/session: 401 without a session, the user and level with one", async () => {
        assert.equal((await app.call("GET", "/auth/session")).status, 401);
        const { cookie } = await app.signIn("approver@test");
        const res = await app.call("GET", "/auth/session", { headers: { Cookie: cookie } });
        assert.equal(res.status, 200);
        assert.deepEqual(res.json, { user: { user_id: 3, user_email: "approver@test", user_fname: "F3", user_lname: "L3" }, level: "edit" });
    });

    test("a made-up session id gets nothing", async () => {
        const res = await app.call("GET", "/auth/session", { headers: { Cookie: "ar_session=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" } });
        assert.equal(res.status, 401);
    });

    test("sign-out ends the session on the server and clears the cookie", async () => {
        const { cookie } = await app.signIn("viewer@test");
        const out = await app.call("POST", "/auth/logout", { headers: { Cookie: cookie } });
        assert.equal(out.status, 204);
        assert.match(out.headers["set-cookie"][0], /^ar_session=; .*Max-Age=0/);
        assert.equal((await app.call("GET", "/auth/session", { headers: { Cookie: cookie } })).status, 401);
        assert.equal((await app.call("GET", "/api/items/department", { headers: { Cookie: cookie } })).status, 401);
    });
});

describe("session time limits and re-checks", () => {
    test("a session ends after the set hours", async () => {
        const app = await startAll();
        try {
            const { cookie } = await app.signIn("viewer@test");
            app.advance(10 * 3600_000 + 1);
            assert.equal((await app.call("GET", "/api/items/department", { headers: { Cookie: cookie } })).status, 401);
        } finally { await app.close(); }
    });

    test("access is looked up again after the re-check time: a removed menu ends the session", async () => {
        const app = await startAll();
        try {
            const { cookie } = await app.signIn("viewer@test");
            app.directus.state.menus[2] = [];
            assert.equal((await app.call("GET", "/api/items/department", { headers: { Cookie: cookie } })).status, 200,
                "still allowed within the re-check time");
            app.advance(5 * 60_000 + 1);
            assert.equal((await app.call("GET", "/api/items/department", { headers: { Cookie: cookie } })).status, 401);
            assert.equal((await app.call("GET", "/auth/session", { headers: { Cookie: cookie } })).status, 401);
        } finally { await app.close(); }
    });

    test("a lowered level takes effect at the re-check: approver moved to a report menu can read but no longer write", async () => {
        const app = await startAll();
        try {
            const { cookie } = await app.signIn("approver@test");
            app.directus.state.menus[3] = [VIEW_MENU];
            app.advance(5 * 60_000 + 1);
            assert.equal((await app.call("GET", "/api/items/department", { headers: { Cookie: cookie } })).status, 200);
            const write = await app.call("POST", "/api/items/attendance_log", { headers: { Cookie: cookie }, body: { user_id: 2 } });
            assert.equal(write.status, 403);
            assert.equal((await app.call("GET", "/auth/session", { headers: { Cookie: cookie } })).json.level, "view");
        } finally { await app.close(); }
    });

    test("within the re-check time no extra lookups are made", async () => {
        const app = await startAll();
        try {
            const { cookie } = await app.signIn("viewer@test");
            const lookups = () => app.directus.calls.filter((c) => c.path === "/items/user/2").length;
            const after = lookups();
            await app.call("GET", "/api/items/department", { headers: { Cookie: cookie } });
            await app.call("GET", "/api/items/attendance_log", { headers: { Cookie: cookie } });
            assert.equal(lookups(), after);
        } finally { await app.close(); }
    });
});

describe("/api: reads", () => {
    let app; let viewer;
    before(async () => { app = await startAll(); viewer = (await app.signIn("viewer@test")).cookie; });
    after(async () => { await app.close(); });
    beforeEach(() => { app.directus.calls.length = 0; });

    test("no session: 401, Directus is not asked", async () => {
        const res = await app.call("GET", "/api/items/attendance_log?limit=-1");
        assert.equal(res.status, 401);
        assert.equal(app.directus.calls.length, 0);
    });

    test("an allowed read goes to Directus with the server's key only, and the answer comes back", async () => {
        const res = await app.call("GET", "/api/items/attendance_log?limit=-1&filter%5Blog_date%5D%5B_eq%5D=2026-12-01", {
            headers: { Cookie: viewer, Authorization: "Bearer key-from-the-browser" },
        });
        assert.equal(res.status, 200);
        assert.deepEqual(res.json, { data: [{ log_id: 1, user_id: 2, log_date: "2026-12-01" }] });
        const sent = app.directus.calls.at(-1);
        assert.equal(sent.path, "/items/attendance_log");
        assert.equal(sent.query.get("limit"), "-1");
        assert.equal(sent.query.get("filter[log_date][_eq]"), "2026-12-01");
        assert.equal(sent.authorization, `Bearer ${KEY}`, "the browser's Authorization header is not passed on");
        assert.equal(sent.cookie, null, "the browser's cookies are not passed on");
    });

    test("`user` is read with the 12 allowed fields only", async () => {
        const res = await app.call("GET", "/api/items/user?limit=-1", { headers: { Cookie: viewer } });
        assert.equal(res.status, 200);
        const fields = app.directus.calls.at(-1).query.get("fields").split(",");
        assert.equal(fields.length, 12);
        assert.ok(!fields.includes("user_password"));
    });

    test("refused reads never reach Directus", async () => {
        for (const p of [
            "/api/items/user?fields=user_id,user_password", "/api/items/user?filter%5Buser_password%5D%5B_eq%5D=x",
            "/api/items/attendance_log?fields=user_id.user_password", "/api/items/payroll_run", "/api/users",
            "/api/items/attendance_log/../user", "/api/items/%2e%2e/users", "/api//items/user", "/api/server/info",
        ]) {
            const res = await app.call("GET", p, { headers: { Cookie: viewer } });
            assert.ok([400, 403, 404].includes(res.status), `${p} -> ${res.status}`);
        }
        assert.equal(app.directus.calls.length, 0);
    });

    test("Directus's own refusal comes back as it is", async () => {
        const res = await app.call("GET", "/api/items/oncall_list?limit=-1", { headers: { Cookie: viewer } });
        assert.equal(res.status, 403);
    });

    test("photos: one file by id, with the server's key; no access_token passed on; Directus cookies not passed back", async () => {
        const res = await app.call("GET", `/api/assets/${UUID}?access_token=old-key`, { headers: { Cookie: viewer } });
        assert.equal(res.status, 200);
        assert.equal(res.headers["content-type"], "image/png");
        assert.deepEqual([...res.raw], [0x89, 0x50, 0x4e, 0x47]);
        assert.equal(res.headers["set-cookie"], undefined);
        const sent = app.directus.calls.at(-1);
        assert.equal(sent.path, `/assets/${UUID}`);
        assert.equal(sent.query.has("access_token"), false);
        assert.equal(sent.authorization, `Bearer ${KEY}`);
    });

    test("photos need a session too", async () => {
        assert.equal((await app.call("GET", `/api/assets/${UUID}`)).status, 401);
    });
});

describe("/api: writes", () => {
    let app; let viewer; let approver;
    before(async () => {
        app = await startAll();
        viewer = (await app.signIn("viewer@test")).cookie;
        approver = (await app.signIn("approver@test")).cookie;
    });
    after(async () => { await app.close(); });
    beforeEach(() => { app.directus.calls.length = 0; });

    const log = { log_date: "2026-12-01", user_id: 2, department_id: 14, time_in: "2026-12-01 08:00:00", time_out: null };

    test("the view level cannot write", async () => {
        const res = await app.call("POST", "/api/items/attendance_log", { headers: { Cookie: viewer }, body: log });
        assert.equal(res.status, 403);
        assert.equal(app.directus.calls.length, 0);
    });

    test("the edit level creates and updates attendance logs", async () => {
        const created = await app.call("POST", "/api/items/attendance_log", { headers: { Cookie: approver }, body: log });
        assert.equal(created.status, 200);
        assert.deepEqual(app.directus.calls.at(-1).body, log);
        assert.equal(app.directus.calls.at(-1).method, "POST");
        const updated = await app.call("PATCH", "/api/items/attendance_log/15", { headers: { Cookie: approver }, body: { time_out: "2026-12-01 17:00:00" } });
        assert.equal(updated.status, 200);
        assert.equal(app.directus.calls.at(-1).path, "/items/attendance_log/15");
    });

    test("an approval is always saved under the signed-in user's id", async () => {
        const res = await app.call("POST", "/api/items/attendance_approval", {
            headers: { Cookie: approver }, body: { employee_id: 2, date_schedule: "2026-12-01", status: "approved", approved_by: 999 },
        });
        assert.equal(res.status, 200);
        assert.equal(app.directus.calls.at(-1).body.approved_by, 3);
    });

    test("bad write bodies are refused before Directus", async () => {
        for (const body of [[log], { user_id: { user_password: "x" } }, {}]) {
            const res = await app.call("POST", "/api/items/attendance_log", { headers: { Cookie: approver }, body });
            assert.equal(res.status, 400, JSON.stringify(body));
        }
        const notJson = await app.call("POST", "/api/items/attendance_log", { headers: { Cookie: approver, "Content-Type": "application/json" }, body: "{not json" });
        assert.equal(notJson.status, 400);
        assert.equal(app.directus.calls.length, 0);
    });

    test("a body over the size limit is refused", async () => {
        const res = await app.call("POST", "/api/items/attendance_log", {
            headers: { Cookie: approver }, body: { remarks: "x".repeat(70 * 1024), user_id: 2 },
        });
        assert.equal(res.status, 413);
        assert.equal(app.directus.calls.length, 0);
    });

    test("other writes are refused: delete, other tables, batch update", async () => {
        assert.equal((await app.call("DELETE", "/api/items/attendance_log/15", { headers: { Cookie: approver } })).status, 403);
        assert.equal((await app.call("POST", "/api/items/user", { headers: { Cookie: approver }, body: { user_email: "x" } })).status, 403);
        assert.equal((await app.call("PATCH", "/api/items/attendance_log", { headers: { Cookie: approver }, body: { keys: [1], data: {} } })).status, 403);
        assert.equal(app.directus.calls.length, 0);
    });

    test("a write from another site is refused (Origin check)", async () => {
        const res = await app.call("POST", "/api/items/attendance_log", { headers: { Cookie: approver, Origin: "http://evil.example" }, body: log });
        assert.equal(res.status, 403);
        assert.equal(app.directus.calls.length, 0);
    });
});

describe("pages", () => {
    let app;
    before(async () => { app = await startAll(); });
    after(async () => { await app.close(); });

    test("the page loads without a session (it holds no data and no key); screen addresses get the same page", async () => {
        for (const p of ["/", "/attendance-report/todays-attendance", "/approval/cutoff", "/attendance-report/employee/5"]) {
            const res = await app.call("GET", p);
            assert.equal(res.status, 200, p);
            assert.match(res.headers["content-type"], /^text\/html/, p);
            assert.match(res.text, /<div id=app>/, p);
        }
    });

    test("built files are served with their type", async () => {
        const js = await app.call("GET", "/assets/index-abc123.js");
        assert.equal(js.status, 200);
        assert.match(js.headers["content-type"], /javascript/);
        assert.match((await app.call("GET", "/assets/index-abc123.css")).headers["content-type"], /^text\/css/);
    });

    test("missing files, hidden files and anything outside the site folder: 404", async () => {
        for (const p of ["/assets/nope.js", "/.env", "/../secret.txt", "/..%2fsecret.txt", "/%2e%2e/secret.txt", "/assets/..%5c..%5csecret.txt", "/favicon.ico"]) {
            const res = await app.call("GET", p);
            assert.equal(res.status, 404, p);
            assert.doesNotMatch(res.text, /outside the site folder|must-not-be-served/, p);
        }
    });

    test("protective headers on every answer; no caching of /api and /auth answers", async () => {
        const page = await app.call("GET", "/");
        assert.equal(page.headers["x-content-type-options"], "nosniff");
        assert.equal(page.headers["x-frame-options"], "DENY");
        assert.equal(page.headers["referrer-policy"], "no-referrer");
        assert.equal((await app.call("GET", "/auth/session")).headers["cache-control"], "no-store");
        assert.equal((await app.call("GET", "/api/items/department")).headers["cache-control"], "no-store");
    });

    test("other methods on pages are refused", async () => {
        assert.equal((await app.call("POST", "/")).status, 405);
    });
});

describe("allowed host names", () => {
    test("when ALLOWED_HOSTS is set, other host names are refused", async () => {
        const app = await startAll({ allowedHosts: ["attendance.example"] });
        try {
            assert.equal((await app.call("GET", "/", { headers: { Host: "attendance.example" } })).status, 200);
            assert.equal((await app.call("GET", "/", { headers: { Host: "attendance.example:443" } })).status, 200);
            assert.equal((await app.call("GET", "/", { headers: { Host: "evil.example" } })).status, 403);
        } finally { await app.close(); }
    });
});

describe("when ERP_SERVER or Directus can't be reached", () => {
    test("ERP_SERVER down: 502, no session", async () => {
        const app = await startAll({ erpServerUrl: "http://127.0.0.1:1" });
        try {
            const res = await app.signIn("viewer@test");
            assert.equal(res.status, 502);
            assert.equal(res.setCookie, null);
        } finally { await app.close(); }
    });

    test("Directus refuses the server's key: 502 at sign-in, no session", async () => {
        const app = await startAll({ directusToken: "wrong-key" });
        try {
            const res = await app.signIn("viewer@test");
            assert.equal(res.status, 502);
            assert.equal(res.setCookie, null);
        } finally { await app.close(); }
    });
});
