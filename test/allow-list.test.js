// Which /api calls the attendance server passes on to Directus, and how it rewrites them.
// Reads: only the 12 tables the screens read (whole collections, the query shapes the screens use; `user` only with
// the fields the screens show). Writes: create / update in attendance_log and attendance_approval, edit level only.
// Photos: one Directus file by its exact id. Everything else is refused before Directus is asked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkApiRequest, checkWriteBody, READ_TABLES, WRITE_TABLES, USER_FIELDS } from "../server/allow-list.js";

const UUID = "3f2b8c1e-9a4d-4c2b-8e1f-0a1b2c3d4e5f";
const read = (rawPath, rawQuery = "", level = "view") => checkApiRequest({ method: "GET", rawPath, rawQuery, level });
const query = (verdict) => new URLSearchParams(verdict.directusQuery);

test("the lists: 12 tables to read, 2 to write, 12 user fields", () => {
    assert.deepEqual([...READ_TABLES].sort(), [
        "attendance_approval", "attendance_log", "attendance_log_geotag", "department", "department_schedule",
        "general_setting", "leave_request", "oncall_list", "oncall_schedule", "overtime_request", "undertime_request", "user",
    ]);
    assert.deepEqual([...WRITE_TABLES].sort(), ["attendance_approval", "attendance_log"]);
    assert.deepEqual([...USER_FIELDS].sort(), [
        "isDeleted", "is_deleted", "is_employee", "is_flexible_schedule", "user_dateOfHire", "user_department",
        "user_email", "user_fname", "user_id", "user_image", "user_lname", "user_position",
    ]);
});

test("every one of the 12 tables can be read at both levels, passed on unchanged", () => {
    for (const table of READ_TABLES.filter((t) => t !== "user")) {
        for (const level of ["view", "edit"]) {
            const v = read(`/api/items/${table}`, "limit=-1", level);
            assert.equal(v.ok, true, `${table} ${level}`);
            assert.equal(v.kind, "read");
            assert.equal(v.directusPath, `/items/${table}`);
            assert.equal(query(v).get("limit"), "-1");
        }
    }
});

test("the query shapes the screens use are passed on", () => {
    const v = read("/api/items/attendance_log",
        "limit=-1&filter%5Buser_id%5D%5B_eq%5D=7&filter%5Blog_date%5D%5B_between%5D=2026-12-01%2C2026-12-15&sort=-log_date"
        + "&fields=log_id,user_id,time_in");
    assert.equal(v.ok, true, v.message);
    const q = query(v);
    assert.equal(q.get("filter[user_id][_eq]"), "7");
    assert.equal(q.get("filter[log_date][_between]"), "2026-12-01,2026-12-15");
    assert.equal(q.get("sort"), "-log_date");
    assert.equal(q.get("fields"), "log_id,user_id,time_in");
    assert.equal(read("/api/items/attendance_approval", "filter[employee_id][_in]=1,2,3&sort=employee_id").ok, true);
    assert.equal(read("/api/items/general_setting", "limit=1&filter[setting_key][_eq]=payroll_no_time_out_undertime_amount").ok, true);
});

test("the whole general_setting table may be read (no setting filter required)", () => {
    const v = read("/api/items/general_setting", "limit=-1");
    assert.equal(v.ok, true);
    assert.equal(query(v).has("filter[setting_key][_eq]"), false);
});

test("`user` without fields (or with *) gets exactly the 12 allowed fields", () => {
    for (const q of ["limit=-1", "limit=-1&fields=*"]) {
        const v = read("/api/items/user", q);
        assert.equal(v.ok, true, q);
        assert.deepEqual(query(v).get("fields").split(",").sort(), [...USER_FIELDS].sort(), q);
    }
});

test("`user` with allowed fields keeps them; any other field is refused", () => {
    const ok = read("/api/items/user", "fields=user_id,user_fname");
    assert.equal(ok.ok, true);
    assert.equal(query(ok).get("fields"), "user_id,user_fname");
    for (const field of ["user_password", "hash_password", "otp_code", "reset_token_hash", "user_sss", "role", "isAdmin"]) {
        const v = read("/api/items/user", `fields=user_id,${field}`);
        assert.equal(v.ok, false, field);
        assert.equal(v.status, 400, field);
    }
});

