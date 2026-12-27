<template>
  <YrPage :active="active" bg="#7c3aed" ink="#ffffff" hl2="#f0abfc" body-class="yr-center">
    <template #background>
      <div class="yr-mosaic">
        <YrAvatar v-for="(cover, index) in mosaicCovers" :key="index" :cover="cover" alt="" />
      </div>
      <div class="yr-mosaic__fade" />
    </template>

    <div class="yr-soul__panel">
      <p class="yr-tiny">{{ text.genreShare(genreShareText(data.soul.genres)) }}</p>
      <p class="yr-tiny">{{ text.basedOn }}</p>
      <h1 v-if="data.soul.genre" class="yr-h1">{{ text.title(data.soul.genre) }}</h1>
      <h1 v-else class="yr-h1">{{ text.noGenre }}</h1>
      <template v-if="data.soul.genre">
        <p class="yr-lede">{{ text.genreDesc(formatCount(data.soul.genreCount)) }}</p>
        <p v-if="data.soul.topArtist" class="yr-lede">
          {{ text.artistLine(data.soul.topArtist, trait.trait) }}
        </p>
        <p class="yr-lede">{{ text.futureLine }}</p>
        <p class="yr-lede"><span class="yr-hl2">{{ trait.future }}</span></p>
      </template>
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
import { formatCount, genreShareText, soulTraitKey } from '~/utils/year-review'

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.soul || {})
const closeLabel = computed(() => common.value?.close || '关闭')

const trait = computed(() => {
  const traits = yearReview.value?.soulTraits || {}
  const key = soulTraitKey(props.data.soul.genre, traits)
  return traits[key] || traits.other || { trait: '', future: '' }
})

// 55 格 = 5 列 × 11 行；封面不足时循环填充
const mosaicCovers = computed(() => {
  const pool = [
    ...props.data.topSongs.map((item) => item.cover),
    ...props.data.topArtists.map((item) => item.cover)
  ].filter(Boolean)
  if (!pool.length) return new Array(55).fill('')
  return Array.from({ length: 55 }, (_, index) => pool[index % pool.length])
})
const emit = defineEmits(['home'])

</script>
