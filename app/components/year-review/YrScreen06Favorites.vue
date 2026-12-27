<template>
  <YrPage
    :active="active"
    bg="linear-gradient(180deg,#1a1f5c 0%,#1e1b4b 60%,#0f1035 100%)"
    ink="#ffffff"
  >
    <template #background>
      <div class="yr-cascade">
        <YrCover v-for="(cover, index) in cascadeCovers" :key="index" :cover="cover" alt="" />
      </div>
    </template>

    <p class="yr-tip">
      <b>{{ text.title(data.year) }}</b>
      <small>{{ text.tip }}</small>
    </p>

    <div class="yr-dlist">
      <div
        v-for="(song, index) in songs"
        :key="`${song.title}-${song.artist}`"
        class="yr-dlist__row"
      >
        <span class="yr-dlist__rank">#{{ index + 1 }}</span>
        <YrCover
          class="yr-dlist__art"
          :cover="song.cover || ''"
          variant="yr-art--r"
          :alt="song.title"
        />
        <div class="yr-dlist__main">
          <div class="yr-dlist__t">{{ song.title }}</div>
          <div class="yr-dlist__a">{{ song.artist }}</div>
        </div>
        <span class="yr-dlist__n">{{ formatCount(song.votes) }} {{ text.votesUnit }}</span>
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

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.favorites || {})
const closeLabel = computed(() => common.value?.close || '关闭')

const songs = computed(() => props.data.topSongs.slice(0, 8))

// 右侧瀑布 4 张，间隔取样避免与左侧列表同图
const cascadeCovers = computed(() => {
  const list = [
    ...props.data.topSongs.map((item) => item.cover),
    ...props.data.topArtists.map((item) => item.cover)
  ].filter(Boolean)
  if (!list.length) return []
  return Array.from({ length: 4 }, (_, index) => list[(index * 2 + 1) % list.length])
})
const emit = defineEmits(['home'])

</script>
