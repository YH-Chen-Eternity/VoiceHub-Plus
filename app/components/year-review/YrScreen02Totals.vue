<template>
  <YrPage
    :active="active"
    bg="linear-gradient(165deg,#fda4af 0%,#fb7185 50%,#fb923c 100%)"
    ink="#ffffff"
    hl="#fffbeb"
    body-class="yr-center"
  >
    <template #background>
      <div class="yr-layer yr-layer--soft" />
      <svg class="yr-ribbon" viewBox="0 0 390 844" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M-20 120 C 120 60 200 220 320 150 S 420 100 430 160 L 430 -20 L -20 -20Z"
          fill="#ffffff"
          opacity="0.5"
        />
      </svg>
    </template>

    <p class="yr-lede" style="margin-top: auto">{{ text.intro }}</p>
    <h1 class="yr-h1 yr-h1--xl">
      <span class="yr-hl">{{ formatCount(data.totals.requests) }}</span>
      {{ text.unitSongs }}
    </h1>
    <h1 class="yr-h1 yr-h1--xl">
      <span class="yr-hl">{{ text.playedLine(formatCount(data.totals.played)) }}</span>
    </h1>
    <p class="yr-lede" style="margin-bottom: auto">
      {{ text.votesLine(formatCount(data.totals.votes), formatCount(data.totals.likesReceived)) }}
    </p>

    <template #overlay>
      <button type="button" class="yr-close" :aria-label="closeLabel" @click="emit('home')">
        <Icon name="x" :size="16" />
      </button>
      <svg class="yr-kid" width="60" height="60" viewBox="0 0 60 60" fill="currentColor" aria-hidden="true">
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

defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.totals || {})
const closeLabel = computed(() => common.value?.close || '关闭')
const emit = defineEmits(['home'])

</script>
