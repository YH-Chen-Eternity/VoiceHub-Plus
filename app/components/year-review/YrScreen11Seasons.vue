<template>
  <YrPage :active="active" bg="#f9a8d4" ink="#ffffff">
    <template #background>
      <div class="yr-quad">
        <div
          v-for="season in data.seasons"
          :key="season.key"
          class="yr-quad__cell"
          :class="{ 'is-top': season.isTop }"
        >
          <div class="yr-quad__k">{{ seasonName(season.key) }}</div>
          <div class="yr-quad__v">{{ formatCount(season.percent) }}{{ text.unit }}</div>
          <div class="yr-quad__d">{{ seasonDesc(season.key) }}</div>
        </div>
      </div>
    </template>

    <p class="yr-tip">
      <b>{{ text.title(data.year) }}</b>
      <small>{{ text.subtitle }}</small>
    </p>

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

defineProps({
  data: { type: Object, required: true },
  active: { type: Boolean, default: false }
})

const { yearReview, common } = useLocale()
const text = computed(() => yearReview.value?.screens?.seasons || {})
const closeLabel = computed(() => common.value?.close || '关闭')
const seasons = computed(() => yearReview.value?.seasons || {})

const seasonName = (key) => seasons.value[key] || ''
const seasonDesc = (key) => seasons.value[`${key}Desc`] || ''
const emit = defineEmits(['home'])

</script>
