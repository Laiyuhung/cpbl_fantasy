import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeEmail, isValidEmail, cleanName, MAX_NAME } from '../src/lib/shared/accountInput.js'
import { safeTeamName, sanitizeSearch, isIsoDate, dateRangeError, isKnownPushEndpoint } from '../src/lib/shared/queryInput.js'
const { escapeHtml, renderVerificationEmailHtml, renderPasswordResetEmailHtml, renderPasswordResetLinkEmailHtml, renderLoginUnlockEmailHtml, renderNotificationEmailHtml } = await import('../src/lib/server/email.js')
const { clientIpFromHeaders } = await import('../src/lib/server/loginRateLimit.js')
const { secretMatches, requireCronSecret } = await import('../src/lib/server/cronAuth.js')

test('Email：trim＋小寫；格式檢查', () => {
  assert.equal(normalizeEmail('  Foo@Example.COM '), 'foo@example.com')
  assert.equal(normalizeEmail(null), ''); assert.equal(normalizeEmail(5), '')
  for (const ok of ['a@b.co', 'x.y+z@mail.example.com']) assert.equal(isValidEmail(ok), true, ok)
  for (const bad of ['', 'a', 'a@b', 'a@@b.c', 'a b@c.de', '<x>@b.co', 'a@b.c>', null, undefined, 5, 'a@' + 'b'.repeat(260) + '.com']) assert.equal(isValidEmail(bad), false, String(bad))
})

test('暱稱：去空白、拿掉控制字元、限制 30 字（以字元計，中文每字算 1）', () => {
  assert.deepEqual(cleanName('  小明\n'), { ok: true, name: '小明' })
  assert.equal(cleanName('a\u0000b\u001fc').name, 'abc')
  assert.equal(cleanName('我'.repeat(MAX_NAME)).ok, true)
  assert.equal(cleanName('我'.repeat(MAX_NAME + 1)).ok, false)
  for (const bad of ['', '   ', '\n\t', null, undefined, 12, {}]) assert.equal(cleanName(bad).ok, false)
  assert.equal(cleanName('<a href="x">點我</a>').ok, true) // 允許，輸出時才跳脫
})

test('email 範本：使用者名稱一律跳脫（不能塞連結或標籤）', () => {
  const evil = '<a href="https://evil.example">點我領獎</a>"\'&'
  const esc = escapeHtml(evil)
  assert.ok(!esc.includes('<') && !esc.includes('>') && !esc.includes('"') && !esc.includes("'"))
  for (const html of [
    renderVerificationEmailHtml('https://ok.example/v', evil),
    renderPasswordResetEmailHtml(evil, 'TEMP1234'),
    renderPasswordResetLinkEmailHtml(evil, 'https://ok.example/r'),
    renderLoginUnlockEmailHtml(evil, 'https://ok.example/u'),
  ]) {
    assert.ok(!html.includes('<a href="https://evil'), '不該出現惡意標籤')
    assert.ok(html.includes('&lt;a href=&quot;https://evil.example&quot;&gt;'))
  }
  assert.ok(renderNotificationEmailHtml('CPBL Fantasy - <b>x</b>', '<p>ok</p>').includes('&lt;b&gt;x&lt;/b&gt;'))
  assert.equal(escapeHtml(undefined), ''); assert.equal(escapeHtml(5), '5')
})

