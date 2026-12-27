<template>
  <YrPage
    :active="active"
    bg="linear-gradient(180deg,#ffe4e6 0%,#fecdd3 100%)"
    ink="#881337"
    hl="#e11d48"
  >
    <p class="yr-tip">
      <b>{{ text.title(data.year) }}</b>
      <small>{{ text.tip(data.asOf.month, data.asOf.day) }}</small>
    </p>

    <div class="yr-cal">
      <div v-for="item in calendar" :key="item.month">
        <div class="yr-cal__m">{{ monthLabel(item.month) }}</div>
        <div class="yr-cal__grid">
          <i
            v-for="(dot, index) in item.dots"
            :key="index"
            class="yr-cal__dot"
            :class="{ 'is-on': dot.on, 'is-peak': dot.peak }"
          />
        </div>
      </div>
    </div>

    <div class="yr-center" style="margin-top: 14px">
      <p class="yr-h1 yr-h1--sm">{{ text.daysLine(formatCount(data.activity.days)) }}</p>
      <p class="yr-h1 yr-h1--sm">{{ text.streakLine(formatCount(data.activity.streak)) }}</p>
      <p v-if="percentile !== null" class="yr-h1 yr-h1--sm">
        {{ text.percentileLine(formatCount(percentile)) }}
      </p>
      <p class="yr-tiny">{{ text.note }}</p>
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
import YrPage from '~/components/year-review/YrPage.vue'
import { useLocale } from '~/utils/locale'
import { formatCount } from '~/utils/year-review'

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.calendar || {})
const closeLabel = computed(() => common.value?.close || '关闭')
const monthLabel = (month) => yearReview.value?.activeMonth?.(month) ?? month

// 每月天数固定按平年，点亮规则照设计稿的伪随机种子
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

const calendar = computed(() => {
  const months = props.data.months || []
  const max = Math.max(0, ...months)
  return months.map((value, m) => {
    const density = max ? value / max : 0
    const dots = []
    for (let d = 0; d < MONTH_DAYS[m]; d++) {
      const seed = (m * 31 + d * 7 + 3) % 17
      const on = value > 0 && seed / 17 < density * 0.72
      dots.push({ on, peak: on && value === max && seed < 4 })
    }
    return { month: m + 1, dots }
  })
})

const percentile = computed(() =>
  Number.isFinite(props.data.activity?.percentile) ? props.data.activity.percentile : null
)
const emit = defineEmits(['home'])

</script>
