<template>
  <YrPage
    :active="active"
    bg="linear-gradient(165deg,#a78bfa 0%,#c084fc 48%,#f472b6 100%)"
    ink="#ffffff"
    body-class="yr-cover"
  >
    <template #background>
      <div class="yr-layer yr-layer--soft" />
      <div class="yr-layer yr-layer--rays" style="--ray-y: 34%" />
      <svg class="yr-ribbon" viewBox="0 0 390 844" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M-20 620 C 90 560 160 700 280 640 S 420 560 430 620 L 430 900 L -20 900Z"
          fill="#ffffff"
          opacity="0.5"
        />
        <path
          d="M-20 700 C 100 660 200 780 300 720 S 420 680 430 720 L 430 900 L -20 900Z"
          fill="#ffffff"
          opacity="0.38"
        />
      </svg>
    </template>

    <div class="yr-cover__halo" />
    <p class="yr-cover__eyebrow">{{ text.eyebrow }}</p>
    <YrAvatar class="yr-cover__ava" :cover="data.user.avatar || ''" :alt="data.user.name" />
    <p class="yr-cover__who">{{ data.user.name }}</p>
    <h1 class="yr-cover__big">{{ text.title(data.year) }}</h1>
    <span class="yr-cover__kw">{{ text.keyword(word) }}</span>

    <template #overlay>
      <button type="button" class="yr-close" :aria-label="closeLabel" @click="emit('home')">
        <Icon name="x" :size="16" />
      </button>
      <svg class="yr-kid" width="64" height="64" viewBox="0 0 60 60" fill="currentColor" aria-hidden="true">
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
import YrAvatar from '~/components/year-review/YrAvatar.vue'
import YrPage from '~/components/year-review/YrPage.vue'
import { useLocale } from '~/utils/locale'

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.cover || {})
const closeLabel = computed(() => common.value?.close || '关闭')
// 年度关键词取投稿最多的时段
const word = computed(() => yearReview.value?.periods?.[props.data.keyword?.periodKey]?.word || '')
const emit = defineEmits(['home'])

</script>
