<template>
  <YrPage
    v-if="wait"
    :active="active"
    bg="linear-gradient(165deg,#ddd6fe 0%,#c7d2fe 50%,#bfdbfe 100%)"
    ink="#2e1065"
    hl="#7c3aed"
    body-class="yr-center"
  >
    <template #background>
      <div class="yr-layer yr-layer--soft" />
    </template>

    <p class="yr-tip" style="margin-top: auto">
      <b>{{ text.title(data.year) }}</b>
      <small>{{ text.tip }}</small>
    </p>
    <div class="yr-hero-cover">
      <YrCover :cover="wait.song.cover || ''" size="large" variant="yr-art--r2" :alt="wait.song.title" />
    </div>
    <p class="yr-lede">{{ text.intro }}</p>
    <h1 class="yr-h1 yr-h1--xl">
      <span class="yr-hl">{{ formatCount(wait.days) }}</span>
      {{ text.unitDays }}
    </h1>
    <h1 class="yr-h1 yr-h1--sm">{{ wait.song.title }}</h1>
    <p class="yr-lede">{{ wait.song.artist }}</p>
    <p v-if="Number.isFinite(wait.medianDays)" class="yr-tiny">{{ text.medianLine(formatCount(wait.medianDays)) }}</p>
    <p class="yr-tiny" style="margin-bottom: auto">{{ text.companionsLine(formatCount(wait.companions)) }}</p>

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
const text = computed(() => yearReview.value?.screens?.wait || {})
const closeLabel = computed(() => common.value?.close || '关闭')

const wait = computed(() => props.data.wait || null)
const emit = defineEmits(['home'])

</script>
