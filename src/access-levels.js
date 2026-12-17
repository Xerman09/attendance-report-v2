// The level each screen needs. "view" = the VOS attendance report menus; "edit" = the VOS attendance approval
// menu (editing logs and approving). The edit level includes viewing. The app's server enforces the same levels on
// every data call; this list only decides which screens the page shows.

export const ROUTE_LEVELS = Object.freeze({
    "todays-attendance": "view",
    "employee-reports": "view",
    employee: "view",
    "department-reports": "view",
    "summary-reports": "view",
    "manage-attendance": "view",
    employees: "view",
    "edit-attendance": "edit",
    "edit-employee-attendance": "edit",
    "manage-approved-attendance-employee": "edit",
    "manage-approved-attendance-daily": "edit",
    "manage-approved-attendance-cutoff": "edit",
});

/** Whether a user with this level may open the screen with this route name. */
export function mayOpen(routeName, level) {
    const needed = ROUTE_LEVELS[routeName];
    if (!needed || !level) return false;
    return needed === "view" ? level === "view" || level === "edit" : level === "edit";
}
