import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'

// #411：robots.txt 規則、中文 404／錯誤頁、metadata 描述。
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const { default: robots } = await import('../src/app/robots.js')
const { ROBOTS_ALLOW, ROBOTS_DISALLOW } = await import('../src/lib/shared/robotsRules.js')

const covers = (rule, path) => path === rule || path.startsWith(rule.endsWith('/') ? rule : `${rule}/`)
// robots.txt 的比對：取最長（最具體）的符合規則；同長度時 Allow 優先（Google 的規則）
function allowed(path) {
  const hits = [
    ...ROBOTS_ALLOW.filter((r) => r === '/' || covers(r, path)).map((r) => ({ r, ok: true })),
    ...ROBOTS_DISALLOW.filter((r) => covers(r, path)).map((r) => ({ r, ok: false })),
  ].sort((a, b) => b.r.length - a.r.length || (b.ok ? 1 : -1))
  return hits[0]?.ok ?? true
}

test('robots：公開頁可抓，後台、API、登入後的路徑不能抓', () => {
  for (const p of ['/', '/public_league', '/public_league/abc', '/announcements']) assert.equal(allowed(p), true, p)
  for (const p of ['/admin', '/admin/cron-health', '/api/login', '/league/abc/roster', '/home', '/profile', '/create_league']) assert.equal(allowed(p), false, p)
})

test('robots：回傳格式（單一 * 規則，allow／disallow 就是共用清單）', () => {
  const { rules } = robots()
  assert.equal(rules.length, 1)
  assert.equal(rules[0].userAgent, '*')
  assert.deepEqual(rules[0].allow, ROBOTS_ALLOW)
  assert.deepEqual(rules[0].disallow, ROBOTS_DISALLOW)
})

test('robots：disallow／allow 的每個路徑（除了 /）都真的存在於 src/app（避免改了目錄名卻忘了更新）', () => {
  for (const r of [...ROBOTS_DISALLOW, ...ROBOTS_ALLOW.filter((x) => x !== '/')]) {
    assert.ok(existsSync(new URL(`../src/app${r}`, import.meta.url)), r)
  }
})

test('metadata 描述是中文，並和 manifest 一致', () => {
  assert.match(read('src/app/layout.js'), /description: '中華職棒 Fantasy 棒球'/)
  assert.equal(JSON.parse(read('public/manifest.webmanifest')).description, '中華職棒 Fantasy 棒球')
})

test('中間件不攔 /robots.txt（維護模式時搜尋引擎也拿得到）', () => {
  assert.match(read('src/middleware.js'), /manifest\.webmanifest\|robots\.txt\|icons\//)
})

test('404／錯誤頁：中文、有回首頁，不顯示錯誤的技術細節', () => {
  const nf = read('src/app/not-found.js')
  assert.match(nf, /找不到這個頁面/)
  assert.match(nf, /href="\/home"/)
  for (const f of ['src/app/error.js', 'src/app/global-error.js']) {
    const src = read(f)
    assert.match(src, /^'use client'/, `${f} 必須是 client component`)
    assert.match(src, /重新整理/)
    assert.match(src, /href="\/home"/)
    assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ''), /error\.(message|stack|digest)|\{\s*error\b|\(\s*\{\s*error/, `${f} 不能把錯誤內容印給使用者`)
  }
  assert.match(read('src/app/global-error.js'), /<html[\s\S]*<body/, 'global-error 要自己輸出 html／body')
})
