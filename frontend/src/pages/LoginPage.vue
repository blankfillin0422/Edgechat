<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import store from '../store.js';
import { useCursor } from '../composables/useCursor.js';
import { useI18n } from '../i18n.js';
import LanguageSwitch from '../components/ui/LanguageSwitch.vue';
import { getStoredNativeServerOrigin, isCapacitorAndroid } from '../capacitor-platform.ts';
import { readLoginSubmission } from '../login-submission.ts';
import { loadAuthFonts } from '../auth-fonts.js';
import api from '../api.js';
import LoginVerification from '../components/LoginVerification.vue';

onMounted(loadAuthFonts);

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const loading = ref(false);
const error = ref('');
const verification = ref(null);
const form = reactive({
  serverOrigin: getStoredNativeServerOrigin(),
  username: '',
  password: ''
});
const registered = computed(() => route.query.registered === '1');
// 后台配置的登录背景图（R2 对象经 /files/ 公开下发，外链原样使用）；为空时用渐变底色。
const loginBgUrl = computed(() => {
  const raw = store.site.loginBgUrl || '';
  if (!raw) return '';
  return raw.startsWith('/files/') ? api.getFileUrl(raw) : raw;
});

const usernameInput = ref(null);
const passwordInput = ref(null);
const serverInput = ref(null);
const usernameCursor = ref(null);
const passwordCursor = ref(null);
const serverCursor = ref(null);

useCursor([
  [serverInput, serverCursor],
  [usernameInput, usernameCursor],
  [passwordInput, passwordCursor]
]);

