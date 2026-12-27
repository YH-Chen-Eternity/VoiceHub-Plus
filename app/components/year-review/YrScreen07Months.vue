<template>
  <YrPage
    :active="active"
    bg="linear-gradient(180deg,#e8eefb 0%,#dbeafe 100%)"
    ink="#1f2430"
    hl="#2563eb"
  >
    <template #background>
      <svg class="yr-ribbon" viewBox="0 0 390 844" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M-20 760 C 80 700 180 820 290 760 S 420 700 430 760 L 430 900 L -20 900Z"
          fill="#bfdbfe"
          opacity="0.5"
        />
      </svg>
    </template>

    <p class="yr-tip">
      <b>{{ text.title(data.year) }}</b>
      <small>{{ text.tip }}</small>
    </p>

    <div class="yr-scatter">
      <div v-for="(value, index) in data.months" :key="index" class="yr-srow">
        <span class="yr-srow__m">{{ monthLabel(index + 1) }}</span>
        <div class="yr-srow__track">
          <div v-if="value > 0" class="yr-srow__pin" :style="{ left: `${pinLeft(value)}%` }">
            <YrAvatar :cover="monthCover(index)" :alt="data.monthArtists[index]" />
            <span>{{ data.monthArtists[index] }}</span>
          </div>
        </div>
        <span class="yr-srow__val">{{ formatCount(value) }} {{ text.unit }}</span>
      </div>
    </div>

    <div class="yr-right" style="margin-top: 8px">
      <p class="yr-h1 yr-h1--xl"><span class="yr-hl">{{ text.peakLine(peakMonth) }}</span></p>
      <p class="yr-h1 yr-h1--sm">{{ text.peakDesc }}</p>
      <p class="yr-tiny">{{ text.peakNote }}</p>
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

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.months || {})
const closeLabel = computed(() => common.value?.close || '关闭')
const monthLabel = (month) => yearReview.value?.activeMonth?.(month) ?? month

const max = computed(() => Math.max(0, ...props.data.months))
const peakMonth = computed(() => props.data.months.indexOf(max.value) + 1)

// 轨道右端留给歌手名，定位按最大值归一到 68%
const pinLeft = (value) => (max.value ? (value / max.value) * 68 : 0)

// 每月歌手封面：接口未给，取年度歌手同名封面，找不到用年度歌曲兜底
const monthCover = (index) => {
  const name = props.data.monthArtists[index]
  const hit = name && props.data.topArtists.find((artist) => artist.name === name)
  if (hit?.cover) return hit.cover
  const songs = props.data.topSongs
  return songs.length ? songs[index % songs.length].cover || '' : ''
}
const emit = defineEmits(['home'])

</script>