test('用戶端 IP（Cloudflare Workers）：信任 cf-connecting-ip；x-forwarded-for 只取最後一段', () => {
  const h = (o) => (n) => o[n]
  assert.equal(clientIpFromHeaders(h({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9, 8.8.8.8' }), true), '1.2.3.4')
  assert.equal(clientIpFromHeaders(h({ 'x-real-ip': '5.5.5.5', 'x-forwarded-for': '9.9.9.9' }), true), '5.5.5.5')
  assert.equal(clientIpFromHeaders(h({ 'x-forwarded-for': '6.6.6.6, 7.7.7.7' }), true), '7.7.7.7')
  assert.equal(clientIpFromHeaders(h({ 'x-forwarded-for': '  ' }), true), 'unknown')
  assert.equal(clientIpFromHeaders(h({}), true), 'unknown')
})

test('用戶端 IP（非 Cloudflare，例如 Vercel）：不信任 cf-connecting-ip，用戶端自己送的假標頭無效（#174）', () => {
  const h = (o) => (n) => o[n]
  assert.equal(clientIpFromHeaders(h({ 'cf-connecting-ip': '66.66.66.66', 'x-real-ip': '5.5.5.5' }), false), '5.5.5.5')
  assert.equal(clientIpFromHeaders(h({ 'cf-connecting-ip': '66.66.66.66', 'x-forwarded-for': '1.1.1.1, 7.7.7.7' }), false), '7.7.7.7')
  assert.equal(clientIpFromHeaders(h({ 'cf-connecting-ip': '66.66.66.66' }), false), 'unknown')
})

test('runningOnCloudflare：只有 navigator.userAgent 是 Cloudflare-Workers 才算', async () => {
  const { runningOnCloudflare } = await import('../src/lib/server/loginRateLimit.js')
  assert.equal(runningOnCloudflare(), false) // 本機 node
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Cloudflare-Workers' }, configurable: true })
  try { assert.equal(runningOnCloudflare(), true) } finally { desc ? Object.defineProperty(globalThis, 'navigator', desc) : delete globalThis.navigator }
})

test('球隊名稱白名單：擋逗號、括號、萬用字元、過長', () => {
  assert.equal(safeTeamName('統一獅'), '統一獅'); assert.equal(safeTeamName(' 台鋼雄鷹 '), '台鋼雄鷹')
  for (const bad of ['', 'a,home.eq.x', 'a)', '(a', 'a%', 'a*', 'x'.repeat(31), null, undefined, 5, '統一獅,away.neq.1', 'a.eq.b)or(c']) assert.equal(safeTeamName(bad), null, String(bad))
})

test('搜尋字串：拿掉會改變查詢結構的字元、限制長度', () => {
  assert.equal(sanitizeSearch('王,name.eq.x)'), '王 name.eq.x')
  assert.ok(!/[,()%*\\_"'`:]/.test(sanitizeSearch('a,b(c)d%e*f\\g_h"i\'j`k:l')))
  assert.equal(sanitizeSearch('x'.repeat(200)).length, 50); assert.equal(sanitizeSearch(null), ''); assert.equal(sanitizeSearch('  林 子偉 '), '林 子偉')
})

test('日期：格式、真實存在、範圍上限', () => {
  assert.equal(isIsoDate('2027-02-29'), false); assert.equal(isIsoDate('2028-02-29'), true)
  for (const bad of ['2027-1-1', '20270101', '', null, '2027-13-01', '2027-01-01T00:00:00Z']) assert.equal(isIsoDate(bad), false, String(bad))
  assert.equal(dateRangeError('2027-03-01', '2027-11-30'), null)
  assert.equal(dateRangeError('2027-01-01', '2028-01-06'), null) // 370 天
  assert.match(dateRangeError('2000-01-01', '2027-12-31'), /最多/)
  assert.match(dateRangeError('2027-05-02', '2027-05-01'), /不可早於/)
  assert.match(dateRangeError('x', '2027-05-01'), /格式/); assert.match(dateRangeError(undefined, undefined), /格式/)
})

test('推播 endpoint：只接受已知服務的 https 網址', () => {
  for (const ok of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x', 'https://web.push.apple.com/QabC'])
    assert.equal(isKnownPushEndpoint(ok), true, ok)
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evilfcm.googleapis.com.attacker.io/', 'https://user:pw@fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://169.254.169.254/latest', 'not a url', '', 'https://notpush.apple.com.evil.com'])
    assert.equal(isKnownPushEndpoint(bad), false, bad)
  assert.equal(isKnownPushEndpoint('https://fakefcm.googleapis.com/x'), false) // 只接受該網域本身或它的子網域
  assert.equal(isKnownPushEndpoint('https://xfcm.googleapis.com.evil/x'), false)
})

test('排程密鑰：正確才通過；沒設定、缺、錯、不同長度都擋', async () => {
  assert.equal(secretMatches('abc', 'abc'), true)
  for (const [p, s] of [['abd', 'abc'], ['ab', 'abc'], ['', 'abc'], [null, 'abc'], ['abc', ''], ['abc', undefined], [undefined, undefined]]) assert.equal(secretMatches(p, s), false, JSON.stringify([p, s]))
  const old = process.env.CPBL_INGEST_SECRET
  try {
    process.env.CPBL_INGEST_SECRET = 's3cret'
    const req = (h) => ({ headers: { get: (n) => h[n.toLowerCase()] ?? null } })
    assert.equal(requireCronSecret(req({ authorization: 'Bearer s3cret' })), null)
    for (const a of [undefined, 'Bearer wrong', 's3cret', 'bearer s3cret', 'Bearer ']) assert.equal(requireCronSecret(req(a === undefined ? {} : { authorization: a })).status, 401, String(a))
    delete process.env.CPBL_INGEST_SECRET
    assert.equal(requireCronSecret(req({ authorization: 'Bearer ' })).status, 401)
    assert.equal(requireCronSecret(req({ authorization: 'Bearer undefined' })).status, 401)
  } finally { if (old === undefined) delete process.env.CPBL_INGEST_SECRET; else process.env.CPBL_INGEST_SECRET = old }
})

// ── 信箱不分大小寫查詢 ──
const { findManagerByEmail, emailTaken, escapeLike } = await import('../src/lib/server/managerByEmail.js')
function fakeManagers(rows) {
  const seen = []
  return {
    seen,
    from: () => {
      let like = null, excl = null
      const q = {
        select(cols) { seen.push({ cols }); return q },
        ilike(_c, v) { like = v; return q }, neq(_c, v) { excl = v; return q }, limit() { return q },
        then(res) {
          const re = new RegExp('^' + like.replace(/\\(.)/g, '\u0001$1').replace(/[.*+?^${}()|[\]\\]/g, (m) => (m === '\\' ? m : '\\' + m)).replace(/%/g, '.*').replace(/_/g, '.').replace(/\u0001(.)/g, (_m, c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) + '$', 'i')
          seen.push({ like })
          return Promise.resolve({ data: rows.filter((r) => re.test(r.email_address) && r.manager_id !== excl), error: null }).then(res)
        },
      }
      return q
    },
  }
}
test('找帳號：大小寫不同也找得到；多筆時優先完全相同；一定帶 email_address 欄位', async () => {
  const db = fakeManagers([{ manager_id: 'a', email_address: 'Foo@Example.com' }, { manager_id: 'b', email_address: 'foo@example.com' }])
  assert.equal((await findManagerByEmail(db, 'foo@example.com', 'manager_id')).data.manager_id, 'b')
  assert.equal((await findManagerByEmail(db, 'Foo@Example.com', 'manager_id')).data.manager_id, 'a')
  assert.equal((await findManagerByEmail(db, 'FOO@EXAMPLE.COM', 'manager_id')).data.manager_id, 'a')
  assert.equal((await findManagerByEmail(db, 'nobody@example.com', 'manager_id')).data, null)
  assert.ok(db.seen.some((s) => s.cols === 'manager_id, email_address'))
  assert.deepEqual(await findManagerByEmail(db, '  ', 'manager_id'), { data: null, error: null })
})
test('找帳號：% 與 _ 不能當萬用字元', async () => {
  assert.equal(escapeLike('a%b_c\\d'), 'a\\%b\\_c\\\\d')
  const db = fakeManagers([{ manager_id: 'a', email_address: 'abc@x.com' }])
  assert.equal((await findManagerByEmail(db, 'a%c@x.com', 'manager_id')).data, null)
  assert.equal((await findManagerByEmail(db, '_bc@x.com', 'manager_id')).data, null)
})
test('改信箱的唯一性檢查：不分大小寫，排除自己', async () => {
  const db = fakeManagers([{ manager_id: 'a', email_address: 'Taken@Example.com' }, { manager_id: 'me', email_address: 'me@example.com' }])
  assert.equal(await emailTaken(db, 'taken@example.com', 'me'), true)
  assert.equal(await emailTaken(db, 'TAKEN@EXAMPLE.COM', 'me'), true)
  assert.equal(await emailTaken(db, 'me@example.com', 'me'), false)
  assert.equal(await emailTaken(db, 'free@example.com', 'me'), false)
})
