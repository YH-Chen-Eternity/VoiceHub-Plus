import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/**
 * 运维看板 UI 统一为 VoiceHub 主题样式：
 * 组件样式必须走主题变量（--bg-* / --text-* / --border-* / 语义色），
 * 不允许残留硬编码的雷池深色配色；页面不允许再用 bodyAttrs 覆盖整页背景。
 */

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

const FILES = [
  'app/pages/ops-board.vue',
  'app/components/OpsBoard/Shell.vue',
  'app/components/OpsBoard/MetricCard.vue',
  'app/components/OpsBoard/TopList.vue',
  'app/components/OpsBoard/OnlineNow.vue',
  'app/components/OpsBoard/OpsChart.vue',
  'app/components/OpsBoard/ServerMetrics.vue',
  'app/components/OpsBoard/TrafficQuota.vue',
  'app/components/OpsBoard/SafelineState.vue',
  'app/components/OpsBoard/BanList.vue',
  'app/components/OpsBoard/LogCleanup.vue'
]

test('运维看板组件不残留雷池深色硬编码配色', () => {
  for (const file of FILES) {
    const src = read(file)
    assert.equal(/#0b1020|#131a2c|#0e1524|#232d47|#e6ecf7|#8a97b4/i.test(src), false, `${file} 仍含旧雷池配色`)
    assert.equal(/#fff(?:fff)?\b/i.test(src) && !file.endsWith('Shell.vue'), false, `${file} 含未走主题变量的白色`)
    assert.equal(/rgba\(255,\s*255,\s*255/i.test(src), false, `${file} 含硬编码半透明白`)
  }
})

test('Shell 将看板变量映射为 VoiceHub 主题令牌', () => {
  const shell = read('app/components/OpsBoard/Shell.vue')
  const map: Array<[string, string]> = [
    ['--ob-bg', 'var(--bg-primary)'],
    ['--ob-card', 'var(--bg-secondary)'],
    ['--ob-card-2', 'var(--bg-tertiary)'],
    ['--ob-border', 'var(--border-secondary)'],
    ['--ob-text', 'var(--text-primary)'],
    ['--ob-muted', 'var(--text-tertiary)'],
    ['--ob-blue', 'var(--primary)'],
    ['--ob-green', 'var(--success)'],
    ['--ob-red', 'var(--error)'],
    ['--ob-amber', 'var(--warning)']
  ]
  for (const [name, token] of map) {
    assert.match(shell, new RegExp(`${name}:\\s*${token.replace(/[()]/g, '\\$&')}`), `${name} 应映射到 ${token}`)
  }
})

test('看板页面不再用 bodyAttrs 覆盖背景', () => {
  const page = read('app/pages/ops-board.vue')
  assert.equal(/bodyAttrs/.test(page), false, '不应再用 bodyAttrs 写死整页背景')
  assert.equal(/0b1020/i.test(page), false, '不应再残留深色页面背景')
})

test('图表系列色使用主题变量', () => {
  const format = read('app/components/OpsBoard/format.js')
  assert.match(format, /SERIES_COLORS\s*=\s*\[[^\]]*var\(--primary\)/)
  assert.equal(/#3b82f6|#f87171|#34d399|#22d3ee|#a78bfa|#fbbf24/i.test(format), false, '不应残留硬编码图表色')
})
