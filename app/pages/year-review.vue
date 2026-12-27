<template>
  <div class="yr-root">
    <Head>
      <Title>{{ text.pageTitle }}</Title>
      <Meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
    </Head>

    <!-- 加载态 -->
    <div v-if="pending" class="yr-state">
      <AppSpinner :size="40" />
      <p class="yr-state__desc">{{ text.loading }}</p>
    </div>

    <!-- 错误态 -->
    <div v-else-if="errorMessage" class="yr-state">
      <h2 class="yr-state__title">{{ text.errorTitle }}</h2>
      <p class="yr-state__desc">{{ errorMessage }}</p>
      <button class="yr-state__btn" @click="reload">{{ text.retry }}</button>
    </div>

    <!-- 空态 -->
    <div v-else-if="isEmpty || !data" class="yr-state">
      <h2 class="yr-state__title">{{ text.emptyTitle }}</h2>
      <p class="yr-state__desc">{{ text.emptyDesc }}</p>
      <div v-if="years.length > 1" class="yr-years yr-years--static">
        <button
          v-for="item in years"
          :key="item"
          :class="{ 'is-on': item === year }"
          @click="switchYear(item)"
        >
          {{ item }}
        </button>
      </div>
      <NuxtLink to="/" class="yr-state__btn">{{ text.goRequest }}</NuxtLink>
    </div>

    <!-- 报告主体 -->
    <div
      v-else
      class="yr-pages"
      @wheel.passive="onWheel"
      @touchstart.passive="onTouchStart"
      @touchend.passive="onTouchEnd"
    >
      <component
        :is="screen.component"
        v-for="screen in mountedScreens"
        :key="screen.id"
        :data="data"
        :active="activeIndex === screen.index"
        @share="openShare"
        @home="goHome"
      />

      <div class="yr-pager">
        <button
          v-for="screen in screens"
          :key="screen.id"
          :class="{ 'is-on': index === screen.index }"
          :aria-label="`${screen.index + 1}`"
          @click="goTo(screen.index)"
        />
      </div>

      <div v-if="years.length > 1" class="yr-years">
        <button
          v-for="item in years"
          :key="item"
          :class="{ 'is-on': item === year }"
          @click="switchYear(item)"
        >
          {{ item }}
        </button>
      </div>
    </div>

    <YrShareDialog
      :open="shareOpen"
      scope="USER"
      :year="year || 0"
      @close="shareOpen = false"
    />
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import YrShareDialog from '~/components/year-review/YrShareDialog.vue'
import YrScreen01Cover from '~/components/year-review/YrScreen01Cover.vue'
import YrScreen02Totals from '~/components/year-review/YrScreen02Totals.vue'
import YrScreen03Artists from '~/components/year-review/YrScreen03Artists.vue'
import YrScreen04Playlist from '~/components/year-review/YrScreen04Playlist.vue'
import YrScreen05Song from '~/components/year-review/YrScreen05Song.vue'
import YrScreen06Favorites from '~/components/year-review/YrScreen06Favorites.vue'
import YrScreen07Months from '~/components/year-review/YrScreen07Months.vue'
import YrScreen08LateNight from '~/components/year-review/YrScreen08LateNight.vue'
import YrScreen09Wait from '~/components/year-review/YrScreen09Wait.vue'
import YrScreen10Calendar from '~/components/year-review/YrScreen10Calendar.vue'
import YrScreen11Seasons from '~/components/year-review/YrScreen11Seasons.vue'
import YrScreen12Weather from '~/components/year-review/YrScreen12Weather.vue'
import YrScreen13Keyword from '~/components/year-review/YrScreen13Keyword.vue'
import YrScreen14Soul from '~/components/year-review/YrScreen14Soul.vue'
import YrScreen15Outro from '~/components/year-review/YrScreen15Outro.vue'
import { useYearReview } from '~/composables/useYearReview'
import { useLocale } from '~/utils/locale'

import '~/assets/css/year-review.css'

const { yearReview } = useLocale()
const text = computed(() => yearReview.value || {})

