// Server-side sessions. The browser holds only a long random id, in a cookie page code cannot read (HttpOnly);
// who the user is and what they may do stays here, in memory, and ends after a set time or at sign-out.
// A restart of the server signs everyone out, which is acceptable for this app.
import crypto from "node:crypto";

export const COOKIE_NAME = "ar_session";

/** Creates an in-memory session store. hours = session lifetime; now = clock (replaceable in tests). */
export function createSessionStore({ hours, now = Date.now }) {
    const lifetimeMs = hours * 3600_000;
    const sessions = new Map();

    const expired = (entry) => now() >= entry.expiresAt;

    function sweep() {
        for (const [id, entry] of sessions) if (expired(entry)) sessions.delete(id);
    }

    return {
        /** Starts a session holding data; returns its id (32 random bytes, base64url). */
        create(data) {
            sweep();
            const id = crypto.randomBytes(32).toString("base64url");
            sessions.set(id, { data: { ...data }, expiresAt: now() + lifetimeMs });
            return id;
        },
        /** The session's data, or null when there is no such session or it has ended. */
        get(id) {
            if (typeof id !== "string") return null;
            const entry = sessions.get(id);
            if (!entry) return null;
            if (expired(entry)) {
                sessions.delete(id);
                return null;
            }
            return entry.data;
        },
        /** Changes some of a session's data (the end time stays). */
        update(id, patch) {
            const entry = sessions.get(id);
            if (entry) entry.data = { ...entry.data, ...patch };
        },
        /** Ends a session. */
        remove(id) {
            sessions.delete(id);
        },
        /** Seconds left in a session (for the cookie's Max-Age). */
        secondsLeft(id) {
            const entry = sessions.get(id);
            return entry ? Math.max(0, Math.floor((entry.expiresAt - now()) / 1000)) : 0;
        },
        /** How many sessions are held. */
        size() {
            return sessions.size;
        },
    };
}

/** Reads a Cookie header into { name: value }; skips broken parts. */
export function parseCookies(header) {
    const out = {};
    if (!header) return out;
    for (const part of String(header).split(";")) {
        const eq = part.indexOf("=");
        if (eq <= 0) continue;
        const name = part.slice(0, eq).trim();
        if (!name) continue;
        const raw = part.slice(eq + 1).trim();
        try {
            out[name] = decodeURIComponent(raw);
        } catch {
            out[name] = raw;
        }
    }
    return out;
}

/** The Set-Cookie value that gives the browser its session id. */
export function sessionCookie(id, { secure, maxAgeSeconds }) {
    return `${COOKIE_NAME}=${id}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}

/** The Set-Cookie value that removes the session id from the browser. */
export function clearedCookie({ secure }) {
    return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? "; Secure" : ""}`;
}
