import test from 'node:test'
import assert from 'node:assert/strict'
import { createUnauthorizedHandler, isPublicPath, loginRedirectUrl } from '../src/lib/client/authRedirect.js'
import { apiFetch, setUnauthorizedHandler } from '../src/lib/client/apiFetch.js'

function setup({ pathname = '/league/L/roster', search = '', cookie = false } = {}) {
  const went = []
  let t = 0
  const handler = createUnauthorizedHandler({
    navigate: (url) => went.push(url),
    getLocation: () => ({ pathname, search }),
    hasLoginCookie: () => cookie,
    now: () => t,
  })
  return { went, handler, tick: (ms) => { t += ms } }
}

test('公開頁面清單與 guard 原本相同', () => {
  for (const p of ['/home', '/login', '/register', '/forgot-password', '/verify-email', '/reset-password', '/unlock-login', '/maintenance', '/notifications/guide', '/guide', '/guide/account', '/league/abc/join']) {
    assert.equal(isPublicPath(p), true, p)
  }
  for (const p of ['/', '/profile', '/league/abc', '/league/abc/join/x', '/invite/x', '/change-password', '/guide/a/b', '/guidex']) {
    assert.equal(isPublicPath(p), false, p)
  }
})

test('session 失效（cookie 已被清掉）：導去登入頁並帶原頁網址', () => {
  const { went, handler } = setup({ pathname: '/league/L/roster', search: '?tab=1' })
  assert.equal(handler(), true)
  assert.deepEqual(went, ['/login?redirect=%2Fleague%2FL%2Froster%3Ftab%3D1'])
  assert.equal(loginRedirectUrl('/'), '/login')
})

test('cookie 還在（暫時查不到 session）不導，避免登入頁又被導回首頁', () => {
  const { went, handler } = setup({ cookie: true })
  assert.equal(handler(), false)
  assert.deepEqual(went, [])
})

test('公開頁面與改密碼頁不導', () => {
  for (const pathname of ['/home', '/login', '/league/L/join', '/change-password']) {
    const { went, handler } = setup({ pathname })
    handler()
    assert.deepEqual(went, [], pathname)
  }
})

test('多支 API 同時 401 只導一次；冷卻後可以再導', () => {
  const { went, handler, tick } = setup()
  handler(); handler(); handler()
  assert.equal(went.length, 1)
  tick(5000)
  handler()
  assert.equal(went.length, 2)
})

test('接上 apiFetch：401 觸發導頁，錯誤照樣丟給呼叫端', async () => {
  const { went, handler } = setup()
  setUnauthorizedHandler(handler)
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ success: false, error: '請先登入' }) })
  try {
    await assert.rejects(apiFetch('/api/x'), (e) => e.status === 401 && e.message === '請先登入')
    assert.equal(went.length, 1)
  } finally {
    setUnauthorizedHandler(null)
  }
})
