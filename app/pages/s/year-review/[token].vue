<template>
  <div class="yr-public relative">
    <!-- 加载态 -->
    <div v-if="pending" class="relative min-h-[70vh]">
      <div class="yr-state">
        <AppSpinner :size="40" />
      </div>
    </div>

    <!-- 错误态：token 无效、已撤销或已过期 -->
    <div v-else-if="errorText" class="relative min-h-[70vh]">
      <div class="yr-state">
        <h2 class="yr-state__title">{{ text.publicErrorTitle }}</h2>
        <p class="yr-state__desc">{{ errorText }}</p>
      </div>
    </div>

    <div v-else-if="share" class="yr-public__card">
      <!-- 个人报告：只出摘要卡与卡片图 -->
      <template v-if="isUser">
        <p class="yr-tiny yr-center">{{ payload.siteTitle }}</p>
        <h1 class="yr-h1 yr-h1--xl yr-center">{{ coverTitle }}</h1>

        <template v-if="userName">
          <div class="yr-share__row justify-center">
            <YrAvatar class="yr-cover__ava" :cover="payload.user.avatar || ''" :alt="userName" />
          </div>
          <p class="yr-cover__who yr-center">{{ userName }}</p>
        </template>

        <div class="yr-tiles">
          <div v-for="tile in personalTiles" :key="tile.key" class="yr-tile">
            <b>{{ tile.value }}</b>
            <span>{{ tile.label }}</span>
          </div>
        </div>

        <section v-if="topArtistName || topPlatformText" class="yr-blk">
          <div v-if="topArtistName" class="yr-blk__head">
            <h2>{{ cardText.topArtist }}</h2>
            <span>{{ topArtistName }}</span>
          </div>
          <div v-if="topPlatformText" class="yr-blk__head">
            <h2>{{ cardText.topPlatform }}</h2>
            <span>{{ topPlatformText }}</span>
          </div>
        </section>
      </template>

      <!-- 系统报告：头图 + KPI + Top 5 -->
      <div v-else class="yr-system">
        <section class="yr-system__mast">
          <p class="yr-system__eyebrow">{{ payload.siteTitle }}</p>
          <h1>{{ sysText('title', '', payload.year) }}</h1>
          <p>{{ systemSummary }}</p>
        </section>

        <div class="yr-kpi-row">
          <div v-for="kpi in kpis" :key="kpi.key" class="yr-kpi">
            <div class="yr-kpi__label">{{ kpi.label }}</div>
            <div class="yr-kpi__value">{{ kpi.value }}</div>
            <div class="yr-kpi__delta">{{ kpi.delta }}</div>
          </div>
        </div>

        <section class="yr-blk">
          <div class="yr-blk__head">
            <h2>{{ sysText('blkTopSongs') }}</h2>
            <span>{{ sysText('blkTopSongsMeta') }}</span>
          </div>
          <table v-if="topSongs.length" class="yr-dtable">
            <thead>
              <tr>
                <th>{{ sysText('thSong') }}</th>
                <th>{{ sysText('thArtist') }}</th>
                <th class="num">{{ sysText('thVotes') }}</th>
                <th class="num">{{ sysText('thReplays') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(song, index) in topSongs" :key="index">
                <td>{{ song.title }}</td>
                <td>{{ song.artist }}</td>
                <td class="num">{{ formatCount(song.votes) }}</td>
                <td class="num">{{ formatCount(song.replays) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-else class="yr-foot-note">{{ sysText('noData') }}</p>
        </section>
      </div>

      <p class="yr-tiny yr-center">{{ text.preview }}</p>
      <div class="yr-share__preview">
        <img :src="cardSrc" :alt="text.preview" loading="lazy">
      </div>
      <p class="yr-tiny yr-center">{{ text.expiresAt(share.expiresAt) }}</p>

      <!-- 底部固定操作条 -->
      <div class="yr-public__bar">
        <a class="yr-share__btn inline-flex items-center gap-1.5" :href="cardSrc" download>
          <Download :size="14" />
          {{ text.saveImage }}
        </a>
        <button
          type="button"
          class="yr-share__btn inline-flex items-center gap-1.5"
          @click="copyLink"
        >
          <Copy :size="14" />
          {{ text.copyLink }}
        </button>
        <button
          v-if="isWeChat"
          type="button"
          class="yr-share__btn inline-flex items-center gap-1.5"
          @click="guideOpen = true"
        >
          <Share2 :size="14" />
          {{ text.shareAction }}
        </button>
      </div>

      <!-- 微信内引导：内置浏览器无法程序化分享，只能引导点右上角 -->
      <div v-if="guideOpen" class="yr-wechat" @click="guideOpen = false">
        <svg
          class="yr-wechat__arrow"
          width="56"
          height="56"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.4"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M7 17L17 7" />
          <path d="M8 7h9v9" />
        </svg>
        <div class="yr-wechat__tip">
          {{ text.wechatGuide }}
          <small>{{ text.wechatGuideSub }}</small>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { Copy, Download, Share2 } from '@lucide/vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import YrAvatar from '~/components/year-review/YrAvatar.vue'
import { useLocale } from '~/utils/locale'
import { useLocaleText, useServerErrors } from '~/composables/useLocaleText'
import { useToast } from '~/composables/useToast'
import { detectEmbeddedBrowser } from '~/utils/embedded-browser'
import { formatCount, platformLabel } from '~/utils/year-review'

import '~/assets/css/year-review.css'

// 公开页匿名可访问，不套主站 layout
definePageMeta({ layout: false })

const route = useRoute()
const token = encodeURIComponent(String(route.params.token || ''))
const origin = useRequestURL().origin

const { yearReview, admin, siteConfig, currentLocale } = useLocale()
const { localize } = useServerErrors()
const { success, error: toastError } = useToast()

const text = computed(() => yearReview.value?.share || {})
const cardText = computed(() => yearReview.value?.card || {})
const { t: sysText } = useLocaleText(computed(() => admin.value?.yearReview || {}))

const { data: response, pending, error } = await useFetch(`/api/year-review/share/${token}`)

const share = computed(() => response.value?.data ?? null)
const payload = computed(() => share.value?.payload ?? null)
const isUser = computed(() => share.value?.scope !== 'SYSTEM')
const errorText = computed(() => (error.value ? localize(error.value, text.value.expired) : ''))

const userName = computed(() => payload.value?.user?.name || '')
const coverTitle = computed(() => yearReview.value?.screens?.cover?.title?.(share.value?.year) || '')
const cardSrc = computed(() => share.value?.cardUrl || '')
const cardAbsolute = computed(() => (cardSrc.value ? `${origin}${cardSrc.value}` : ''))
const pageUrl = `${origin}/s/year-review/${token}`

const topArtistName = computed(() => payload.value?.topArtists?.[0]?.name || '')
const topPlatformText = computed(() => {
  const platform = payload.value?.platforms?.[0]
  if (!platform) return ''
  const name = platformLabel(platform.key, siteConfig.value, currentLocale.value)
  return `${name} ${platform.percent}%`
})

const personalTiles = computed(() => {
  const report = payload.value
  if (!report) return []
  return [
    { key: 'requests', label: yearReview.value?.requests, value: formatCount(report.totals.requests) },
    { key: 'played', label: yearReview.value?.played, value: formatCount(report.totals.played) },
    { key: 'votes', label: yearReview.value?.votes, value: formatCount(report.totals.votes) },
    { key: 'likes', label: cardText.value.likesReceived, value: formatCount(report.totals.likesReceived) },
    { key: 'days', label: cardText.value.activeDays, value: formatCount(report.activity.days) },
    { key: 'streak', label: cardText.value.longestStreak, value: formatCount(report.activity.streak) }
  ]
})

const rateText = (value) => `${formatCount(value)}%`
const signed = (value) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`

const changeText = (current, previous) => {
  if (previous === 0) return current === 0 ? sysText('deltaFlat') : sysText('deltaNew')
  return `${signed(((current - previous) / previous) * 100)}%`
}

const yoyText = (current, previous) => {
  if (previous === null || previous === undefined) return sysText('deltaNone')
  return sysText('deltaYoy', '', changeText(current, previous))
}

const kpis = computed(() => {
  const report = payload.value
  if (!report || isUser.value) return []
  const prev = report.prev
  const prevRate = prev && prev.requests > 0 ? (prev.played / prev.requests) * 100 : null
  return [
    { key: 'requests', label: sysText('kpiRequests'), value: formatCount(report.songs.total), delta: yoyText(report.songs.total, prev?.requests) },
    { key: 'played', label: sysText('kpiPlayed'), value: formatCount(report.songs.played), delta: yoyText(report.songs.played, prev?.played) },
    {
      key: 'playedRate',
      label: sysText('kpiPlayedRate'),
      value: rateText(report.songs.playedRate),
      delta: prevRate === null ? sysText('deltaNone') : sysText('deltaPt', '', signed(report.songs.playedRate - prevRate))
    },
    { key: 'newUsers', label: sysText('kpiNewUsers'), value: formatCount(report.users.newUsers), delta: yoyText(report.users.newUsers, prev?.newUsers) },
    { key: 'activeUsers', label: sysText('kpiActiveUsers'), value: formatCount(report.users.activeUsers), delta: sysText('deltaUntracked') },
    { key: 'totalVotes', label: sysText('kpiTotalVotes'), value: formatCount(report.votes.total), delta: yoyText(report.votes.total, prev?.votes) }
  ]
})

const systemSummary = computed(() => {
  const report = payload.value
  if (!report || isUser.value) return ''
  const parts = [
    sysText('summaryMain', '', formatCount(report.songs.total), formatCount(report.songs.played), rateText(report.songs.playedRate)),
    sysText('summaryUsers', '', formatCount(report.users.newUsers), formatCount(report.community.posts))
  ]
  if (report.songs.peakDay) {
    parts.push(
      sysText('summaryPeak', '', report.songs.peakDay.month, report.songs.peakDay.day, formatCount(report.songs.peakDay.value))
    )
  }
  return parts.join(sysText('summaryJoin'))
})

const topSongs = computed(() => (payload.value?.topSongs || []).slice(0, 5))

const ogTitle = computed(() => {
  if (!share.value) return text.value.publicErrorTitle || ''
  if (!isUser.value) return cardText.value.titleSystem?.(share.value.year) || ''
  return userName.value
    ? text.value.publicTitle?.(userName.value, share.value.year) || ''
    : text.value.publicTitleAnonymous?.(share.value.year) || ''
})

const ogDescription = computed(() => {
  const report = payload.value
  if (!report) return ''
  if (!isUser.value) {
    return (
      text.value.publicDescSystem?.(
        formatCount(report.songs.total),
        formatCount(report.songs.played),
        formatCount(report.users.newUsers)
      ) || ''
    )
  }
  return (
    text.value.publicDescPersonal?.(
      formatCount(report.totals.requests),
      formatCount(report.totals.played),
      formatCount(report.totals.votes)
    ) || ''
  )
})

// og:image 必须是绝对地址，微信抓取不认相对路径
useHead({
  title: ogTitle,
  meta: [
    { name: 'robots', content: 'noindex, nofollow' },
    { property: 'og:type', content: 'website' },
    { property: 'og:title', content: ogTitle },
    { property: 'og:description', content: ogDescription },
    { property: 'og:image', content: cardAbsolute },
    { property: 'og:url', content: pageUrl }
  ]
})

// 微信内置浏览器无法程序化分享，只能引导用户点右上角
const isWeChat = ref(false)
const guideOpen = ref(false)

onMounted(() => {
  isWeChat.value = detectEmbeddedBrowser().isWeChat
})

const copyLink = async () => {
  try {
    await navigator.clipboard.writeText(pageUrl)
    success(text.value.copied)
  } catch {
    toastError(text.value.copyFailed)
  }
}
</script>
