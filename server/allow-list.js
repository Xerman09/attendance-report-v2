// Which /api calls from the browser the attendance server passes on to Directus, and how it rewrites them.
//
// Reads: only the 12 tables the screens read, as whole lists, with only the query options the screens use
// (limit, sort, fields, filter[field][_eq | _between | _in]). Field names may not contain dots or brackets, so a
// query can never reach another table through a link. `user` is limited to the 12 fields the screens show.
// Writes: create (POST) and update one item by id (PATCH) in attendance_log and attendance_approval, edit level
// only, flat bodies of plain values. Photos: one Directus file by its exact id. Everything else is refused here,
// before Directus is asked.
//
// Answers: 404 = no such address, 403 = an address that exists but is not allowed, 400 = a query or body that
// is not allowed.

/** The tables the screens read. */
export const READ_TABLES = Object.freeze([
    "attendance_approval", "attendance_log", "attendance_log_geotag", "department", "department_schedule",
    "general_setting", "leave_request", "oncall_list", "oncall_schedule", "overtime_request", "undertime_request", "user",
]);

/** The tables the edit screens write to. */
export const WRITE_TABLES = Object.freeze(["attendance_log", "attendance_approval"]);

/** The `user` fields the screens use. Passwords, codes, government ids and roles are not among them. */
export const USER_FIELDS = Object.freeze([
    "user_id", "user_email", "user_fname", "user_lname", "user_department", "user_position", "user_dateOfHire",
    "user_image", "is_deleted", "isDeleted", "is_employee", "is_flexible_schedule",
]);

const COLLECTION = /^\/api\/items\/([a-z][a-z0-9_]*)$/;
const ITEM = /^\/api\/items\/([a-z][a-z0-9_]*)\/([0-9]+)$/;
const ASSET = /^\/api\/assets\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const FIELD = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FILTER_KEY = /^filter\[([^\][]+)\]\[([^\][]+)\]$/;
const FILTER_OPS = new Set(["_eq", "_between", "_in"]);
const BODY_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;

const refuse = (status, message) => ({ ok: false, status, message });

/**
 * Splits a raw query string into a list of [key, value] pairs, refusing any key given twice.
 * access_token is dropped: the browser never decides which key is used.
 */
function parseQuery(rawQuery) {
    const params = new URLSearchParams(rawQuery ?? "");
    const seen = new Set();
    const pairs = [];
    for (const [key, value] of params) {
        if (seen.has(key)) return { error: `"${key}" is given more than once` };
        seen.add(key);
        if (key === "access_token") continue;
        pairs.push([key, value]);
    }
    return { pairs };
}

/** Checks one field name; for `user`, it must also be one of the allowed fields. */
function fieldAllowed(table, name) {
    if (!FIELD.test(name)) return false;
    return table !== "user" || USER_FIELDS.includes(name);
}

/** Checks the query options of a read and builds the query Directus gets. */
function checkReadQuery(table, rawQuery) {
    const { pairs, error } = parseQuery(rawQuery);
    if (error) return refuse(400, error);

    const out = new URLSearchParams();
    let fieldsGiven = false;
    for (const [key, value] of pairs) {
        if (key === "limit") {
            if (!/^(-1|[0-9]+)$/.test(value)) return refuse(400, "limit must be a whole number or -1");
            out.append(key, value);
        } else if (key === "sort") {
            const names = value.split(",").map((s) => s.trim());
            if (!names.every((n) => fieldAllowed(table, n.replace(/^-/, "")))) return refuse(400, "sort field not allowed");
            out.append(key, names.join(","));
        } else if (key === "fields") {
            const names = value.split(",").map((s) => s.trim());
            if (names.includes("*")) {
                if (names.length !== 1) return refuse(400, "fields: * cannot be mixed with other fields");
                if (table === "user") continue; // replaced by the allowed list below
                out.append(key, "*");
            } else {
                if (!names.every((n) => fieldAllowed(table, n))) return refuse(400, "field not allowed");
                out.append(key, names.join(","));
            }
            fieldsGiven = true;
        } else {
            const filter = key.match(FILTER_KEY);
            if (!filter) return refuse(400, `query option "${key}" is not allowed`);
            const [, field, op] = filter;
            if (!fieldAllowed(table, field)) return refuse(400, "filter field not allowed");
            if (!FILTER_OPS.has(op)) return refuse(400, `filter "${op}" is not allowed`);
            out.append(key, value);
        }
    }
    if (table === "user" && !fieldsGiven) out.set("fields", USER_FIELDS.join(","));
    return { ok: true, query: out.toString() };
}

/**
 * Decides one browser call to /api/*.
 * Returns { ok: true, kind: "read" | "write" | "asset", directusPath, directusQuery, table? }
 * or { ok: false, status, message }.
 */
export function checkApiRequest({ method, rawPath, rawQuery, level }) {
    const asset = rawPath.match(ASSET);
    if (asset) {
        if (method !== "GET") return refuse(403, "photos can only be read");
        const { pairs, error } = parseQuery(rawQuery);
        if (error) return refuse(400, error);
        if (pairs.length > 0) return refuse(400, "photos take no query options");
        return { ok: true, kind: "asset", directusPath: `/assets/${asset[1]}`, directusQuery: "" };
    }

    const collection = rawPath.match(COLLECTION);
    const item = rawPath.match(ITEM);
    if (!collection && !item) return refuse(404, "no such address");
    const table = (collection ?? item)[1];

    if (method === "GET") {
        if (item) return refuse(403, "single items are not read");
        if (!READ_TABLES.includes(table)) return refuse(403, `${table} is not readable here`);
        const q = checkReadQuery(table, rawQuery);
        if (!q.ok) return q;
        return { ok: true, kind: "read", table, directusPath: `/items/${table}`, directusQuery: q.query };
    }

    const isCreate = method === "POST" && collection;
    const isUpdate = method === "PATCH" && item;
    if (!isCreate && !isUpdate) return refuse(403, "only creating or updating one item is allowed");
    if (!WRITE_TABLES.includes(table)) return refuse(403, `${table} is not writable here`);
    if (level !== "edit") return refuse(403, "saving needs the attendance approval menu");
    const { pairs, error } = parseQuery(rawQuery);
    if (error) return refuse(400, error);
    if (pairs.length > 0) return refuse(400, "saves take no query options");
    const directusPath = isCreate ? `/items/${table}` : `/items/${table}/${item[2]}`;
    return { ok: true, kind: "write", table, directusPath, directusQuery: "" };
}

/**
 * Checks a write body: a flat, non-empty object whose values are text, numbers, true / false or null.
 * On attendance_approval, approved_by is always set to the signed-in user, whatever the page sent.
 * Returns { ok: true, body } or { ok: false, status: 400, message }.
 */
export function checkWriteBody(table, body, userId) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return refuse(400, "the body must be one object");
    const keys = Object.keys(body);
    if (keys.length === 0) return refuse(400, "the body is empty");
    const out = {};
    for (const key of keys) {
        if (!BODY_KEY.test(key)) return refuse(400, `field name "${key}" is not allowed`);
        const value = body[key];
        const plain = value === null || ["string", "number", "boolean"].includes(typeof value);
        if (!plain) return refuse(400, `field "${key}" must be a plain value`);
        out[key] = value;
    }
    if (table === "attendance_approval") out.approved_by = userId;
    return { ok: true, body: out };
}
