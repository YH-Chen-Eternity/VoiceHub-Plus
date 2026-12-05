import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Plus 版遥测默认关闭：服务端默认值、数据库列默认值与后台表单初值必须一致。
// system-settings-defaults.ts 含路径别名依赖，运行时导入无法解析，因此读取源码校验。
const read = (relative: string) => readFileSync(join(import.meta.dirname, relative), 'utf8')

const DEFAULTS = read('../../server/utils/system-settings-defaults.ts')
const SCHEMA = read('../../app/drizzle/schema.ts')
const SITE_CONFIG_UI = read('../../app/components/Admin/SiteConfigManager.vue')

const DEFAULTS_BLOCK =
  DEFAULTS.match(/export const SYSTEM_SETTINGS_DEFAULTS = \{[\s\S]*?\n\}/)?.[0] ?? ''

test('SYSTEM_SETTINGS_DEFAULTS 中 telemetryEnabled 默认关闭', () => {
  assert.ok(DEFAULTS_BLOCK, '未能定位 SYSTEM_SETTINGS_DEFAULTS 定义')
  assert.match(DEFAULTS_BLOCK, /telemetryEnabled: false,/, '服务端默认值必须为 false')
  assert.doesNotMatch(DEFAULTS_BLOCK, /telemetryEnabled: true,/)
})

test('schema 中 systemSettings.telemetryEnabled 列默认值为 false', () => {
  const column = SCHEMA.match(/telemetryEnabled: boolean\('telemetryEnabled'\)[^\n]*/)?.[0] ?? ''
  assert.ok(column, '未能定位 systemSettings.telemetryEnabled 列定义')
  assert.match(column, /\.default\(false\)/, '数据库列默认值必须为 false')
  assert.doesNotMatch(column, /\.default\(true\)/)
})

test('SiteConfigManager 表单初值 telemetryEnabled 为 false', () => {
  assert.match(SITE_CONFIG_UI, /telemetryEnabled: false,/, '后台表单初值必须为 false')
})
