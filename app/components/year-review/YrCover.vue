<template>
  <div class="yr-art" :class="variant">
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
      <circle cx="50" cy="50" r="20" fill="currentColor" opacity="0.22" />
      <circle cx="50" cy="50" r="6" fill="currentColor" opacity="0.4" />
    </svg>
    <span v-if="caption" class="yr-art__cap">{{ caption }}</span>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { coverProxySrc, coverSrc } from '~/utils/year-review'

const props = defineProps({
  // songs.cover 原值
  cover: { type: String, default: '' },
  // 渲染尺寸档位：thumb 用于列表与头像，large 用于单屏大封面
  size: { type: String, default: 'thumb' },
  // 附加类名：yr-art--r / yr-art--r2 / yr-art--round
  variant: { type: String, default: '' },
  // 底部标题条；列表缩略图传空串
  caption: { type: String, default: '' },
  alt: { type: String, default: '' }
})

// 直连失败后改走站内代理，代理也失败则回退占位图；每档只试一次，避免循环重试
const stage = ref('direct')

watch(
  () => props.cover,
  () => {
    stage.value = 'direct'
  }
)

const src = computed(() => {
  if (!props.cover || stage.value === 'failed') return ''
  return stage.value === 'proxy'
    ? coverProxySrc(props.cover)
    : coverSrc(props.cover, props.size)
})

const onError = () => {
  stage.value = stage.value === 'direct' ? 'proxy' : 'failed'
}
</script>
