<template>
  <YrPage v-if="lateNight" :active="active" bg="#0a1030" ink="#ffffff" hl="#5eead4">
    <template #background>
      <div class="yr-layer yr-layer--lightband" />
    </template>

    <div class="yr-hero-cover" style="margin-top: auto">
      <YrCover :cover="lateNight.song.cover || ''" size="large" variant="yr-art--r2" :alt="lateNight.song.title" />
    </div>
    <p class="yr-lede">{{ text.daysLine(formatCount(lateNight.days)) }}</p>
    <h1 class="yr-h1">
      {{ text.momentLine(lateNight.month, lateNight.day, formatClock(lateNight.hour, lateNight.minute)) }}
    </h1>
    <h1 class="yr-h1 yr-h1--sm">{{ lateNight.song.title }}</h1>
    <p class="yr-tiny">{{ lateNight.song.artist }}</p>
    <p class="yr-lede">{{ text.companionsLine(formatCount(lateNight.companions)) }}</p>
    <p class="yr-tiny">{{ text.note }}</p>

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
import { formatClock, formatCount } from '~/utils/year-review'

const props = defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.lateNight || {})
const closeLabel = computed(() => common.value?.close || '关闭')

const lateNight = computed(() => props.data.lateNight || null)
const emit = defineEmits(['home'])

</script>
