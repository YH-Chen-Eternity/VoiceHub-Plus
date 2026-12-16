import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
const COMPONENT_SOURCE = `${REPO_ROOT}app/components/Admin/SongManagement.vue`

function read(path: string): string {
  return readFileSync(path, 'utf-8')
}

// 截取某个 @click 处理器对应按钮的完整标签，避免跨按钮误匹配
// 可传入 fromIdx 以区分同名处理器的多处出现
function blockForClick(source: string, handler: string, fromIdx = 0): string {
  const idx = source.indexOf(`@click="${handler}"`, fromIdx)
  assert.ok(idx >= 0, `未找到 @click="${handler}"`)
  const start = source.lastIndexOf('<button', idx)
  const end = source.indexOf('>', idx)
  assert.ok(start >= 0 && end > idx, `按钮标签不完整: ${handler}`)
  return source.slice(start, end)
}

test('标记已播放按钮使用 playback:mark-played，撤回按钮保持 songs:write', () => {
  const source = read(COMPONENT_SOURCE)

  // 单曲：markAsPlayed -> playback:mark-played；markAsUnplayed -> songs:write
  const singleMark = blockForClick(source, 'markAsPlayed(song.id)')
  assert.match(
    singleMark,
    /!can\('playback:mark-played'\)/,
    '单曲“标记已播放”按钮应检查 playback:mark-played'
  )
  const singleUnmark = blockForClick(source, 'markAsUnplayed(song.id)')
  assert.match(
    singleUnmark,
    /!can\('songs:write'\)/,
    '单曲“撤回已播放”按钮应保持 songs:write'
  )

  // 批量标记/撤回按钮各有两处（顶部工具栏 + 批量确认区）
  const batchMarkMatches = [...source.matchAll(/@click="batchMarkPlayed"/g)]
  assert.equal(batchMarkMatches.length, 2, '批量标记按钮应为两处')
  for (const m of batchMarkMatches) {
    const block = blockForClick(source, 'batchMarkPlayed', m.index)
    assert.match(
      block,
      /!can\('playback:mark-played'\)/,
      '批量“标记已播放”按钮应检查 playback:mark-played'
    )
  }

  const batchUnmarkMatches = [...source.matchAll(/@click="batchMarkUnplayed"/g)]
  assert.equal(batchUnmarkMatches.length, 2, '批量撤回按钮应为两处')
  for (const m of batchUnmarkMatches) {
    const block = blockForClick(source, 'batchMarkUnplayed', m.index)
    assert.match(
      block,
      /!can\('songs:write'\)/,
      '批量“撤回已播放”按钮应保持 songs:write'
    )
  }
})