test("`user` cannot be filtered or sorted by a field outside the list (no guessing passwords by filter)", () => {
    assert.equal(read("/api/items/user", "filter[user_email][_eq]=a@b.c").ok, true);
    assert.equal(read("/api/items/user", "filter[user_password][_eq]=x").status, 400);
    assert.equal(read("/api/items/user", "filter[hash_password][_nnull]=true").status, 400);
    assert.equal(read("/api/items/user", "sort=user_password").status, 400);
    assert.equal(read("/api/items/user", "sort=-user_lname").ok, true);
});

test("dotted fields, filters and sorts (reaching another table through a link) are refused", () => {
    assert.equal(read("/api/items/attendance_log", "fields=user_id.user_password").status, 400);
    assert.equal(read("/api/items/attendance_log", "fields=*.*").status, 400);
    assert.equal(read("/api/items/attendance_log", "filter[user_id][user_email][_eq]=x").status, 400);
    assert.equal(read("/api/items/attendance_log", "sort=user_id.user_lname").status, 400);
});

test("query options the screens don't use are refused", () => {
    for (const q of [
        'filter={"user_id":{"_eq":1}}', "deep[x][_limit]=1", "alias[a]=user_id", "search=x", "aggregate[count]=*",
        "groupBy=user_id", "export=csv", "meta=*", "version=main", "filter[_or][0][user_id][_eq]=1",
        "filter[user_id][_regex]=.*", "filter[year(log_date)][_eq]=2026", "fields=year(log_date)", "limit=abc",
    ]) {
        const v = read("/api/items/attendance_log", q);
        assert.equal(v.ok, false, q);
        assert.equal(v.status, 400, q);
    }
});

test("a query option given twice is refused (no smuggling a second value past the check)", () => {
    assert.equal(read("/api/items/user", "fields=user_id&fields=user_password").status, 400);
    assert.equal(read("/api/items/attendance_log", "limit=1&limit=-1").status, 400);
});

test("an access_token in the query is dropped, never passed on", () => {
    const v = read("/api/items/attendance_log", "limit=-1&access_token=from-an-old-page");
    assert.equal(v.ok, true);
    assert.equal(query(v).has("access_token"), false);
});

test("tables outside the list and Directus's own routes are refused", () => {
    for (const path of ["/api/items/payroll_run", "/api/items/directus_users", "/api/items/user_access_modules"]) {
        assert.equal(read(path).status, 403, path);
    }
    for (const path of ["/api/users", "/api/users/me", "/api/files", "/api/server/info", "/api/auth/login", "/api/fields/user",
        "/api/collections", "/api/items", "/api/", "/api"]) {
        assert.equal(read(path).ok, false, path);
        assert.equal(read(path).status, 404, path);
    }
});

test("one item by id is not read (the screens read whole lists only)", () => {
    assert.equal(read("/api/items/attendance_log/5").status, 403);
    assert.equal(read("/api/items/user/1").status, 403);
});

test("addresses with tricks never match: dot segments, encoded characters, doubled slashes, capitals", () => {
    for (const path of [
        "/api/items/attendance_log/../user", "/api/items/attendance%5Flog", "/api/items/%2e%2e/users", "/api//items/user",
        "/api/items/USER", "/api/items/attendance_log/", "/api/items/attendance_log;x", "/api/assets/../users",
    ]) {
        const v = read(path);
        assert.equal(v.ok, false, path);
        assert.equal(v.status, 404, path);
    }
});

test("writes: create and update in the 2 attendance tables at the edit level", () => {
    for (const table of WRITE_TABLES) {
        const created = checkApiRequest({ method: "POST", rawPath: `/api/items/${table}`, rawQuery: "", level: "edit" });
        assert.equal(created.ok, true, table);
        assert.equal(created.kind, "write");
        assert.equal(created.table, table);
        assert.equal(created.directusPath, `/items/${table}`);
        const updated = checkApiRequest({ method: "PATCH", rawPath: `/api/items/${table}/42`, rawQuery: "", level: "edit" });
        assert.equal(updated.ok, true, table);
        assert.equal(updated.directusPath, `/items/${table}/42`);
    }
});

