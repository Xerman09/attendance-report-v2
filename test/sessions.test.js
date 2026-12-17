// Server-side sessions: the browser only holds a random id in a cookie it cannot read from page code;
// what the user may do stays on the server and ends after a set time or at sign-out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSessionStore, parseCookies, sessionCookie, clearedCookie, COOKIE_NAME } from "../server/sessions.js";

test("a new session gets a long random id and can be read back", () => {
    let now = 1_000_000;
    const store = createSessionStore({ hours: 10, now: () => now });
    const id = store.create({ userId: 7, level: "view" });
    assert.match(id, /^[A-Za-z0-9_-]{43}$/, "32 random bytes, base64url");
    assert.notEqual(store.create({ userId: 7, level: "view" }), id, "every sign-in gets its own id");
    assert.equal(store.get(id).userId, 7);
    assert.equal(store.get(id).level, "view");
    assert.equal(store.get("not-a-session"), null);
    assert.equal(store.get(undefined), null);
});

test("a session ends after the set hours", () => {
    let now = 1_000_000;
    const store = createSessionStore({ hours: 10, now: () => now });
    const id = store.create({ userId: 7, level: "view" });
    now += 10 * 3600_000 - 1;
    assert.notEqual(store.get(id), null);
    now += 2;
    assert.equal(store.get(id), null);
});

test("update changes what the session allows; remove ends it", () => {
    const store = createSessionStore({ hours: 10, now: () => 0 });
    const id = store.create({ userId: 7, level: "edit" });
    store.update(id, { level: "view" });
    assert.equal(store.get(id).level, "view");
    assert.equal(store.get(id).userId, 7);
    store.remove(id);
    assert.equal(store.get(id), null);
});

test("expired sessions are swept so memory does not grow without end", () => {
    let now = 0;
    const store = createSessionStore({ hours: 1, now: () => now });
    for (let i = 0; i < 50; i++) store.create({ userId: i, level: "view" });
    now += 2 * 3600_000;
    store.create({ userId: 99, level: "view" }); // creating sweeps the expired ones
    assert.equal(store.size(), 1);
});

test("parseCookies reads a Cookie header", () => {
    assert.deepEqual(parseCookies("a=1; ar_session=abc-_9; b=x%20y"), { a: "1", ar_session: "abc-_9", b: "x y" });
    assert.deepEqual(parseCookies(undefined), {});
    assert.deepEqual(parseCookies("broken; =x"), {});
});

test("the session cookie: HttpOnly, SameSite=Strict, whole site, with the session's lifetime", () => {
    const c = sessionCookie("abc", { secure: false, maxAgeSeconds: 36000 });
    assert.match(c, new RegExp(`^${COOKIE_NAME}=abc;`));
    assert.match(c, /; HttpOnly/);
    assert.match(c, /; SameSite=Strict/);
    assert.match(c, /; Path=\//);
    assert.match(c, /; Max-Age=36000/);
    assert.doesNotMatch(c, /Secure/);
});

test("the session cookie is Secure when the site runs on https", () => {
    assert.match(sessionCookie("abc", { secure: true, maxAgeSeconds: 60 }), /; Secure/);
    assert.match(clearedCookie({ secure: true }), /; Secure/);
});

test("the cleared cookie empties the id and expires at once", () => {
    const c = clearedCookie({ secure: false });
    assert.match(c, new RegExp(`^${COOKIE_NAME}=;`));
    assert.match(c, /; Max-Age=0/);
    assert.match(c, /; HttpOnly/);
});
