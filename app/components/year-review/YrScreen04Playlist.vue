<template>
  <YrPage
    :active="active"
    bg="linear-gradient(180deg,#34d399 0%,#10b981 40%,#0d9488 100%)"
    ink="#ffffff"
  >
    <p class="yr-tip"><small>{{ text.tip }}</small></p>
    <h1 class="yr-h1">{{ text.title(data.year) }}</h1>

    <div class="yr-rows">
      <div
        v-for="(song, index) in data.topSongs"
        :key="`${song.title}-${song.artist}`"
        class="yr-row"
        :style="{ background: rowBackgrounds[index % rowBackgrounds.length] }"
      >
        <span class="yr-row__rank">#{{ index + 1 }}</span>
        <YrCover
          class="yr-row__art"
          :cover="song.cover || ''"
          variant="yr-art--r"
          :alt="song.title"
        />
        <div class="yr-row__main">
          <div class="yr-row__t">{{ song.title }}</div>
          <div class="yr-row__a">{{ song.artist }}</div>
        </div>
        <span class="yr-row__n">{{ formatCount(song.votes) }} {{ text.votesUnit }}</span>
      </div>
    </div>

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
import YrCover from '~/components/year-review/YrCover.vue'
import YrPage from '~/components/year-review/YrPage.vue'
import { useLocale } from '~/utils/locale'
import { formatCount } from '~/utils/year-review'

defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.playlist || {})
const closeLabel = computed(() => common.value?.close || '关闭')

// 行底色为年度报告设计色，按名次循环
const rowBackgrounds = [
  'linear-gradient(90deg,#34d399,#10b981)',
  'linear-gradient(90deg,#2dd4bf,#0d9488)',
  'linear-gradient(90deg,#60a5fa,#3b82f6)',
  'linear-gradient(90deg,#818cf8,#6366f1)',
  'linear-gradient(90deg,#fbbf24,#d97706)',
  'linear-gradient(90deg,#f472b6,#db2777)',
  'linear-gradient(90deg,#a78bfa,#7c3aed)',
  'linear-gradient(90deg,#fb923c,#ea580c)',
  'linear-gradient(90deg,#4ade80,#16a34a)',
  'linear-gradient(90deg,#38bdf8,#0284c7)'
]
const emit = defineEmits(['home'])

</script>
