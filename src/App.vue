<template>
  <!-- Every screen needs a sign-in: until the server confirms a session, only the sign-in form is shown. -->
  <div v-if="!session.checked" class="signin-wait">Loading…</div>
  <SignIn v-else-if="!session.user" />
  <div v-else class="layout">
    <Sidebar :isOpen="sidebarOpen" @close="sidebarOpen = false" />
    <!-- shift content only when sidebar is open -->
    <div class="content" :class="{ shifted: sidebarOpen }">
      <header class="topbar no-print">
        <button
          class="hamburger"
          @click="toggleSidebar"
          aria-label="Toggle menu"
          :aria-expanded="sidebarOpen"
          aria-controls="sidebar"
        >
          ☰
        </button>
        <h1 class="topbar-title">Attendance Report</h1>
        <div class="signed-in">
          <span class="signed-in-name">{{ displayName }}</span>
          <button class="signout-btn" type="button" @click="signOut">Sign out</button>
        </div>
      </header>
      <main class="main">
        <div class="container"><router-view /></div>
      </main>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, watch } from "vue";
import { useRouter, useRoute } from "vue-router";
import Sidebar from "./components/Sidebar.vue";
import SignIn from "./components/SignIn.vue";
import { session } from "./session";
import { logout } from "./services/auth";
import { mayOpen } from "./access-levels";

const router = useRouter();
const route = useRoute();
const sidebarOpen = ref(false);
const toggleSidebar = () => (sidebarOpen.value = !sidebarOpen.value);

const displayName = computed(() => {
  const u = session.user;
  if (!u) return "";
  return `${u.user_fname || ""} ${u.user_lname || ""}`.trim() || u.user_email || "";
});

function signOut() {
  logout();
}

// After a sign-in, open on wide screens with the sidebar shown, and leave a screen the level does not allow.
watch(
  () => session.user,
  (user) => {
    if (!user) return;
    if (window.innerWidth >= 960) sidebarOpen.value = true;
    if (route.name && !mayOpen(route.name, session.level)) router.replace({ name: "todays-attendance" });
  },
  { immediate: true }
);
</script>

<style scoped>
.signin-wait{padding:40px;text-align:center;color:#6b7280}
.signed-in{display:flex;align-items:center;gap:10px;white-space:nowrap}
.signed-in-name{font-size:13px;color:#374151}
.signout-btn{width:auto;padding:6px 12px;font-size:12px;font-weight:700;border-radius:8px;cursor:pointer}
@media (max-width:640px){.signed-in-name{display:none}}
</style>