async function submit(event) {
  if (loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    // Android WebView 的自动填充不一定触发 input 事件，提交时以输入框当前值为准。
    const submitted = new FormData(event.currentTarget);
    const { serverOrigin, credentials } = readLoginSubmission(submitted);
    if (isCapacitorAndroid) {
      await store.configureNativeServer(serverOrigin);
    }
    const configuration = await api.loginVerification();
    if (configuration.enabled) credentials.turnstileToken = await verification.value.verify(configuration.siteKey);
    await store.login(credentials);
    router.push('/');
  } catch (currentError) {
    error.value = currentError.message.startsWith('turnstile_') ? t('verification.failed') : currentError.message === 'native_server_https_required'
      ? t('auth.serverHttpsRequired')
      : currentError.message === 'native_server_unavailable'
        ? t('auth.serverUnavailable')
        : currentError.message;
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="login-page">
    <div v-if="loginBgUrl" class="login-bg" :style="{ backgroundImage: `url(${loginBgUrl})` }" aria-hidden="true"></div>
    <div v-if="loginBgUrl" class="login-bg-overlay" aria-hidden="true"></div>
    <LanguageSwitch class="login-language-switch" />
    <div class="login-container">
      <div class="title-group">
        <h1 class="welcome-text">{{ t('auth.welcomeBack') }}</h1>
        <h2 class="brand-name">{{ store.site.siteName }}</h2>
      </div>

      <p v-if="registered" class="success-hint">{{ t('auth.registerSuccess') }}</p>

      <form class="login-form" @submit.prevent="submit">
        <div v-if="isCapacitorAndroid" class="input-wrapper">
          <span ref="serverCursor" class="custom-cursor"></span>
          <input
            ref="serverInput"
            v-model.trim="form.serverOrigin"
            class="login-input"
            :placeholder="t('auth.serverOrigin')"
            autocomplete="url"
            inputmode="url"
            name="serverOrigin"
            required
            type="url"
          />
        </div>
        <div class="input-wrapper">
          <span ref="usernameCursor" class="custom-cursor"></span>
          <input
            ref="usernameInput"
            v-model.trim="form.username"
            class="login-input"
            :placeholder="t('auth.account')"
            autocomplete="username"
            name="username"
            required
            type="text"
          />
        </div>
        <div class="input-wrapper">
          <span ref="passwordCursor" class="custom-cursor"></span>
          <input
            ref="passwordInput"
            v-model="form.password"
            class="login-input"
            :placeholder="t('auth.password')"
            autocomplete="current-password"
            name="password"
            required
            type="password"
          />
        </div>

        <LoginVerification ref="verification" />
        <button class="login-btn" :disabled="loading" type="submit">
          {{ loading ? t('auth.signingIn') : t('auth.signIn') }}
        </button>

        <p v-if="error" class="error-text">{{ error }}</p>
      </form>
    </div>
  </div>
</template>

<style scoped>
.login-page {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  background-color: var(--auth-canvas, #eef2f6);
  font-family: 'Inter', 'Noto Sans SC', -apple-system, 'Segoe UI', Roboto, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif;
  position: relative;
  overflow: hidden;
}

.login-page::before {
  content: '';
  position: fixed;
  inset: 0;
  z-index: 0;
  background: var(--auth-tide, linear-gradient(160deg, #f4f7fb 0%, #e4edf6 55%, #dbe7f3 100%));
  transform: translateY(100%);
  animation: tideRise 1.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  pointer-events: none;
}

@keyframes tideRise {
  to { transform: translateY(0); }
}

/* 后台配置的背景图盖住渐变；深色遮罩保证卡片与文字在任何图片上都可读。 */
.login-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  background-size: cover;
  background-position: center;
  background-repeat: no-repeat;
  pointer-events: none;
}

.login-bg-overlay {
  position: fixed;
  inset: 0;
  z-index: 0;
  background: linear-gradient(180deg, rgba(15, 23, 42, 0.35) 0%, rgba(15, 23, 42, 0.45) 100%);
  pointer-events: none;
}

.login-container {
  width: 100%;
  max-width: 400px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  position: relative;
  z-index: 1;
  padding: 36px 32px 32px;
  border-radius: 20px;
  background: var(--auth-card, #ffffff);
  box-shadow: 0 18px 50px rgba(15, 35, 60, 0.14), 0 2px 8px rgba(15, 35, 60, 0.06);
}

.title-group {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
}

.welcome-text {
  font-family: inherit;
  font-size: clamp(28px, 7vw, 40px);
  font-weight: 700;
  line-height: 1.25;
  color: var(--auth-ink, #1e293b);
  margin: 0;
  letter-spacing: 0;
  opacity: 0;
  animation: fadeUp 0.7s ease-out 0.8s forwards;
}

.brand-name {
  font-family: inherit;
  font-size: clamp(22px, 5.5vw, 30px);
  font-weight: 600;
  line-height: 1.3;
  color: var(--auth-brand, #2563eb);
  margin: 4px 0 28px;
  letter-spacing: 0.5px;
  opacity: 0;
  animation: fadeUp 0.7s ease-out 1s forwards;
}

@keyframes fadeUp {
  0% { opacity: 0; transform: translateY(18px); }
  100% { opacity: 1; transform: translateY(0); }
}

.success-hint {
  font-size: 13px;
  color: #4a8d6e;
  margin: 0 0 20px;
  text-align: center;
}

.login-form {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.input-wrapper {
  position: relative;
  width: 100%;
}

.custom-cursor {
  position: absolute;
  width: 3px;
  background-color: var(--auth-ink, #1e293b);
  border-radius: 2px;
  opacity: 0;
  pointer-events: none;
  z-index: 2;
}

.custom-cursor.visible {
  animation: blink 1s infinite;
}

@keyframes blink {
  0%, 50% { opacity: 1; }
  51%, 100% { opacity: 0; }
}

.login-input {
  width: 100%;
  height: 52px;
  box-sizing: border-box;
  padding: 0 14px;
  border: 1px solid var(--auth-line, #d5dde6);
  border-radius: 12px;
  background: var(--auth-card, #ffffff);
  font-family: inherit;
  font-size: 16px;
  font-weight: 400;
  color: var(--auth-ink, #1e293b);
  outline: none;
  caret-color: transparent;
  transition: border-color 0.2s, box-shadow 0.2s;
}

.login-input::placeholder {
  color: var(--auth-muted, #64748b);
}

.login-input:focus {
  border-color: var(--auth-brand, #2563eb);
  box-shadow: 0 0 0 3px var(--auth-focus-ring, rgba(37, 99, 235, 0.15));
}

.login-btn {
  width: 100%;
  height: 50px;
  border: none;
  border-radius: 12px;
  background: var(--auth-brand, #2563eb);
  color: #ffffff;
  font-family: inherit;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 1px;
  cursor: pointer;
  transition: background-color 0.2s, transform 0.15s;
  margin-top: 4px;
}

.login-btn:hover:not(:disabled) {
  background: var(--auth-brand-hover, var(--auth-brand, #2563eb));
}

.login-btn:active:not(:disabled) {
  transform: scale(0.99);
}

.login-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.error-text {
  font-size: 13px;
  color: #d9534f;
  margin: 0;
  text-align: center;
}

.login-language-switch {
  position: absolute;
  top: max(16px, env(safe-area-inset-top));
  right: max(16px, env(safe-area-inset-right));
  z-index: 2;
  color: var(--auth-ink, #1e293b);
  /* 背景图上方的深色遮罩处也要可读：半透明白底圆角。 */
  background: rgba(255, 255, 255, 0.72);
  border-radius: 999px;
}

@media (max-width: 480px) {
  .login-page {
    padding: 16px;
  }

  .login-container {
    padding: 28px 20px 24px;
    border-radius: 16px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .login-page::before,
  .welcome-text,
  .brand-name {
    animation: none;
    opacity: 1;
    transform: none;
  }

  .login-btn {
    transition: none;
  }

  .login-btn:active:not(:disabled) {
    transform: none;
  }

  .custom-cursor.visible {
    animation: none;
    opacity: 1;
  }
}
</style>
