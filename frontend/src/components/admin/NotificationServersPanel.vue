<script setup>
import { Save } from '@lucide/vue';
import { onMounted, reactive, ref } from 'vue';
import api from '../../api.js';
import UiButton from '../ui/Button.vue';
import UiSurface from '../ui/Surface.vue';
import { t } from '../../i18n.js';
import store from '../../store.js';

// 通知服务器（第三个面板，与 Bot 连接 / 群组映射并列）：
// Bark / NotifyMe / ntfy 的全局服务器地址。用户在个人配置里留空时用这里的地址；
// Bark 没有个人服务器配置，只走这里。
const loading = ref(false);
const saving = ref(false);
const error = ref('');
const success = ref('');
const servers = reactive({ barkServer: '', notifymeServer: '', ntfyServer: '' });

async function loadServers() {
  loading.value = true;
  error.value = '';
  try {
    Object.assign(servers, await api.adminNotificationServers());
  } catch (currentError) {
    error.value = currentError.message;
  } finally {
    loading.value = false;
  }
}

async function saveServers() {
  saving.value = true;
  error.value = '';
  success.value = '';
  try {
    Object.assign(servers, await api.updateAdminNotificationServers({ ...servers }));
    success.value = t('telegram.notificationServersSaved');
  } catch (currentError) {
    error.value = currentError.message;
  } finally {
    saving.value = false;
  }
}

onMounted(loadServers);
</script>

<template>
  <UiSurface class="panel telegram-config-panel">
    <div class="telegram-panel-heading">
      <div>
        <h3 class="panel-title">{{ t('telegram.notificationServers') }}</h3>
        <p class="muted">{{ t('telegram.notificationServersDescription') }}</p>
      </div>
    </div>
    <p v-if="error" class="error-text">{{ error }}</p>
    <p v-if="success" class="success-text">{{ success }}</p>
    <form v-if="store.session?.isSuperAdmin" class="telegram-config-form" @submit.prevent="saveServers">
      <label class="field">
        <span>{{ t('telegram.barkServer') }}</span>
        <input v-model.trim="servers.barkServer" type="url" autocomplete="off" placeholder="https://api.day.app" />
      </label>
      <label class="field">
        <span>{{ t('telegram.notifymeServer') }}</span>
        <input v-model.trim="servers.notifymeServer" type="url" autocomplete="off" placeholder="https://notifyme-server.wzn556.top" />
      </label>
      <label class="field">
        <span>{{ t('telegram.ntfyServer') }}</span>
        <input v-model.trim="servers.ntfyServer" type="url" autocomplete="off" placeholder="https://ntfy.sh" />
      </label>
      <UiButton type="submit" :disabled="saving || loading">
        <Save :size="16" />
        {{ saving ? t('common.saving') : t('common.save') }}
      </UiButton>
    </form>
    <div v-else>
      <div class="telegram-webhook-row">
        <span>Bark</span>
        <code>{{ servers.barkServer }}</code>
      </div>
      <div class="telegram-webhook-row">
        <span>NotifyMe</span>
        <code>{{ servers.notifymeServer }}</code>
      </div>
      <div class="telegram-webhook-row">
        <span>ntfy</span>
        <code>{{ servers.ntfyServer }}</code>
      </div>
    </div>
  </UiSurface>
</template>

<style scoped src="../../styles/admin/telegram.css"></style>
