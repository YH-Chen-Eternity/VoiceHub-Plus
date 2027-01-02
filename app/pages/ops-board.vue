<template>
  <OpsBoardShell />
</template>

<script setup>
// 独立全屏看板：不套用后台 layout，页面样式沿用 VoiceHub 主题变量（深色/浅色主题自适应）。
definePageMeta({
  layout: false,
  middleware: ['ops-board']
})

useHead({
  title: '运维数据看板',
  meta: [{ name: 'robots', content: 'noindex, nofollow' }]
})
</script>
