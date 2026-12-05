import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const MARK_PLAYED_SOURCE = `${REPO_ROOT}server/api/admin/songs/mark-played.post.ts`
const PERMISSIONS_SOURCE = `${REPO_ROOT}app/utils/admin-permissions.ts`
const ANY_DATE_CODE = "'playback:mark-played-any-date'"

function read(path: string): string {
  return readFileSync(path, 'utf-8')
}

// 截取 startMarker 之后到 endMarker 之前的内容，避免跨数组/对象误匹配
function blockBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.ok(start >= 0, `未找到起始标记: ${startMarker}`)
  const from = start + startMarker.length
  const end = source.indexOf(endMarker, from)
  assert.ok(end >= 0, `未找到结束标记: ${endMarker}`)
  return source.slice(from, end)
}

test('已播放撤回与排期限制改为权限码判定', () => {
  const source = read(MARK_PLAYED_SOURCE)
  assert.match(source, /hasAdminPermission\(operator, 'songs:delete'\)/, '撤回已播放应校验 songs:delete')
  assert.match(
    source,
    /hasAdminPermission\(operator, 'playback:mark-played-any-date'\)/,
    '排期限制应校验 playback:mark-played-any-date'
  )
  assert.ok(!source.includes('UNMARK_ROLES'), '不应保留撤回角色名单')
  assert.ok(!source.includes('SCHEDULE_GUARDED_ROLES'), '不应保留排期角色名单')
})

test('playback:mark-played-any-date 已进入权限目录、ADMIN 模板与 playback:read 依赖', () => {
  const source = read(PERMISSIONS_SOURCE)

  const catalog = blockBetween(
    source,
    'export const ADMIN_PERMISSION_CODES: readonly string[] = [',
    '\n]'
  )
  assert.ok(catalog.includes(ANY_DATE_CODE), '权限目录缺少 playback:mark-played-any-date')

  const adminTemplate = blockBetween(source, '\n  ADMIN: [', '\n  ],')
  assert.ok(adminTemplate.includes(ANY_DATE_CODE), 'ADMIN 模板缺少 playback:mark-played-any-date')

  const readDependency = source
    .split('\n')
    .find((line) => line.includes("'playback:read':"))
  assert.ok(readDependency, '未找到 playback:read 读取依赖')
  assert.ok(
    readDependency!.includes(ANY_DATE_CODE),
    'playback:read 读取依赖缺少 playback:mark-played-any-date'
  )
})