test("writes are refused at the view level", () => {
    assert.equal(checkApiRequest({ method: "POST", rawPath: "/api/items/attendance_log", rawQuery: "", level: "view" }).status, 403);
    assert.equal(checkApiRequest({ method: "PATCH", rawPath: "/api/items/attendance_approval/3", rawQuery: "", level: "view" }).status, 403);
});

test("other writes are refused: other tables, delete, put, batch updates, ids that are not numbers", () => {
    const write = (method, rawPath) => checkApiRequest({ method, rawPath, rawQuery: "", level: "edit" });
    assert.equal(write("POST", "/api/items/user").status, 403);
    assert.equal(write("PATCH", "/api/items/department/1").status, 403);
    assert.equal(write("DELETE", "/api/items/attendance_log/1").status, 403);
    assert.equal(write("PUT", "/api/items/attendance_log/1").status, 403);
    assert.equal(write("PATCH", "/api/items/attendance_log").status, 403, "PATCH on the whole table = batch update");
    assert.equal(write("POST", "/api/items/attendance_log/1").status, 403);
    assert.equal(write("PATCH", "/api/items/attendance_log/abc").status, 404);
});

test("writes take no query options (an access_token is still just dropped)", () => {
    const v = checkApiRequest({ method: "POST", rawPath: "/api/items/attendance_log", rawQuery: "fields=*", level: "edit" });
    assert.equal(v.status, 400);
    const ok = checkApiRequest({ method: "POST", rawPath: "/api/items/attendance_log", rawQuery: "access_token=x", level: "edit" });
    assert.equal(ok.ok, true);
    assert.equal(ok.directusQuery, "");
});

test("photos: one Directus file by its exact id, at both levels, without passing on an access_token", () => {
    for (const level of ["view", "edit"]) {
        const v = read(`/api/assets/${UUID}`, "access_token=old-key", level);
        assert.equal(v.ok, true, level);
        assert.equal(v.kind, "asset");
        assert.equal(v.directusPath, `/assets/${UUID}`);
        assert.equal(v.directusQuery, "");
    }
});

test("photos: other file addresses, options and methods are refused", () => {
    assert.equal(read("/api/assets/not-a-file-id").status, 404);
    assert.equal(read(`/api/assets/${UUID.toUpperCase()}`).status, 404);
    assert.equal(read("/api/assets").status, 404);
    assert.equal(read(`/api/assets/${UUID}`, "width=10").status, 400);
    assert.equal(read(`/api/assets/${UUID}`, "download=true").status, 400);
    assert.equal(checkApiRequest({ method: "POST", rawPath: `/api/assets/${UUID}`, rawQuery: "", level: "edit" }).status, 403);
});

test("write body: a flat object of plain values is passed on", () => {
    const body = { log_date: "2026-12-01", user_id: 7, time_in: "2026-12-01 08:01:00", time_out: null, is_x: true };
    const v = checkWriteBody("attendance_log", body, 370);
    assert.equal(v.ok, true);
    assert.deepEqual(v.body, body);
});

test("write body: approved_by is always the signed-in user, whatever the page sent", () => {
    const v = checkWriteBody("attendance_approval", { employee_id: 7, status: "approved", approved_by: 999 }, 370);
    assert.equal(v.ok, true);
    assert.equal(v.body.approved_by, 370);
    const added = checkWriteBody("attendance_approval", { employee_id: 7, status: "approved" }, 370);
    assert.equal(added.body.approved_by, 370);
});

test("write body: nested values, lists, odd keys and empty bodies are refused", () => {
    for (const body of [
        null, [], [{ user_id: 1 }], "text", 5, {},
        { user_id: { user_password: "x" } }, { user_id: [1, 2] }, { "user_id.user_password": "x" },
        { _or: 1 }, { "": 1 },
    ]) {
        const v = checkWriteBody("attendance_log", body, 370);
        assert.equal(v.ok, false, JSON.stringify(body));
        assert.equal(v.status, 400, JSON.stringify(body));
    }
});
