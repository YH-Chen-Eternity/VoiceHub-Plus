<template>
  <YrPage
    :active="active"
    bg="linear-gradient(160deg,#fbcfe8 0%,#d8b4fe 48%,#a5b4fc 100%)"
    ink="#ffffff"
    body-class="yr-cover"
  >
    <template #background>
      <div class="yr-layer yr-layer--pillars" />
    </template>

    <p class="yr-tip">
      <b>{{ text.title(data.year) }}</b>
      <small>{{ text.subtitle }}</small>
    </p>
    <span class="yr-side-note yr-side-note--l">{{ period.label }}</span>
    <span class="yr-side-note yr-side-note--r">{{ text.sideNoteDays(formatCount(data.activity.days)) }}</span>
    <p class="yr-mega">{{ period.word }}</p>
    <p class="yr-mega-n">
      {{ formatCount(data.keyword.count) }}<small>{{ text.unit }}</small>
    </p>

    <template #overlay>
      <button type="button" class="yr-close" :aria-label="closeLabel" @click="emit('home')">
        <Icon name="x" :size="16" />
      </button>
      <svg class="yr-kid" width="52" height="52" viewBox="0 0 60 60" fill="currentColor" aria-hidden="true">
        <circle cx="30" cy="12" r="6" />
        <path d="M30 20 C24 20 22 26 22 32 L22 42 L27 42 L27 56 L33 56 L33 42 L38 42 L38 32 C38 26 36 20 30 20Z" />
        <path d="M22 26 L12 32 L14 36 L22 32Z" />
        <path d="M38 26 L48 20 L50 24 L38 32Z" />
      </svg>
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
import { formatCount } from '~/utils/year-review'

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.keyword || {})
const closeLabel = computed(() => common.value?.close || '关闭')
const period = computed(
  () => yearReview.value?.periods?.[props.data.keyword?.periodKey] || { word: '', label: '' }
)
const emit = defineEmits(['home'])

</script>
