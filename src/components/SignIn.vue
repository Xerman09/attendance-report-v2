<template>
  <section class="signin-page">
    <form class="card login-card" @submit.prevent="submit">
      <h3 class="title">Sign in</h3>
      <p class="muted">Use your VOS email and password. You need the attendance report or attendance approval menu in VOS.</p>

      <div class="login-grid">
        <div class="field">
          <label for="signin-email">Email</label>
          <input id="signin-email" v-model="email" type="email" autocomplete="username" placeholder="you@example.com" />
        </div>
        <div class="field">
          <label for="signin-password">Password</label>
          <input id="signin-password" v-model="password" type="password" autocomplete="current-password" placeholder="••••••••" />
        </div>
      </div>

      <div class="actions" style="margin-top: 10px">
        <button class="btn btn-save" type="submit" :disabled="loading">
          {{ loading ? "Signing in…" : "Sign in" }}
        </button>
      </div>

      <p v-if="error" class="error-box">{{ error }}</p>
    </form>
  </section>
</template>

<script setup>
import { ref } from "vue";
import { login } from "../services/auth";

const email = ref("");
const password = ref("");
const loading = ref(false);
const error = ref("");

async function submit() {
  loading.value = true;
  error.value = "";
  try {
    await login(email.value.trim(), password.value);
    password.value = "";
  } catch (e) {
    error.value = e?.message || "Sign-in failed.";
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.signin-page{padding:24px 12px}
.title{font-size:22px;font-weight:800;margin:0 0 8px}
.login-card{max-width:520px;margin:20px auto}
.muted{color:#6b7280;margin:-2px 0 12px}
.login-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media (max-width:640px){.login-grid{grid-template-columns:1fr}}
.field label{display:block;font-size:12px;color:#6b7280;margin-bottom:6px}
input[type="email"],input[type="password"]{
  width:100%;height:42px;padding:8px 12px;border:1px solid #e5e7eb;border-radius:10px;outline:none;font-size:14px
}
.actions{display:flex;gap:8px;flex-wrap:wrap}
.btn{height:34px;width:auto;padding:0 16px;border-radius:8px;font-weight:700;font-size:12px;border:1px solid transparent;cursor:pointer}
.btn-save{background:#065f46;color:#fff}
.error-box{margin-top:12px;color:#b42318;background:#fef3f2;border:1px solid #fee2e2;border-radius:10px;padding:10px}
</style>
