// Who is signed in, shared by the whole page. The truth is on the app's server (GET /auth/session); this is the
// page's copy, filled at start-up and at sign-in, and emptied at sign-out or when the server answers 401.
import { reactive } from "vue";

export const session = reactive({
    checked: false, // true once the server has been asked at start-up
    user: null, // { user_id, user_email, user_fname, user_lname }
    level: null, // "view" or "edit"
});

/** Stores a signed-in user and level. */
export function markSignedIn(user, level) {
    session.user = user;
    session.level = level;
    session.checked = true;
}

/** Forgets the signed-in user (the page then shows the sign-in form). */
export function markSignedOut() {
    session.user = null;
    session.level = null;
    session.checked = true;
}
