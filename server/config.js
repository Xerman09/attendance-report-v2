// Settings for the attendance server, read from the environment (and from a .env file next to package.json, see
// index.js). The Directus address and key and the ERP_SERVER address are required: without them the server
// refuses to start, rather than quietly falling back to another company's server.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Reads KEY=VALUE lines from a file; skips blank lines, comments and lines without "="; strips quotes. */
export function readEnvFile(file) {
    let text;
    try {
        text = fs.readFileSync(file, "utf8");
    } catch {
        return {};
    }
    const out = {};
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq <= 0) continue;
        const key = trimmed.slice(0, eq).trim();
        let value = trimmed.slice(eq + 1).trim();
        const quoted = value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0];
        if (quoted) value = value.slice(1, -1);
        out[key] = value;
    }
    return out;
}

/** An http(s) address without the trailing slash; throws naming the setting (never its value) if it is not one. */
function httpUrl(name, value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        url = null;
    }
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
        throw new Error(`${name} must be an http:// or https:// address`);
    }
    return value.trim().replace(/\/+$/, "");
}

/** A whole number within limits; throws naming the setting if it is not one. */
function wholeNumber(name, value, fallback, min, max) {
    if (value === undefined || String(value).trim() === "") return fallback;
    const text = String(value).trim();
    const n = Number(text);
    if (!/^[0-9]+$/.test(text) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
    return n;
}

/** A comma-separated list without empty entries. */
function list(value) {
    return String(value ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** Builds the server's settings from an environment object. */
export function loadConfig(env) {
    const required = ["DIRECTUS_URL", "DIRECTUS_TOKEN", "ERP_SERVER_URL"];
    const missing = required.filter((name) => !String(env[name] ?? "").trim());
    if (missing.length > 0) throw new Error(`Missing required settings: ${missing.join(", ")} (see .env.example)`);

    const port = env.PORT !== undefined && String(env.PORT).trim() !== ""
        ? wholeNumber("PORT", env.PORT, 5173, 1, 65535)
        : wholeNumber("VITE_PREVIEW_PORT", env.VITE_PREVIEW_PORT, 5173, 1, 65535);

    return {
        directusUrl: httpUrl("DIRECTUS_URL", env.DIRECTUS_URL),
        directusToken: String(env.DIRECTUS_TOKEN).trim(),
        erpServerUrl: httpUrl("ERP_SERVER_URL", env.ERP_SERVER_URL),
        port,
        host: String(env.HOST ?? "").trim() || "0.0.0.0",
        cookieSecure: String(env.COOKIE_SECURE ?? "").trim().toLowerCase() !== "false",
        sessionHours: wholeNumber("SESSION_HOURS", env.SESSION_HOURS, 10, 1, 24 * 30),
        recheckMinutes: wholeNumber("RECHECK_MINUTES", env.RECHECK_MINUTES, 5, 1, 24 * 60),
        trustProxy: String(env.TRUST_PROXY ?? "").trim().toLowerCase() === "true",
        allowedHosts: list(env.ALLOWED_HOSTS ?? env.VITE_ALLOWED_HOSTS),
        signInLimit: {
            max: wholeNumber("SIGN_IN_MAX", env.SIGN_IN_MAX, 5, 1, 1000),
            windowSeconds: wholeNumber("SIGN_IN_WINDOW_SECONDS", env.SIGN_IN_WINDOW_SECONDS, 60, 1, 24 * 3600),
        },
        distDir: path.join(APP_ROOT, "dist"),
    };
}
