<template>
  <Teleport v-if="open" to="body">
    <div
      class="fixed inset-0 z-[2000] flex items-center justify-center bg-bg-primary-80 p-4 backdrop-blur-sm"
      @click.self="close"
    >
      <div
        class="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-border-secondary bg-bg-secondary shadow-2xl"
        role="dialog"
        aria-modal="true"
        :aria-label="text.title"
      >
        <div
          class="flex shrink-0 items-center justify-between gap-4 border-b border-border-secondary-50 p-6 pb-4"
        >
          <h3 class="text-xl font-black tracking-tight text-text-primary">{{ text.title }}</h3>
          <button
            type="button"
            class="flex shrink-0 items-center justify-center rounded-xl bg-bg-tertiary-50 p-3 text-text-tertiary transition-all hover:bg-bg-tertiary hover:text-text-primary"
            :aria-label="commonText.close"
            @click="close"
          >
            <X :size="20" />
          </button>
        </div>

        <div class="flex-1 overflow-y-auto p-6">
          <div class="yr-share">
            <!-- 生成中 -->
            <div v-if="creating && !share" class="yr-share__row">
              <AppSpinner :size="24" />
              <span class="yr-tiny">{{ text.creating }}</span>
            </div>

            <!-- 生成失败 -->
            <div v-else-if="!share" class="yr-share__row">
              <span class="yr-tiny">{{ createError }}</span>
              <button type="button" class="yr-share__btn" @click="create">
                {{ commonText.retry }}
              </button>
            </div>

            <!-- 已生成 -->
            <template v-else>
              <label v-if="isUser" class="yr-share__row">
                <input
                  type="checkbox"
                  role="switch"
                  class="h-4 w-4 accent-primary"
                  :checked="hideIdentity"
                  :disabled="creating"
                  @change="onHideIdentityChange"
                >
                <span class="yr-tiny">{{ text.hideIdentity }}</span>
                <AppSpinner v-if="creating" :size="16" />
                <span v-else class="yr-tiny">{{ text.hideIdentityHint }}</span>
              </label>

              <input
                ref="urlInput"
                class="yr-share__url w-full rounded-xl border border-border-tertiary-50 bg-bg-tertiary px-3 py-2"
                type="text"
                readonly
                :value="share.url"
                :aria-label="text.copyLink"
                @focus="selectUrl"
              >

              <div class="yr-share__btns">
                <button
                  type="button"
                  class="yr-share__btn inline-flex items-center gap-1.5"
                  @click="copyText(share.url)"
                >
                  <Copy :size="14" />
                  {{ text.copyLink }}
                </button>
                <button
                  type="button"
                  class="yr-share__btn inline-flex items-center gap-1.5"
                  @click="copyText(cardAbsoluteUrl)"
                >
                  <Copy :size="14" />
                  {{ text.copyCard }}
                </button>
                <a
                  class="yr-share__btn inline-flex items-center gap-1.5"
                  :href="cardUrl"
                  download
                >
                  <Download :size="14" />
                  {{ text.saveImage }}
                </a>
                <a
                  class="yr-share__btn inline-flex items-center gap-1.5"
                  :href="share.url"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink :size="14" />
                  {{ text.openLink }}
                </a>
              </div>

              <p class="yr-share__toast">{{ statusText }}</p>

              <div class="yr-share__row">
                <span class="yr-tiny">{{ text.preview }}</span>
                <div class="yr-years yr-years--static">
                  <button
                    type="button"
                    :class="{ 'is-on': size === 'tall' }"
                    @click="size = 'tall'"
                  >
                    {{ text.cardSizeTall }}
                  </button>
                  <button
                    type="button"
                    :class="{ 'is-on': size === 'square' }"
                    @click="size = 'square'"
                  >
                    {{ text.cardSizeSquare }}
                  </button>
                </div>
              </div>

              <div class="yr-share__preview">
                <img :src="cardUrl" :alt="text.preview" class="max-h-[46vh] w-auto" loading="lazy">
              </div>
            </template>

            <p class="yr-tiny">{{ text.note }}</p>

            <!-- 已生成列表 -->
            <div class="yr-share__list">
              <p class="yr-tiny">{{ text.listTitle }}</p>
              <div v-if="listPending" class="yr-share__row">
                <AppSpinner :size="18" />
              </div>
              <template v-else>
                <div
                  v-for="item in allItems"
                  :key="item.id"
                  class="yr-share__item flex-wrap"
                  :class="{ 'is-off': item.revoked }"
                >
                  <b>{{ scopeLabel(item.scope) }} · {{ item.year }}</b>
                  <span>{{ text.createdAt(item.createdAt) }}</span>
                  <span>{{ text.views(item.viewCount) }}</span>
                  <span>{{ text.expiresAt(item.expiresAt) }}</span>
                  <em>{{ item.revoked ? text.revoked : text.active }}</em>
                  <button
                    v-if="!item.revoked"
                    type="button"
                    class="yr-share__link"
                    @click="revokeTarget = item"
                  >
                    {{ text.revoke }}
                  </button>
                </div>
                <p v-if="!allItems.length" class="yr-tiny">{{ text.empty }}</p>
              </template>
            </div>
          </div>
        </div>
      </div>

      <ConfirmDialog
        :show="Boolean(revokeTarget)"
        type="danger"
        :message="text.revokeConfirm"
        :confirm-text="text.revoke"
        @confirm="confirmRevoke"
        @cancel="revokeTarget = null"
        @close="revokeTarget = null"
      />
    </div>
  </Teleport>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { Copy, Download, ExternalLink, X } from '@lucide/vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import ConfirmDialog from '~/components/UI/ConfirmDialog.vue'
