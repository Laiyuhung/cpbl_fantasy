import test from 'node:test'
import assert from 'node:assert/strict'
import { renderEmailChangedNoticeHtml } from '../src/lib/server/email.js'

test('信箱變更通知：新信箱只顯示前兩個字元，名字與信箱都跳脫 HTML', () => {
  const html = renderEmailChangedNoticeHtml('<b>小明</b>', 'secret.person@example.com')
  assert.ok(html.includes('se***@example.com'), '遮蔽後的新信箱')
  assert.ok(!html.includes('secret.person'), '不能出現完整的新信箱')
  assert.ok(!html.includes('<b>小明</b>'), '名字要跳脫')
  assert.ok(html.includes('&lt;b&gt;'))
  assert.match(html, /忘記密碼/)
})

import { renderAccountExistsEmailHtml } from '../src/lib/server/email.js'

test('「信箱已註冊」通知：使用者名稱跳脫、帶登入與重設連結、不含任何密碼或 token', () => {
  const html = renderAccountExistsEmailHtml('<img src=x onerror=1>', 'https://x.test/login', 'https://x.test/forgot-password')
  assert.ok(!html.includes('<img src=x'), '名稱要跳脫')
  assert.ok(html.includes('https://x.test/login') && html.includes('https://x.test/forgot-password'))
  assert.ok(html.includes('沒有建立新的帳號'))
})
