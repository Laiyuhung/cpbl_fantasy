import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #104：名單移動的寫入（交換＋往後同步）走 roster_move 一個資料庫交易
// 邏輯在 roster 領域：repo 放 rpc 呼叫，service 的 moveRoster 放規則
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const repoSrc = read('../src/lib/server/domains/roster/repo.js')
const serviceSrc = read('../src/lib/server/domains/roster/service.js')
const src = serviceSrc.slice(serviceSrc.indexOf('export async function moveRoster'), serviceSrc.indexOf('// ───────────── 釋出球員'))

test('route 用 roster_move，不再自己 update 或呼叫 syncRosterForward', () => {
  assert.match(repoSrc, /rpc\('roster_move'/)
  assert.doesNotMatch(src, /\.update\(/)
  assert.doesNotMatch(src, /syncRosterForward/)
  assert.match(src, /moveError\.code === 'P0001'[\s\S]{0,200}ApiError\(409/)
})
