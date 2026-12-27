<template>
  <YrPage :active="active" bg="#fdf6e3" ink="#1f2430">
    <p class="yr-tip"><small>{{ text.tip }}</small></p>
    <h1 class="yr-h1 yr-h1--sm">{{ text.title(data.year) }}</h1>

    <div class="yr-bands">
      <div
        v-for="(artist, index) in data.topArtists"
        :key="artist.name"
        class="yr-band"
        :style="{ background: bandBackgrounds[index % bandBackgrounds.length] }"
      >
        <span class="yr-band__rank">#{{ index + 1 }}</span>
        <div class="yr-band__ava">
          <YrAvatar :cover="artist.cover || ''" :alt="artist.name" />
        </div>
        <span class="yr-band__name">{{ artist.name }}</span>
        <span v-if="artist.tag" class="yr-band__tag">{{ tagLabel(artist.tag) }}</span>
        <span class="yr-band__count">
          {{ formatCount(artist.count) }}
          <small>{{ text.unit }}</small>
        </span>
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
import YrAvatar from '~/components/year-review/YrAvatar.vue'
import YrPage from '~/components/year-review/YrPage.vue'
import { useLocale } from '~/utils/locale'
import { formatCount } from '~/utils/year-review'

defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.artists || {})
const closeLabel = computed(() => common.value?.close || '关闭')

// 色带配色为年度报告设计色，按名次循环
const bandBackgrounds = [
  'linear-gradient(180deg,#8b5cf6,#c4b5fd)',
  'linear-gradient(180deg,#3b82f6,#93c5fd)',
  'linear-gradient(180deg,#10b981,#6ee7b7)',
  'linear-gradient(180deg,#f97316,#fdba74)',
  'linear-gradient(180deg,#ec4899,#f9a8d4)',
  'linear-gradient(180deg,#6366f1,#a5b4fc)',
  'linear-gradient(180deg,#14b8a6,#5eead4)',
  'linear-gradient(180deg,#f59e0b,#fcd34d)',
  'linear-gradient(180deg,#a855f7,#d8b4fe)',
  'linear-gradient(180deg,#0ea5e9,#7dd3fc)'
]

const tagLabel = (tag) => {
  if (tag === 'top') return text.value.tagTop
  if (tag === 'new') return text.value.tagNew
  if (tag === 'fading') return text.value.tagFading
  return ''
}
const emit = defineEmits(['home'])

</script>
