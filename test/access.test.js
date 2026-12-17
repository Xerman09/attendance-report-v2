// Who may use the attendance app, and at which level. Mirrors how VOS decides whether a user may open a menu:
// role "ADMIN" may open everything; anyone else needs the section (HRM) in their sign-in, and then either isAdmin
// or the menu in their own menu list (user_access_modules).
import { test } from "node:test";
import assert from "node:assert/strict";
import { accessLevel, VIEW_MENUS, EDIT_MENUS } from "../server/access.js";

const someone = (over = {}) => ({ role: "USER", isAdmin: 0, isDeleted: false, sections: ["hrm"], menuPaths: [], ...over });

test("the menus are the VOS attendance report menus (view) and attendance approval (edit)", () => {
    assert.deepEqual(VIEW_MENUS, [
        "/hrm/workforce/attendance-report",
        "/hrm/workforce/attendance-report/todays-report",
        "/hrm/workforce/attendance-report/employee-report",
        "/hrm/workforce/attendance-report/department-report",
    ]);
    assert.deepEqual(EDIT_MENUS, ["/hrm/employee-admin/approval/attendance-approval"]);
});

test("role ADMIN gets the edit level even without menus or sections", () => {
    assert.equal(accessLevel(someone({ role: "ADMIN", sections: [] })), "edit");
});

test("isAdmin skips the menu check but, as in VOS, still needs the HRM section", () => {
    assert.equal(accessLevel(someone({ isAdmin: 1 })), "edit");
    assert.equal(accessLevel(someone({ isAdmin: true })), "edit");
    assert.equal(accessLevel(someone({ isAdmin: 1, sections: [] })), null);
    assert.equal(accessLevel(someone({ isAdmin: true, sections: ["fm"] })), null);
    assert.equal(accessLevel(someone({ isAdmin: 0, sections: ["hrm"] })), null, "0 is not an admin");
});

test("any one of the four report menus gives the view level", () => {
    for (const menu of VIEW_MENUS) assert.equal(accessLevel(someone({ menuPaths: [menu] })), "view", menu);
});

test("the attendance approval menu gives the edit level (which includes viewing)", () => {
    assert.equal(accessLevel(someone({ menuPaths: ["/hrm/employee-admin/approval/attendance-approval"] })), "edit");
    assert.equal(accessLevel(someone({ menuPaths: [...VIEW_MENUS, ...EDIT_MENUS] })), "edit");
});

test("menu paths are compared the way VOS cleans them (spaces, trailing slash, missing leading slash)", () => {
    assert.equal(accessLevel(someone({ menuPaths: [" /hrm/workforce/attendance-report/ "] })), "view");
    assert.equal(accessLevel(someone({ menuPaths: ["hrm/employee-admin/approval/attendance-approval"] })), "edit");
    assert.equal(accessLevel(someone({ sections: ["/hrm/"], menuPaths: [VIEW_MENUS[1]] })), "view");
});

test("no level without a matching menu, even with other HRM menus", () => {
    assert.equal(accessLevel(someone()), null);
    assert.equal(accessLevel(someone({ menuPaths: ["/hrm/clearance/hub", "/hrm/employee-admin/approval/time-attendance"] })), null);
    assert.equal(accessLevel(someone({ menuPaths: ["/er/attendance-report"] })), null, "the staff's own ER page is not the HR report");
});

test("a menu below an attendance menu does not count, nor a longer path that only starts the same", () => {
    assert.equal(accessLevel(someone({ menuPaths: ["/hrm/workforce/attendance-report-old"] })), null);
    assert.equal(accessLevel(someone({ menuPaths: ["/hrm/employee-admin/approval/attendance-approval-x"] })), null);
});

test("a non-admin needs the HRM section in their sign-in, as in VOS", () => {
    assert.equal(accessLevel(someone({ sections: ["fm"], menuPaths: [VIEW_MENUS[0]] })), null);
    assert.equal(accessLevel(someone({ sections: [], menuPaths: [EDIT_MENUS[0]] })), null);
});

test("a deleted account gets no level, admins included", () => {
    assert.equal(accessLevel(someone({ isDeleted: true, menuPaths: [EDIT_MENUS[0]] })), null);
    assert.equal(accessLevel(someone({ isDeleted: true, role: "ADMIN" })), null);
});

test("missing lists are treated as empty, not as an error", () => {
    assert.equal(accessLevel({ role: "USER" }), null);
    assert.equal(accessLevel({ role: "ADMIN" }), "edit");
});
