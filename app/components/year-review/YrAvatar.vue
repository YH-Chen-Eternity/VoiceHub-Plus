<template>
  <div class="yr-ava" :class="variant">
    <img
      v-if="src"
      :src="src"
      :alt="alt"
      loading="lazy"
      referrerpolicy="no-referrer"
      @error="onError"
    >
    <svg v-else viewBox="0 0 100 100" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width="100" height="100" fill="currentColor" opacity="0.12" />
      <circle cx="50" cy="40" r="17" fill="currentColor" opacity="0.35" />
      <path d="M16 100 Q16 64 50 64 Q84 64 84 100Z" fill="currentColor" opacity="0.35" />
    </svg>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { coverProxySrc, coverSrc } from '~/utils/year-review'

const props = defineProps({
  // songs.cover 原值；用户头像直接传图片地址
  cover: { type: String, default: '' },
  variant: { type: String, default: '' },
  alt: { type: String, default: '' }
})

// 直连失败后改走站内代理，代理也失败则回退占位图；每档只试一次
const stage = ref('direct')

watch(
  () => props.cover,
  () => {
    stage.value = 'direct'
  }
)

const src = computed(() => {
  if (!props.cover || stage.value === 'failed') return ''
  return stage.value === 'proxy' ? coverProxySrc(props.cover) : coverSrc(props.cover, 'thumb')
})

const onError = () => {
  stage.value = stage.value === 'direct' ? 'proxy' : 'failed'
}
</script>