const { year, data, pending, errorMessage, years, isEmpty, load, switchYear } =
  useYearReview('/api/user/year-review')

const index = ref(0)
// is-active 单独一个状态：目标屏挂载并完成首帧绘制后再点亮，CSS 过渡才会播放
const activeIndex = ref(0)
const shareOpen = ref(false)
let animating = false
let touchY = 0
let wheelTimer = null

// 数据为空的屏不进列表，避免翻到空白页
const screens = computed(() => {
  if (!data.value) return []
  const list = [
    { id: 'cover', component: YrScreen01Cover },
    { id: 'totals', component: YrScreen02Totals },
    { id: 'artists', component: YrScreen03Artists, need: (d) => d.topArtists.length > 0 },
    { id: 'playlist', component: YrScreen04Playlist, need: (d) => d.topSongs.length > 0 },
    { id: 'song', component: YrScreen05Song, need: (d) => d.topSongs.length > 0 },
    { id: 'favorites', component: YrScreen06Favorites, need: (d) => d.topSongs.length > 1 },
    { id: 'months', component: YrScreen07Months, need: (d) => d.months.some((v) => v > 0) },
    { id: 'lateNight', component: YrScreen08LateNight, need: (d) => Boolean(d.lateNight) },
    { id: 'wait', component: YrScreen09Wait, need: (d) => Boolean(d.wait) },
    { id: 'calendar', component: YrScreen10Calendar },
    { id: 'seasons', component: YrScreen11Seasons, need: (d) => d.seasons.length > 0 },
    { id: 'weather', component: YrScreen12Weather, need: (d) => d.platforms.length > 0 },
    { id: 'keyword', component: YrScreen13Keyword },
    { id: 'soul', component: YrScreen14Soul },
    { id: 'outro', component: YrScreen15Outro }
  ]
  return list
    .filter((screen) => !screen.need || screen.need(data.value))
    .map((screen, i) => ({ ...screen, index: i }))
})

// 只挂载当前屏与相邻屏：15 屏全量渲染 SVG 滤镜与封面会拖死浏览器
const mountedScreens = computed(() =>
  screens.value.filter((screen) => Math.abs(screen.index - index.value) <= 1)
)

const goTo = (target) => {
  if (animating) return
  const next = Math.max(0, Math.min(screens.value.length - 1, target))
  if (next === index.value) return
  animating = true
  index.value = next
  // 目标屏挂载后跨两帧再给 is-active：首帧先绘制 opacity:0，过渡才会播放
  nextTick(() => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        activeIndex.value = next
      })
    })
  })
  setTimeout(() => {
    animating = false
  }, 520)
}

const step = (delta) => goTo(index.value + delta)

const onWheel = (event) => {
  if (Math.abs(event.deltaY) < 18 || animating) return
  if (wheelTimer) clearTimeout(wheelTimer)
  wheelTimer = setTimeout(() => step(event.deltaY > 0 ? 1 : -1), 60)
}

const onTouchStart = (event) => {
  touchY = event.touches[0].clientY
}

const onTouchEnd = (event) => {
  const diff = touchY - event.changedTouches[0].clientY
  if (Math.abs(diff) > 46) step(diff > 0 ? 1 : -1)
}

const onKeyDown = (event) => {
  if (shareOpen.value) return
  if (event.key === 'ArrowDown' || event.key === ' ' || event.key === 'PageDown') {
    event.preventDefault()
    step(1)
  } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault()
    step(-1)
  }
}

const reload = () => load(year.value || undefined)
const openShare = () => {
  shareOpen.value = true
}
const goHome = () => navigateTo('/')

watch(year, () => {
  index.value = 0
  activeIndex.value = 0
})

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeyDown)
  if (wheelTimer) clearTimeout(wheelTimer)
})

// 深链 ?year=：首页入口弹窗与外部分享都用它定位年份，越界时回落当前年
const route = useRoute()
const queryYear = Number.parseInt(String(route.query.year ?? ''), 10)
await load(Number.isInteger(queryYear) ? queryYear : undefined)
</script>
