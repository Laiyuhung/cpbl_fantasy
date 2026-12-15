import test from 'node:test'
import assert from 'node:assert/strict'
import { getMyManagerId, isLoggedIn } from '../src/lib/client/currentUser.js'

function withCookie(value, fn) {
  const had = 'document' in globalThis
  const prev = globalThis.document
  globalThis.document = { cookie: value }
  try { fn() } finally { if (had) globalThis.document = prev; else delete globalThis.document }
}

test('沒有 document（伺服器端）回空字串', () => {
  assert.equal(getMyManagerId(), '')
  assert.equal(isLoggedIn(), false)
})

test('從 cookie 讀出 manager id', () => {
  withCookie('a=1; user_id=abc-123; b=2', () => {
    assert.equal(getMyManagerId(), 'abc-123')
    assert.equal(isLoggedIn(), true)
  })
})

test('沒有 user_id cookie 或名稱只是前綴相同時不算登入', () => {
  withCookie('a=1; user_id_x=9', () => {
    assert.equal(getMyManagerId(), '')
    assert.equal(isLoggedIn(), false)
  })
})

test('會解碼 URL 編碼的值', () => {
  withCookie('user_id=a%40b', () => assert.equal(getMyManagerId(), 'a@b'))
})
