<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="opacity-0 scale-95"
      enter-to-class="opacity-100 scale-100"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="opacity-100 scale-100"
      leave-to-class="opacity-0 scale-95"
    >
      <div
        v-if="open"
        class="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-bg-primary-80 backdrop-blur-sm"
        @click.self="dismiss"
      >
        <div
          class="relative w-full max-w-[340px] overflow-hidden rounded-3xl border border-border-secondary shadow-2xl"
          role="dialog"
          aria-modal="true"
          :aria-label="text.title"
        >
          <!-- 封面区：沿用年度报告封面屏的版式 -->
          <div
            class="relative flex flex-col items-center px-6 pt-9 pb-8 text-center text-white"
            style="background: linear-gradient(165deg, #a78bfa 0%, #c084fc 48%, #f472b6 100%)"
          >
            <div class="yr-layer yr-layer--soft" />
            <div class="yr-layer yr-layer--rays" style="--ray-y: 34%" />

            <button
              type="button"
              class="absolute top-3 right-3 z-20 flex h-8 w-8 items-center justify-center rounded-full bg-black/20 text-white transition-all hover:bg-black/30"
              :aria-label="text.close"
              @click="dismiss"
            >
              <Icon name="x" :size="16" />
            </button>

            <div class="relative z-10 flex flex-col items-center">
              <p class="yr-cover__eyebrow mb-3">{{ text.eyebrow }}</p>
              <YrAvatar
                class="mb-3 h-16 w-16 ring-2 ring-white/60"
                :cover="avatar"
                :alt="userName"
              />
              <p v-if="userName" class="mb-1 text-sm font-bold">{{ userName }}</p>
              <h3 class="yr-cover__big text-[30px]">{{ text.headline(year) }}</h3>
              <span class="yr-cover__kw mt-3">{{ text.badge(year) }}</span>
            </div>
          </div>

          <!-- 操作区 -->
          <div class="bg-bg-secondary p-5">
            <p class="mb-4 text-center text-xs leading-relaxed text-text-tertiary">
              {{ text.desc(year) }}
            </p>
            <button
              type="button"
              class="mb-2.5 w-full rounded-2xl bg-bg-tertiary px-4 py-3 text-xs font-black tracking-wider text-text-primary transition-all hover:bg-bg-quaternary"
              @click="go"
            >
              {{ text.open }}
            </button>
            <button
              type="button"
              class="w-full rounded-2xl px-4 py-2 text-[11px] font-bold text-text-tertiary transition-all hover:text-text-primary"
              @click="dismiss"
            >
              {{ text.later }}
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { computed } from 'vue'
import Icon from '~/components/UI/Icon.vue'
import YrAvatar from '~/components/year-review/YrAvatar.vue'
import { useLocale } from '~/utils/locale'

import '~/assets/css/year-review.css'

const props = defineProps({
  open: { type: Boolean, default: false },
  // 报告年份：12 月为当年，1 月为上一年
  year: { type: Number, default: 0 },
  userName: { type: String, default: '' },
  avatar: { type: String, default: '' }
})

const emit = defineEmits(['go', 'dismiss'])

const { yearReview } = useLocale()
const text = computed(() => yearReview.value?.entry || {})

const go = () => emit('go')
const dismiss = () => emit('dismiss')
</script>
