// Settings for the attendance server. The Directus address and key and the ERP_SERVER address are required:
// without them the server refuses to start (no silent default to another company's server).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, readEnvFile } from "../server/config.js";

const minimal = { DIRECTUS_URL: "http://directus:8055/", DIRECTUS_TOKEN: "secret-key-value", ERP_SERVER_URL: "http://erp:8080" };

test("the three required settings, with safe defaults for the rest", () => {
    const c = loadConfig(minimal);
    assert.equal(c.directusUrl, "http://directus:8055", "trailing slash removed");
    assert.equal(c.directusToken, "secret-key-value");
    assert.equal(c.erpServerUrl, "http://erp:8080");
    assert.equal(c.port, 5173);
    assert.equal(c.host, "0.0.0.0");
    assert.equal(c.cookieSecure, true, "secure cookies unless switched off for plain-http testing");
    assert.equal(c.sessionHours, 10);
    assert.equal(c.recheckMinutes, 5);
    assert.equal(c.trustProxy, false);
    assert.deepEqual(c.allowedHosts, []);
    assert.deepEqual(c.signInLimit, { max: 5, windowSeconds: 60 });
    assert.ok(path.isAbsolute(c.distDir));
    assert.equal(path.basename(c.distDir), "dist");
});

test("a missing required setting stops the start and names it, never printing the key", () => {
    assert.throws(() => loadConfig({}), (err) => {
        assert.match(err.message, /DIRECTUS_URL/);
        assert.match(err.message, /DIRECTUS_TOKEN/);
        assert.match(err.message, /ERP_SERVER_URL/);
        return true;
    });
    assert.throws(() => loadConfig({ ...minimal, ERP_SERVER_URL: " " }), (err) => {
        assert.match(err.message, /ERP_SERVER_URL/);
        assert.doesNotMatch(err.message, /secret-key-value/);
        return true;
    });
});

test("optional settings are read and checked", () => {
    const c = loadConfig({
        ...minimal, PORT: "8123", HOST: "127.0.0.1", COOKIE_SECURE: "false", SESSION_HOURS: "8", RECHECK_MINUTES: "2",
        TRUST_PROXY: "true", ALLOWED_HOSTS: "attendance.example.com, localhost", SIGN_IN_MAX: "3", SIGN_IN_WINDOW_SECONDS: "120",
    });
    assert.equal(c.port, 8123);
    assert.equal(c.host, "127.0.0.1");
    assert.equal(c.cookieSecure, false);
    assert.equal(c.sessionHours, 8);
    assert.equal(c.recheckMinutes, 2);
    assert.equal(c.trustProxy, true);
    assert.deepEqual(c.allowedHosts, ["attendance.example.com", "localhost"]);
    assert.deepEqual(c.signInLimit, { max: 3, windowSeconds: 120 });
});

test("the old preview port setting still works when PORT is not set", () => {
    assert.equal(loadConfig({ ...minimal, VITE_PREVIEW_PORT: "23003" }).port, 23003);
    assert.equal(loadConfig({ ...minimal, VITE_PREVIEW_PORT: "23003", PORT: "9000" }).port, 9000);
});

test("bad numbers and addresses are refused at start", () => {
    assert.throws(() => loadConfig({ ...minimal, PORT: "abc" }), /PORT/);
    assert.throws(() => loadConfig({ ...minimal, SESSION_HOURS: "0" }), /SESSION_HOURS/);
    assert.throws(() => loadConfig({ ...minimal, DIRECTUS_URL: "directus:8055" }), /DIRECTUS_URL/);
    assert.throws(() => loadConfig({ ...minimal, ERP_SERVER_URL: "ftp://erp" }), /ERP_SERVER_URL/);
});

test("readEnvFile reads KEY=VALUE lines, skipping comments and blanks, and quotes", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ar-env-"));
    const file = path.join(dir, ".env");
    fs.writeFileSync(file, "# comment\n\nA=1\nB = two words \nC=\"quoted value\"\nD='single'\nE=x=y\nnot a line\n");
    assert.deepEqual(readEnvFile(file), { A: "1", B: "two words", C: "quoted value", D: "single", E: "x=y" });
    assert.deepEqual(readEnvFile(path.join(dir, "missing.env")), {});
    fs.rmSync(dir, { recursive: true, force: true });
});
