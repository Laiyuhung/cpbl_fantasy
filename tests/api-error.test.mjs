import test from 'node:test'
import assert from 'node:assert/strict'
import { friendlyError } from '../src/lib/shared/apiError.js'

test('中文訊息原樣保留', () => assert.equal(friendlyError(new Error('找不到這筆交易')), '找不到這筆交易'))
test('英文技術訊息轉成中文', () => {
  const m = friendlyError(new Error('relation "x" does not exist'))
  assert.match(m, /[㐀-鿿]/); assert.ok(!/relation/.test(m))
})
test('重複鍵 23505 轉成中文', () => assert.match(friendlyError({ code: '23505', message: 'duplicate key' }), /已經存在|重複/))
