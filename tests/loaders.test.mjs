import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiError } from '../src/lib/shared/apiError.js'
import { ApiError as FromHandler } from '../src/lib/server/handler.js'
import { loadOwnerships } from '../src/lib/server/loaders/ownership.js'
import { loadRoster } from '../src/lib/server/loaders/roster.js'
import { getPlayerRankings as loadRankings } from '../src/lib/server/domains/standings/index.js'
import { loadWatched } from '../src/lib/server/loaders/watched.js'

test('ApiError 在 shared 定義，handler 轉出同一個類別', () => {
  assert.equal(FromHandler, ApiError)
  const e = new ApiError(404, 'x')
  assert.equal(e.status, 404); assert.equal(e.message, 'x'); assert.equal(e.name, 'ApiError')
})

test('loader 參數不齊時丟 ApiError(400)，不碰資料庫', async () => {
  for (const [fn, msg] of [
    [() => loadOwnerships(''), '缺少聯盟編號'],
    [() => loadRoster('L', ''), '缺少聯盟編號或玩家編號'],
    [() => loadWatched('', 'M'), '缺少聯盟編號或玩家編號'],
    [() => loadRankings('L', 'nope'), 'time_window 不在支援的範圍內'],
  ]) {
    await assert.rejects(fn, (e) => e instanceof ApiError && e.status === 400 && e.message === msg)
  }
})
