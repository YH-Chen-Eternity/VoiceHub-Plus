<template>
  <YrPage
    :active="active"
    bg="linear-gradient(165deg,#a78bfa 0%,#c084fc 48%,#f472b6 100%)"
    ink="#ffffff"
    body-class="yr-outro"
  >
    <template #background>
      <div class="yr-layer yr-layer--soft" />
      <div class="yr-layer yr-layer--rays" style="--ray-y: 46%" />
    </template>

    <p class="yr-tiny" style="letter-spacing: 0.34em; margin: 0 0 14px">{{ text.label }}</p>
    <p class="yr-outro__next">{{ text.nextYear(Number(data.year) + 1) }}</p>
    <p class="yr-lede">{{ text.wish }}</p>
    <button class="yr-btn-main" data-act="share" @click="emit('share')">{{ text.share }}</button>
    <button class="yr-btn-sub" data-act="home" @click="emit('home')">{{ text.home }}</button>
    <p class="yr-tiny">{{ text.note }}</p>

    <template #overlay>
      <button type="button" class="yr-close" :aria-label="closeLabel" @click="emit('home')">
        <Icon name="x" :size="16" />
      </button>
      <svg
        class="yr-up"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 15l6-6 6 6" />
      </svg>
    </template>
  </YrPage>
</template>

<script setup>
import { computed } from 'vue'
import Icon from '~/components/UI/Icon.vue'
import YrPage from '~/components/year-review/YrPage.vue'
import { useLocale } from '~/utils/locale'

defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const emit = defineEmits(['share', 'home'])

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.outro || {})
const closeLabel = computed(() => common.value?.close || '关闭')
</script>