import { useLocale } from '~/utils/locale'
import { useServerErrors } from '~/composables/useLocaleText'
import { useToast } from '~/composables/useToast'

const props = defineProps({
  open: { type: Boolean, default: false },
  // 'USER' | 'SYSTEM'
  scope: { type: String, default: 'USER' },
  year: { type: Number, required: true }
})

const emit = defineEmits(['close', 'created'])

const { yearReview, common } = useLocale()
const { localize } = useServerErrors()
const { success, error: toastError, info } = useToast()

const text = computed(() => yearReview.value?.share || {})
const commonText = computed(() => common.value || {})
const isUser = computed(() => props.scope !== 'SYSTEM')

const origin = useRequestURL().origin

const share = ref(null)
const items = ref([])
const creating = ref(false)
const listPending = ref(false)
const createError = ref('')
const statusText = ref('')
const hideIdentity = ref(false)
const size = ref('tall')
const revokeTarget = ref(null)
const urlInput = ref(null)

// 会话编号：关闭或重开后，迟到的响应直接丢弃，避免旧链接覆盖新链接
let session = 0

const cardUrl = computed(() => {
  const token = share.value?.token
  if (!token) return ''
  const base = `/api/year-review/share/${token}/card.png`
  return size.value === 'square' ? `${base}?size=square` : base
})
const cardAbsoluteUrl = computed(() => (cardUrl.value ? `${origin}${cardUrl.value}` : ''))

const scopeLabel = (scope) => (scope === 'SYSTEM' ? text.value.scopeSystem : text.value.scopeUser)

// 列表与本次生成结果合并：并行拉取的列表可能晚于生成返回，避免把刚生成的那条覆盖掉
const allItems = computed(() => {
  const current = share.value
  if (!current || items.value.some((row) => row.id === current.id)) return items.value
  return [current, ...items.value]
})

const reset = () => {
  session += 1
  share.value = null
  items.value = []
  creating.value = false
  listPending.value = false
  createError.value = ''
  statusText.value = ''
  hideIdentity.value = false
  size.value = 'tall'
  revokeTarget.value = null
}

const loadList = async () => {
  const current = session
  listPending.value = true
  try {
    const response = await $fetch('/api/year-review/share')
    if (current !== session) return
    items.value = response?.data?.items ?? []
  } catch (err) {
    if (current !== session) return
    toastError(localize(err))
  } finally {
    if (current === session) listPending.value = false
  }
}

const create = async () => {
  const current = session
  creating.value = true
  createError.value = ''
  try {
    const response = await $fetch('/api/year-review/share', {
      method: 'POST',
      body: { scope: props.scope, year: props.year, hideIdentity: hideIdentity.value }
    })
    if (current !== session) return
    const item = response?.data ?? response
    share.value = item
    statusText.value = text.value.created
    emit('created', item)
  } catch (err) {
    if (current !== session) return
    share.value = null
    createError.value = localize(err)
    toastError(createError.value)
  } finally {
    if (current === session) creating.value = false
  }
}

// 切换后按新设置重新生成并替换链接；旧链接保留在列表里，由用户自行撤销
const onHideIdentityChange = async (event) => {
  hideIdentity.value = Boolean(event.target?.checked)
  await create()
  await loadList()
}

const copyText = async (value) => {
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    statusText.value = text.value.copied
    success(text.value.copied)
  } catch {
    statusText.value = text.value.copyFailed
    toastError(text.value.copyFailed)
    urlInput.value?.select()
  }
}

const selectUrl = (event) => event.target?.select()

const confirmRevoke = async () => {
  const target = revokeTarget.value
  if (!target) return
  revokeTarget.value = null
  try {
    await $fetch(`/api/year-review/share/${target.id}`, { method: 'DELETE' })
    if (share.value?.id === target.id) {
      share.value = null
      statusText.value = ''
      info(text.value.revokedCurrent)
    }
    await loadList()
  } catch (err) {
    toastError(localize(err))
  }
}

const close = () => {
  reset()
  emit('close')
}

const onKeyDown = (event) => {
  // 撤销确认框打开时，Escape 交给确认框自己处理
  if (event.key === 'Escape' && props.open && !revokeTarget.value) close()
}

const start = () => {
  reset()
  void Promise.all([loadList(), create()])
}

watch(
  () => props.open,
  (open) => {
    if (!import.meta.client) return
    if (open) {
      window.addEventListener('keydown', onKeyDown)
      start()
      return
    }
    window.removeEventListener('keydown', onKeyDown)
    reset()
  }
)

onMounted(() => {
  if (props.open) start()
})

onUnmounted(() => {
  if (import.meta.client) window.removeEventListener('keydown', onKeyDown)
})
</script>
