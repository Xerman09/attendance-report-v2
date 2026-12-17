// Checks on the page code (what every visitor's browser downloads): it must hold no Directus key and must not
// talk to Directus with one; sign-in goes to the app's own server; every screen has a level.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/** Every file the page is built from: src/**, index.html, vite.config.js. */
function pageFiles() {
    const out = ["index.html", "vite.config.js"];
    const walk = (dir) => {
        for (const name of fs.readdirSync(path.join(ROOT, dir))) {
            const rel = path.join(dir, name);
            if (fs.statSync(path.join(ROOT, rel)).isDirectory()) walk(rel);
            else out.push(rel);
        }
    };
    walk("src");
    return out;
}

// 32–64 characters of letters, digits, "-" and "_", with capitals, small letters and digits mixed: the shape of a
// Directus static key. Reported by place only, never by value.
const KEY_SHAPE = /(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]{32,64}(?![A-Za-z0-9_-]))(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{32,64}/;

test("no Directus key is written into the page code", () => {
    const found = [];
    for (const file of pageFiles()) {
        read(file).split("\n").forEach((line, i) => { if (KEY_SHAPE.test(line)) found.push(`${file}:${i + 1}`); });
    }
    assert.deepEqual(found, [], `key-shaped text at: ${found.join(", ")}`);
});

test("the page code does not read a key setting, send a Bearer header or put access_token in addresses", () => {
    const found = [];
    for (const file of pageFiles()) {
        const text = read(file);
        for (const [what, rx] of [["VITE_STATIC_TOKEN", /VITE_STATIC_TOKEN/], ["Bearer", /Bearer/], ["access_token", /access_token/]]) {
            if (rx.test(text)) found.push(`${file}: ${what}`);
        }
    }
    assert.deepEqual(found, []);
});

test("sign-in goes to the app's own server, never reads a password field and has no department rule", () => {
    const auth = read("src/services/auth.js");
    assert.match(auth, /["'`]\/auth\/login["'`]/);
    assert.doesNotMatch(auth, /user_password|hash_password/);
    assert.doesNotMatch(auth, /\/items\/user/);
    assert.doesNotMatch(auth, /VITE_DEPARTMENT_ID|ALLOWED_DEPARTMENT/);
});

test("the screens' own sign-in boxes no longer say the password is checked via /items/user", () => {
    const found = pageFiles().filter((f) => f.endsWith(".vue") && /validated via <code>\/items\/user<\/code>/.test(read(f)));
    assert.deepEqual(found, []);
});

test("the photo links use the app's server without a key", () => {
    const api = read("src/services/api.js");
    assert.match(api, /export const getDirectImageUrl/);
    for (const file of ["src/views/attendanceReport/DepartmentReports.vue", "src/views/attendanceReport/EmployeeAttendanceHistory.vue"]) {
        assert.doesNotMatch(read(file), /\/api\/assets\/\$\{[^}]*\}\?/, `${file}: no query string after /api/assets/<id>`);
    }
});

test("the development server sends /api and /auth to the app's server, not to a Directus default", () => {
    const vite = read("vite.config.js");
    assert.doesNotMatch(vite, /goatedcodoer|:8091/);
    assert.match(vite, /["']\/auth["']/);
    assert.match(vite, /["']\/api["']/);
    assert.doesNotMatch(vite, /rewrite/, "paths are passed on as they are; the app's server decides");
});

test("every screen has a level, and the levels are the agreed ones", async () => {
    const { ROUTE_LEVELS, mayOpen } = await import("../src/access-levels.js");
    // route entries only ("component: X, name: ..."), not redirects such as { name: "todays-attendance" }
    const routeNames = [...read("src/main.js").matchAll(/component:\s*\w+,\s*name:\s*"([^"]+)"/g)].map((m) => m[1]);
    assert.equal(routeNames.length, 12);
    for (const name of routeNames) assert.ok(ROUTE_LEVELS[name], `screen "${name}" has no level`);
    const byLevel = (level) => Object.keys(ROUTE_LEVELS).filter((n) => ROUTE_LEVELS[n] === level).sort();
    assert.deepEqual(byLevel("view"), [
        "department-reports", "employee", "employee-reports", "employees", "manage-attendance", "summary-reports", "todays-attendance",
    ]);
    assert.deepEqual(byLevel("edit"), [
        "edit-attendance", "edit-employee-attendance", "manage-approved-attendance-cutoff",
        "manage-approved-attendance-daily", "manage-approved-attendance-employee",
    ]);
    assert.equal(mayOpen("todays-attendance", "view"), true);
    assert.equal(mayOpen("todays-attendance", "edit"), true, "edit includes viewing");
    assert.equal(mayOpen("edit-attendance", "view"), false);
    assert.equal(mayOpen("manage-approved-attendance-cutoff", "edit"), true);
    assert.equal(mayOpen("no-such-screen", "edit"), false);
    assert.equal(mayOpen("todays-attendance", null), false);
});

test("the router checks the level before every screen", () => {
    const main = read("src/main.js");
    assert.match(main, /router\.beforeEach/);
    assert.match(main, /mayOpen/);
});

test("package.json: the server starts with plain node, tests with node --test, and no new packages", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.scripts.start, "node server/index.js");
    assert.equal(pkg.scripts.test, "node --test");
    assert.deepEqual(Object.keys(pkg.dependencies).sort(), ["axios", "dayjs", "jspdf", "jspdf-autotable", "vue", "vue-router", "xlsx"]);
    assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ["@vitejs/plugin-vue", "vite"]);
});

test(".env.example lists the server's settings with safe placeholders and no real key", () => {
    const example = read(".env.example");
    for (const name of ["DIRECTUS_URL", "DIRECTUS_TOKEN", "ERP_SERVER_URL", "PORT", "COOKIE_SECURE", "ALLOWED_HOSTS", "TRUST_PROXY"]) {
        assert.match(example, new RegExp(`^${name}=`, "m"), name);
    }
    assert.doesNotMatch(example, KEY_SHAPE);
    assert.doesNotMatch(example, /^VITE_STATIC_TOKEN=/m);
});
