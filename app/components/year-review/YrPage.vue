<template>
  <div class="yr-page" :class="{ 'is-active': active }" :style="pageStyle">
    <slot name="background" />
    <div class="yr-page__body" :class="bodyClass">
      <slot />
    </div>
    <slot name="overlay" />
  </div>
</template>

<script setup>
import { computed } from 'vue'

const props = defineProps({
  active: { type: Boolean, default: false },
  // 屏背景；传入 CSS 渐变或颜色
  bg: { type: String, default: '' },
  // 屏文字色
  ink: { type: String, default: '' },
  // 高亮色
  hl: { type: String, default: '' },
  hl2: { type: String, default: '' },
  bodyClass: { type: String, default: '' }
})

const pageStyle = computed(() => {
  const style = {}
  if (props.bg) style['--bg'] = props.bg
  if (props.ink) {
    style['--ink'] = props.ink
    style['data-ink'] = props.ink.toLowerCase() === '#ffffff' ? 'light' : 'dark'
  }
  if (props.hl) style['--hl'] = props.hl
  if (props.hl2) style['--hl2'] = props.hl2
  return style
})
</script>
