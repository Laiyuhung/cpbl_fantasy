import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { authLinks } from '../src/lib/shared/authLinks.js'

// #461：404 頁與使用教學頁的「登入」按鈕依登入狀態顯示（已登入不顯示）。
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('已登入：不顯示登入、註冊，主要按鈕是回首頁', () => {
  assert.deepEqual(authLinks({ loggedIn: true }), { state: 'in', showLogin: false, showRegister: false, primary: 'home' })
})

test('沒登入：顯示登入與註冊，404 頁的主要按鈕是登入', () => {
  assert.deepEqual(authLinks({ loggedIn: false }), { state: 'out', showLogin: true, showRegister: true, primary: 'login' })
})

test('還不知道（掛載前、伺服器端渲染）：只放回首頁，不顯示登入（已登入的人不會看到一閃而過的登入）', () => {
  for (const arg of [{ loggedIn: null }, { loggedIn: undefined }, {}, undefined]) {
    assert.deepEqual(authLinks(arg), { state: 'unknown', showLogin: false, showRegister: false, primary: 'home' }, JSON.stringify(arg))
  }
  // 只有明確的 false 才算沒登入（0、空字串之類不能被當成沒登入）
  for (const loggedIn of [0, '', 'false']) assert.equal(authLinks({ loggedIn }).state, 'unknown', String(loggedIn))
})

test('404 頁與教學頁外框用 AuthAwareLinks，不再把登入連結寫死', () => {
  const nf = read('src/app/not-found.js')
  const shell = read('src/components/guide/GuideShell.js')
  assert.match(nf, /<AuthAwareLinks variant="notfound"/)
  assert.match(shell, /<AuthAwareLinks variant="guide"/)
  for (const [name, src] of [['not-found.js', nf], ['GuideShell.js', shell]]) {
    assert.doesNotMatch(src, /href="\/login"/, `${name} 不能寫死登入連結`)
  }
})

test('兩個頁面維持靜態產生：不在伺服器端讀 cookie／headers，也沒有 dynamic 設定', () => {
  for (const f of ['src/app/not-found.js', 'src/components/guide/GuideShell.js', 'src/app/guide/page.js', 'src/app/guide/[slug]/page.js']) {
    const src = read(f).replace(/\/\/.*$/gm, '')
    assert.doesNotMatch(src, /from 'next\/headers'|cookies\(\)|headers\(\)/, `${f} 不能讀 cookie／headers（會變成動態頁）`)
    assert.doesNotMatch(src, /export const dynamic\s*=\s*['"]force-dynamic/, `${f} 不能是 force-dynamic`)
  }
})

test('AuthAwareLinks：client 元件，掛載後才讀登入狀態，用 isLoggedIn() 與 authLinks()', () => {
  const src = read('src/components/AuthAwareLinks.js')
  assert.match(src, /^'use client'/)
  assert.match(src, /useState\(null\)/, '初始狀態是「還不知道」（null）')
  assert.match(src, /useEffect\(\(\) => \{ setLoggedIn\(isLoggedIn\(\)\) \}, \[\]\)/, '掛載後才讀 cookie')
  assert.match(src, /authLinks\(\{ loggedIn: useLoggedIn\(\) \}\)/)
  assert.match(src, /plan\.showLogin &&/, '登入連結由 authLinks 的結果決定')
  // 「回首頁」永遠在最右邊：登入、註冊補上時它不會移位
  const guide = src.slice(src.indexOf('data-testid="guide-auth-links"'))
  assert.ok(guide.indexOf('href="/login"') < guide.indexOf('href="/register"') && guide.indexOf('href="/register"') < guide.indexOf('href="/home"'))
})
