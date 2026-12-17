// Who may use the attendance app, and at which level, decided the same way VOS decides whether a user may open
// a menu:
//   - role "ADMIN" may open everything;
//   - anyone else needs the menu's section (HRM) in their sign-in, and then either the isAdmin flag or the
//     menu itself in their own menu list (user_access_modules).
// Viewing needs one of the attendance report menus; editing logs and approving needs the attendance approval
// menu. The edit level includes viewing.

/** The VOS attendance report menus: any one of them gives the view level. */
export const VIEW_MENUS = [
    "/hrm/workforce/attendance-report",
    "/hrm/workforce/attendance-report/todays-report",
    "/hrm/workforce/attendance-report/employee-report",
    "/hrm/workforce/attendance-report/department-report",
];

/** The VOS attendance approval menu: gives the edit level. */
export const EDIT_MENUS = ["/hrm/employee-admin/approval/attendance-approval"];

/** The section (VOS subsystem) all of these menus belong to. */
export const SECTION = "hrm";

/** Directus may return a yes / no column as true, 1, "1" or a one-byte Buffer; all of those mean yes. */
export function isYes(value) {
    if (value === true || value === 1 || value === "1" || value === "true") return true;
    if (value && typeof value === "object" && value.type === "Buffer" && Array.isArray(value.data)) return value.data[0] === 1;
    return false;
}

/** A menu path cleaned the way VOS compares them: no spaces around, one leading slash, no trailing slash. */
export function cleanMenuPath(value) {
    const trimmed = String(value ?? "").trim().replace(/^\/+|\/+$/g, "");
    return `/${trimmed}`;
}

/** A section name without spaces or slashes ("/hrm/" and "hrm" are the same section). */
function cleanSection(value) {
    return String(value ?? "").trim().replace(/^\/+|\/+$/g, "");
}

/**
 * The level for one user: "edit", "view" or null (no access).
 * user: { role, isAdmin, isDeleted, sections: [section slugs from the sign-in], menuPaths: [menu base paths] }
 */
export function accessLevel(user) {
    if (!user || isYes(user.isDeleted)) return null;
    if (user.role === "ADMIN") return "edit";

    const sections = (user.sections ?? []).map(cleanSection);
    if (!sections.includes(SECTION)) return null;
    if (isYes(user.isAdmin)) return "edit";

    const menus = new Set((user.menuPaths ?? []).map(cleanMenuPath));
    if (EDIT_MENUS.some((m) => menus.has(m))) return "edit";
    if (VIEW_MENUS.some((m) => menus.has(m))) return "view";
    return null;
}
