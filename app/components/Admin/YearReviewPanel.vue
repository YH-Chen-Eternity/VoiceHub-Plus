<!-- 系统年度报告后台面板：只渲染业务指标，文案全部走 admin.yearReview 词典 -->
<template>
  <div class="yr-system" :class="{ 'is-in': ready }">
    <!-- 加载态 -->
    <div v-if="pending" class="yr-state">
      <AppSpinner :size="40" />
      <p class="yr-state__desc">{{ t('loading') }}</p>
    </div>

    <!-- 错误态 -->
    <div v-else-if="errorMessage" class="yr-state">
      <h2 class="yr-state__title">{{ t('errorTitle') }}</h2>
      <p class="yr-state__desc">{{ errorMessage }}</p>
      <button type="button" class="yr-state__btn" @click="reload">{{ t('retry') }}</button>
    </div>

    <!-- 空态 -->
    <div v-else-if="isEmpty || !data" class="yr-state">
      <h2 class="yr-state__title">{{ t('emptyTitle') }}</h2>
      <p class="yr-state__desc">{{ t('emptyDesc') }}</p>
      <div v-if="years.length" class="yr-years">
        <button
          v-for="item in years"
          :key="item"
          type="button"
          :class="{ 'is-on': item === year }"
          @click="switchYear(item)"
        >
          {{ item }}
        </button>
      </div>
    </div>

    <!-- 报告主体 -->
    <template v-else>
      <section class="yr-system__mast">
        <p class="yr-system__eyebrow">{{ t('eyebrow') }}</p>
        <h1>{{ t('title', '', data.year) }}</h1>
        <p>{{ summary }}</p>
        <div v-if="years.length" class="yr-years">
          <button
            v-for="item in years"
            :key="item"
            type="button"
            :class="{ 'is-on': item === year }"
            @click="switchYear(item)"
          >
            {{ item }}
          </button>
        </div>
      </section>

      <div class="yr-kpi-row">
        <div v-for="kpi in kpis" :key="kpi.key" class="yr-kpi">
          <div class="yr-kpi__label">{{ kpi.label }}</div>
          <div class="yr-kpi__value">{{ kpi.value }}</div>
          <div class="yr-kpi__delta">{{ kpi.delta }}</div>
        </div>
      </div>

      <!-- 十二个月投稿与播出 -->
      <section class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkMonths') }}</h2>
          <span>{{ peakText }}</span>
        </div>
        <div class="yr-cols">
          <div v-for="(month, index) in monthPairs" :key="index" class="yr-cols__col">
            <div class="yr-cols__pair">
              <i class="a" :style="{ '--target': month.requests }" />
              <i class="b" :style="{ '--target': month.played }" />
            </div>
            <div class="yr-cols__tick">{{ index + 1 }}</div>
          </div>
        </div>
        <div class="yr-legend">
          <span><i class="a" />{{ t('legendRequests') }}</span>
          <span><i class="b" />{{ t('legendPlayed') }}</span>
        </div>
      </section>

      <!-- 点歌排行 Top 5 -->
      <section class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkTopSongs') }}</h2>
          <span>{{ t('blkTopSongsMeta') }}</span>
        </div>
        <table v-if="data.topSongs.length" class="yr-dtable">
          <thead>
            <tr>
              <th>{{ t('thSong') }}</th>
              <th>{{ t('thArtist') }}</th>
              <th class="num">{{ t('thVotes') }}</th>
              <th class="num">{{ t('thReplays') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(song, index) in data.topSongs" :key="index">
              <td>{{ song.title }}</td>
              <td>{{ song.artist }}</td>
              <td class="num">{{ formatCount(song.votes) }}</td>
              <td class="num">{{ formatCount(song.replays) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="yr-foot-note">{{ t('noData') }}</p>
      </section>

      <!-- 热门歌手 Top 5 与平台投稿量 -->
      <section class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkTopArtists') }}</h2>
          <span>{{ t('metaSubmissions') }}</span>
        </div>
        <div v-if="artistBars.length" class="yr-hbars">
          <div v-for="(bar, index) in artistBars" :key="index" class="yr-hbar">
            <span>{{ bar.name }}</span>
            <div class="yr-hbar__track"><div class="yr-hbar__fill" :style="{ '--target': bar.target }" /></div>
            <span class="yr-hbar__val">{{ bar.value }}</span>
          </div>
        </div>
        <p v-else class="yr-foot-note">{{ t('noData') }}</p>

        <div class="yr-blk__head">
          <h2>{{ t('blkPlatforms') }}</h2>
          <span>{{ t('metaSubmissions') }}</span>
        </div>
        <div v-if="platformBars.length" class="yr-hbars">
          <div v-for="(bar, index) in platformBars" :key="index" class="yr-hbar">
            <span>{{ bar.name }}</span>
            <div class="yr-hbar__track"><div class="yr-hbar__fill" :style="{ '--target': bar.target }" /></div>
            <span class="yr-hbar__val">{{ bar.value }}</span>
          </div>
        </div>
        <p v-else class="yr-foot-note">{{ t('noData') }}</p>
      </section>

      <!-- 排期与播出 -->
      <section class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkSchedule') }}</h2>
          <span>{{ t('blkScheduleMeta') }}</span>
        </div>
        <div class="yr-tiles">
          <div v-for="(tile, index) in scheduleTiles" :key="index" class="yr-tile">
            <b>{{ tile.value }}</b>
            <span>{{ tile.label }}</span>
          </div>
        </div>
        <div class="yr-blk__head">
          <h2>{{ t('blkSlots') }}</h2>
          <span>{{ t('metaScheduleCount') }}</span>
        </div>
        <div v-if="slotBars.length" class="yr-hbars">
          <div v-for="(bar, index) in slotBars" :key="index" class="yr-hbar">
            <span>{{ bar.name }}</span>
            <div class="yr-hbar__track"><div class="yr-hbar__fill" :style="{ '--target': bar.target }" /></div>
            <span class="yr-hbar__val">{{ bar.value }}</span>
          </div>
        </div>
        <p v-else class="yr-foot-note">{{ t('noData') }}</p>
      </section>

      <!-- 学期与用户 -->
      <section class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkSemesters') }}</h2>
          <span>{{ t('blkSemestersMeta') }}</span>
        </div>
        <table v-if="data.semesters.length" class="yr-dtable">
          <thead>
            <tr>
              <th>{{ t('thSemester') }}</th>
              <th class="num">{{ t('thRequests') }}</th>
              <th class="num">{{ t('thPlayed') }}</th>
              <th class="num">{{ t('thPlayedRate') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(semester, index) in data.semesters" :key="index">
              <td>{{ semester.name }}</td>
              <td class="num">{{ formatCount(semester.requests) }}</td>
              <td class="num">{{ formatCount(semester.played) }}</td>
              <td class="num">{{ rateText(semester.playedRate) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="yr-foot-note">{{ t('noData') }}</p>

        <div class="yr-tiles">
          <div v-for="(tile, index) in userTiles" :key="index" class="yr-tile">
            <b>{{ tile.value }}</b>
            <span>{{ tile.label }}</span>
          </div>
        </div>

        <div class="yr-blk__head">
          <h2>{{ t('blkGrades') }}</h2>
          <span>{{ t('metaUserCount') }}</span>
        </div>
        <div v-if="gradeBars.length" class="yr-hbars">
          <div v-for="(bar, index) in gradeBars" :key="index" class="yr-hbar">
            <span>{{ bar.name }}</span>
            <div class="yr-hbar__track"><div class="yr-hbar__fill" :style="{ '--target': bar.target }" /></div>
            <span class="yr-hbar__val">{{ bar.value }}</span>
          </div>
        </div>
        <p v-else class="yr-foot-note">{{ t('noData') }}</p>
      </section>

      <!-- 重播 · 点歌券 · 音源 -->
      <section class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkOps') }}</h2>
          <span>{{ t('blkOpsMeta') }}</span>
        </div>
        <div class="yr-tiles">
          <div v-for="(tile, index) in opsTiles" :key="index" class="yr-tile">
            <b>{{ tile.value }}</b>
            <span>{{ tile.label }}</span>
          </div>
        </div>
      </section>

      <!-- 回声社区 · 运营触达 -->
      <section class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkCommunity') }}</h2>
          <span>{{ t('blkCommunityMeta') }}</span>
        </div>
        <div class="yr-tiles">
          <div v-for="(tile, index) in communityTiles" :key="index" class="yr-tile">
            <b>{{ tile.value }}</b>
            <span>{{ tile.label }}</span>
          </div>
        </div>
      </section>

      <!-- 与上一年对比 -->
      <section v-if="prevRows.length" class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkPrev') }}</h2>
          <span>{{ t('blkPrevMeta', '', data.year, data.year - 1) }}</span>
        </div>
        <table class="yr-dtable">
          <thead>
            <tr>
              <th>{{ t('thMetric') }}</th>
              <th class="num">{{ t('thCurrent') }}</th>
              <th class="num">{{ t('thPrevious') }}</th>
              <th class="num">{{ t('thChange') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in prevRows" :key="row.key">
              <td>{{ row.label }}</td>
              <td class="num">{{ row.current }}</td>
              <td class="num">{{ row.previous }}</td>
              <td
                class="num"
                :class="{ 'is-up': row.tone > 0, 'is-down': row.tone < 0 }"
              >{{ row.change }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- 口径说明 -->
      <section class="yr-blk">
        <div class="yr-blk__head">
          <h2>{{ t('blkFootnote') }}</h2>
          <span>{{ t('blkFootnoteMeta') }}</span>
        </div>
        <p class="yr-foot-note"><b>{{ t('noteActiveUsers') }}</b>{{ t('noteActiveUsersDesc') }}</p>
        <p class="yr-foot-note"><b>{{ t('notePlayedRate') }}</b>{{ t('notePlayedRateDesc') }}</p>
        <p class="yr-foot-note"><b>{{ t('noteApprovedRate') }}</b>{{ t('noteApprovedRateDesc') }}</p>
        <p class="yr-foot-note"><b>{{ t('noteTotalHours') }}</b>{{ t('noteTotalHoursDesc') }}</p>
        <p class="yr-foot-note"><b>{{ t('noteOnlinePeak') }}</b>{{ t('noteOnlinePeakDesc') }}</p>
        <p class="yr-foot-note">{{ t('noteExcluded') }}</p>
      </section>
    </template>
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import AppSpinner from '~/components/UI/Common/AppSpinner.vue'
import { useYearReview } from '~/composables/useYearReview'
import { useLocale } from '~/utils/locale'
import { useLocaleText } from '~/composables/useLocaleText'
import { formatCount, platformLabel } from '~/utils/year-review'

import '~/assets/css/year-review.css'

const { admin, siteConfig, currentLocale } = useLocale()
const { t } = useLocaleText(computed(() => admin.value?.yearReview || {}))

const { year, data, pending, errorMessage, years, isEmpty, load, switchYear } =
  useYearReview('/api/admin/year-review')

// 柱状图与横条在容器加 .is-in 后才展开到 --target；跨两帧确保先绘制 0 高度
const ready = ref(false)
const playBars = async () => {
  ready.value = false
  await nextTick()
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      ready.value = true
    })
  })
}

watch(data, () => {
  playBars()
})

onMounted(() => {
  load()
})

const reload = () => load(year.value || undefined)

const rateText = (value) => `${formatCount(value)}%`
const percentOf = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0)
const targetText = (value) => `${Math.max(0, Math.min(100, value))}%`
const signed = (value) => `${value > 0 ? '+' : ''}${value.toFixed(1)}`

const changeText = (current, previous) => {
  if (previous === 0) return current === 0 ? t('deltaFlat') : t('deltaNew')
  return `${signed(((current - previous) / previous) * 100)}%`
}

const yoyText = (current, previous) => {
  if (previous === null || previous === undefined) return t('deltaNone')
  return t('deltaYoy', '', changeText(current, previous))
}

const toBars = (items, nameOf = (item) => item.name) => {
  const max = Math.max(0, ...items.map((item) => Number(item.value) || 0))
  return items.map((item) => ({
    name: nameOf(item),
    value: formatCount(item.value),
    target: targetText(max ? (item.value / max) * 100 : 0)
  }))
}

const platformName = (key) =>
  key === 'other' ? t('platformOther') : platformLabel(key, siteConfig.value, currentLocale.value)

const summary = computed(() => {
  const report = data.value
  if (!report) return ''
  const parts = [
    t('summaryMain', '', formatCount(report.songs.total), formatCount(report.songs.played), rateText(report.songs.playedRate)),
    t('summaryUsers', '', formatCount(report.users.newUsers), formatCount(report.community.posts))
  ]
  if (report.songs.peakDay) {
    parts.push(
      t('summaryPeak', '', report.songs.peakDay.month, report.songs.peakDay.day, formatCount(report.songs.peakDay.value))
    )
  }
  return parts.join(t('summaryJoin'))
})

const kpis = computed(() => {
  const report = data.value
  if (!report) return []
  const prev = report.prev
  const prevRate = prev && prev.requests > 0 ? (prev.played / prev.requests) * 100 : null
  return [
    { key: 'requests', label: t('kpiRequests'), value: formatCount(report.songs.total), delta: yoyText(report.songs.total, prev?.requests) },
    { key: 'played', label: t('kpiPlayed'), value: formatCount(report.songs.played), delta: yoyText(report.songs.played, prev?.played) },
    {
      key: 'playedRate',
      label: t('kpiPlayedRate'),
      value: rateText(report.songs.playedRate),
      delta: prevRate === null ? t('deltaNone') : t('deltaPt', '', signed(report.songs.playedRate - prevRate))
    },
    { key: 'newUsers', label: t('kpiNewUsers'), value: formatCount(report.users.newUsers), delta: yoyText(report.users.newUsers, prev?.newUsers) },
    { key: 'activeUsers', label: t('kpiActiveUsers'), value: formatCount(report.users.activeUsers), delta: t('deltaUntracked') },
    { key: 'totalVotes', label: t('kpiTotalVotes'), value: formatCount(report.votes.total), delta: yoyText(report.votes.total, prev?.votes) }
  ]
})

const monthPairs = computed(() => {
  const months = data.value?.months
  if (!months) return []
  const max = Math.max(0, ...months.requests.map((value) => Number(value) || 0))
  return months.requests.map((value, index) => ({
    requests: targetText(max ? (value / max) * 100 : 0),
    played: targetText(max ? ((months.played[index] || 0) / max) * 100 : 0)
  }))
})

const peakText = computed(() => {
  const peak = data.value?.songs?.peakDay
  if (!peak) return t('peakDayNone')
  return t('peakDay', '', peak.month, peak.day, formatCount(peak.value))
})

const artistBars = computed(() => toBars(data.value?.topArtists || []))
const platformBars = computed(() => toBars(data.value?.platforms || [], (item) => platformName(item.name)))
const slotBars = computed(() => toBars(data.value?.schedule?.slots || []))
const gradeBars = computed(() => toBars(data.value?.users?.byGrade || []))

const scheduleTiles = computed(() => {
  const report = data.value
  if (!report) return []
  return [
    { value: formatCount(report.schedule.count), label: t('tileScheduleCount') },
    { value: t('unitDays', '', formatCount(report.schedule.openDays)), label: t('tileOpenDays') },
    { value: t('unitHours', '', formatCount(Math.round(report.schedule.totalSeconds / 3600))), label: t('tileTotalHours') },
    { value: formatCount(report.votes.voters), label: t('tileVoters') }
  ]
})

const userTiles = computed(() => {
  const report = data.value
  if (!report) return []
  return [
    { value: formatCount(report.users.total), label: t('tileTotalUsers') },
    { value: formatCount(report.votes.total), label: t('tileTotalVotes') }
  ]
})

const opsTiles = computed(() => {
  const report = data.value
  if (!report) return []
  return [
    { value: formatCount(report.replay.total), label: t('tileReplayTotal') },
    { value: rateText(report.replay.rate), label: t('tileReplayRate') },
    { value: formatCount(report.collab.total), label: t('tileCollab') },
    { value: formatCount(report.cardCodes.assigned), label: t('tileCardAssigned') },
    { value: formatCount(report.cardCodes.redeemed), label: t('tileCardRedeemed') },
    { value: formatCount(report.cardCodes.recycled), label: t('tileCardRecycled') },
    { value: formatCount(report.cardCodes.failed), label: t('tileCardFailed') },
    { value: `${formatCount(report.source.plugins)} / ${formatCount(report.source.enabled)}`, label: t('tileSourcePlugins') },
    { value: formatCount(report.source.revisions), label: t('tileSourceRevisions') },
    { value: t('unitFiles', '', formatCount(report.storage.files)), label: t('tileStorageFiles') },
    { value: t('unitGb', '', (report.storage.sizeBytes / 1024 ** 3).toFixed(1)), label: t('tileStorageSize') }
  ]
})

const communityTiles = computed(() => {
  const report = data.value
  if (!report) return []
  const tiles = [
    { value: formatCount(report.community.posts), label: t('tilePosts') },
    { value: formatCount(report.community.comments), label: t('tileComments') },
    { value: formatCount(report.community.likes), label: t('tileLikes') },
    { value: rateText(percentOf(report.community.approved, report.community.submitted)), label: t('tileApprovedRate') },
    { value: formatCount(report.community.reports), label: t('tileReports') },
    { value: formatCount(report.community.appeals), label: t('tileAppeals') },
    { value: formatCount(report.community.violations), label: t('tileViolations') },
    { value: formatCount(report.community.titles), label: t('tileTitles') },
    { value: formatCount(report.community.resonance), label: t('tileResonance') },
    { value: formatCount(report.ops.announcements), label: t('tileAnnouncements') },
    { value: formatCount(report.ops.nameChanges), label: t('tileNameChanges') },
    { value: formatCount(report.notifications.sent), label: t('tileNotificationsSent') },
    { value: rateText(percentOf(report.notifications.read, report.notifications.sent)), label: t('tileNotificationsReadRate') }
  ]
  if (report.onlinePeak) {
    tiles.push({
      value: formatCount(report.onlinePeak.value),
      label: t('tileOnlinePeakAt', '', report.onlinePeak.at)
    })
  }
  return tiles
})

const prevRows = computed(() => {
  const report = data.value
  if (!report?.prev) return []
  const rows = [
    { key: 'requests', label: t('kpiRequests'), current: report.songs.total, previous: report.prev.requests },
    { key: 'played', label: t('kpiPlayed'), current: report.songs.played, previous: report.prev.played },
    { key: 'newUsers', label: t('kpiNewUsers'), current: report.users.newUsers, previous: report.prev.newUsers },
    { key: 'totalVotes', label: t('kpiTotalVotes'), current: report.votes.total, previous: report.prev.votes }
  ]
  return rows.map((row) => ({
    key: row.key,
    label: row.label,
    current: formatCount(row.current),
    previous: formatCount(row.previous),
    change: changeText(row.current, row.previous),
    tone: row.previous === 0 ? 0 : row.current - row.previous
  }))
})
</script>
