// src/services/auth.js
// Sign-in with the VOS email and password. The app's own server checks the password with ERP_SERVER, decides the
// level from the user's VOS menus, and keeps the session; the page never sees a password field or a key.
import { session, markSignedIn, markSignedOut } from "../session";

/** Sends a JSON request to the app's server and returns { status, data }. */
async function send(method, path, body) {
    const res = await fetch(path, {
        method,
        credentials: "same-origin",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
}

/** Signs in; returns the signed-in user, or throws an Error with a message to show. */
export async function login(email, password) {
    if (!email || !password) throw new Error("Email and password are required.");
    let answer;
    try {
        answer = await send("POST", "/auth/login", { email, password });
    } catch {
        throw new Error("The attendance app's server cannot be reached.");
    }
    if (answer.status !== 200) throw new Error(answer.data?.message || "Sign-in failed.");
    markSignedIn(answer.data.user, answer.data.level);
    return answer.data.user;
}

/** Asks the server who is signed in (at start-up); returns the user or null. */
export async function loadSession() {
    try {
        const answer = await send("GET", "/auth/session");
        if (answer.status === 200) {
            markSignedIn(answer.data.user, answer.data.level);
            return answer.data.user;
        }
    } catch {
        // server not reachable: treated as signed out; the sign-in form shows the error on the next try
    }
    markSignedOut();
    return null;
}

/** The signed-in user, or null. */
export function getCurrentUser() {
    return session.user;
}

/** The signed-in user's level: "view", "edit" or null. */
export function getLevel() {
    return session.level;
}

/** Signs out on the server and on the page. */
export function logout() {
    send("POST", "/auth/logout").catch(() => {});
    markSignedOut();
}
