<template>
  <YrPage
    :active="active"
    bg="linear-gradient(165deg,#ecfccb 0%,#d9f99d 55%,#bef264 100%)"
    ink="#14532d"
    hl="#15803d"
  >
    <template #background>
      <svg class="yr-ribbon" viewBox="0 0 390 844" preserveAspectRatio="none" aria-hidden="true">
        <path
          d="M-20 620 C 100 560 190 700 300 640 S 420 580 430 640 L 430 900 L -20 900Z"
          fill="#a3e635"
          opacity="0.5"
        />
      </svg>
    </template>

    <p class="yr-tip"><small>{{ text.basedOn }}</small></p>
    <h1 class="yr-h1">{{ text.title }}</h1>
    <h1 class="yr-h1 yr-h1--xl"><span class="yr-hl">{{ weather.name }}</span></h1>

    <div class="yr-weather">
      <div class="yr-weather__list">
        <div v-for="item in data.platforms" :key="item.key" class="yr-weather__row">
          <b>{{ formatCount(item.percent) }}%</b>
          <span>{{ platformName(item.key) }}</span>
        </div>
      </div>
      <div class="yr-weather__art">
        <p>
          {{ weather.lines[0] }}<br>{{ weather.lines[1] }}
        </p>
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
import YrPage from '~/components/year-review/YrPage.vue'
import { useSiteConfig } from '~/composables/useSiteConfig'
import { useLocale } from '~/utils/locale'
import { formatCount, platformLabel } from '~/utils/year-review'

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common, currentLocale } = useLocale()
const { siteConfig } = useSiteConfig()
const text = computed(() => yearReview.value?.screens?.weather || {})
const closeLabel = computed(() => common.value?.close || '关闭')

// 天气词典只收录内置平台，其余归 other
const weather = computed(() => {
  const dict = yearReview.value?.weather || {}
  return dict[props.data.weatherKey] || dict.other || { name: '', lines: ['', ''] }
})

const platformName = (key) => platformLabel(key, siteConfig.value, currentLocale.value)
const emit = defineEmits(['home'])

</script>
