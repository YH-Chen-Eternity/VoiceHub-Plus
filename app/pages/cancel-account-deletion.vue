<!--
Copyright (C) 2026 YH-Chen

This file is part of VoiceHub-Plus (an unofficial community edition),
based on VoiceHub <https://github.com/laoshuikaixue/VoiceHub>.

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.
-->
<template>
  <div class="auth-layout">
    <div class="auth-main">
      <div class="auth-container">
        <div class="form-section">
          <div class="form-header">
            <h1 class="form-title">{{ t.cancelAccountDeletion.title }}</h1>
            <p class="form-subtitle">{{ t.cancelAccountDeletion.subtitle }}</p>
            <div class="header-divider" />
          </div>

          <div v-if="success" class="success-container">
            <svg class="success-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <p class="success-message">{{ t.cancelAccountDeletion.success }}</p>
            <NuxtLink to="/login" class="back-link-btn">{{ t.cancelAccountDeletion.goLogin }}</NuxtLink>
          </div>

          <div v-else-if="!token" class="error-container">
            <svg class="error-icon" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" x2="12" y1="8" y2="12" />
              <line x1="12" x2="12.01" y1="16" y2="16" />
            </svg>
            <span class="error-message">{{ t.cancelAccountDeletion.invalid }}</span>
          </div>

          <form v-else class="auth-form" @submit.prevent="handleSubmit">
            <p v-if="error" class="error-message" style="margin-bottom: 16px;">{{ error }}</p>
            <p style="margin-bottom: 16px;">{{ t.cancelAccountDeletion.confirmHint }}</p>
            <button :disabled="loading" class="submit-btn" type="submit">
              {{ loading ? t.cancelAccountDeletion.processing : t.cancelAccountDeletion.submit }}
            </button>
            <div class="form-footer">
              <NuxtLink to="/login" class="back-link">{{ t.cancelAccountDeletion.goLogin }}</NuxtLink>
            </div>
          </form>
        </div>
      </div>
    </div>
    <SiteFooter />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useNewUi } from '~/composables/useNewUi'

const t = useNewUi()
const { siteTitle, initSiteConfig } = useSiteConfig()
useHead({ title: () => `${t.value.cancelAccountDeletion.title} | ${siteTitle.value}` })
onMounted(initSiteConfig)

const route = useRoute()
const token = computed(() => {
  const value = route.query.token
  return (Array.isArray(value) ? value[0] : value) || ''
})

const loading = ref(false)
const error = ref('')
const success = ref(false)

const handleSubmit = async () => {
  if (!token.value) {
    error.value = t.value.cancelAccountDeletion.invalid
    return
  }
  loading.value = true
  error.value = ''
  try {
    await $fetch('/api/auth/cancel-account-deletion', {
      method: 'POST',
      body: { token: token.value }
    })
    success.value = true
  } catch (err: any) {
    error.value = err?.data?.message || t.value.cancelAccountDeletion.failed
  } finally {
    loading.value = false
  }
}
</script>
