<template>
  <YrPage v-if="song" :active="active" bg="#0f766e" ink="#ffffff" hl="#fde047" body-class="yr-center">
    <template #background>
      <div class="yr-blur-wall">
        <YrCover v-for="(cover, index) in wallCovers" :key="index" :cover="cover" alt="" />
      </div>
      <div class="yr-dim" />
    </template>

    <p class="yr-tip" style="margin-top: auto"><b>{{ text.title(data.year) }}</b></p>
    <div class="yr-hero-cover">
      <YrCover :cover="song.cover || ''" size="large" variant="yr-art--r2" :alt="song.title" />
    </div>
    <h1 class="yr-h1">{{ song.title }}</h1>
    <p class="yr-lede">{{ song.artist }}</p>
    <p class="yr-lede"><span class="yr-hl">{{ text.votesLine(formatCount(song.votes)) }}</span></p>
    <p class="yr-lede" style="margin-bottom: auto">{{ text.playedLine(song.played) }}</p>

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

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.song || {})
const closeLabel = computed(() => common.value?.close || '关闭')

const song = computed(() => props.data.topSongs[0] || null)

// 模糊墙取 6 张真实封面，间隔取样避免相邻重复
const wallCovers = computed(() => {
  const list = [
    ...props.data.topSongs.map((item) => item.cover),
    ...props.data.topArtists.map((item) => item.cover)
  ].filter(Boolean)
  if (!list.length) return []
  return Array.from({ length: 6 }, (_, index) => list[(index * 3) % list.length])
})
const emit = defineEmits(['home'])

</script>
