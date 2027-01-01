import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import * as espree from 'espree'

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
  for (const p of ['/', '/public_league', '/public_league/abc', '/announcements', '/guide', '/guide/account']) assert.equal(allowed(p), true, p)
  for (const p of ['/admin', '/admin/cron-health', '/api/login', '/league/abc/roster', '/home', '/profile', '/create_league']) assert.equal(allowed(p), false, p)
})

test('robots：公開的 /notifications/guide 可抓（比 /notifications 更具體的 Allow 要贏）；帶一次性 token 的頁面與維護頁不能抓', () => {
  assert.equal(allowed('/notifications'), false)
  assert.equal(allowed('/notifications/guide'), true)
  for (const p of ['/reset-password', '/verify-email', '/unlock-login', '/maintenance']) assert.equal(allowed(p), false, p)
})

test('robots：沒有「Allow 和 Disallow 完全相同」的矛盾規則', () => {
  for (const r of ROBOTS_ALLOW) assert.equal(ROBOTS_DISALLOW.includes(r), false, r)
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

test('metadata 標題與描述是中文、帶關鍵字；不能在根 layout 設 canonical（會讓每一頁都指向首頁）', () => {
  const layout = read('src/app/layout.js')
  assert.match(layout, /default: 'CPBL Fantasy｜中華職棒 Fantasy 棒球'/)
  assert.match(layout, /description: '[^']*中華職棒[^']*Fantasy[^']*'/)
  assert.doesNotMatch(layout, /canonical/)
  assert.equal(JSON.parse(read('public/manifest.webmanifest')).description, '中華職棒 Fantasy 棒球')
})

test('sitemap 只列 robots 允許抓的公開頁，robots 指向 sitemap', async () => {
  const { default: sitemap } = await import('../src/app/sitemap.js')
  const { default: robots } = await import('../src/app/robots.js')
  const urls = sitemap().map((x) => new URL(x.url).pathname)
  assert.ok(urls.includes('/') && urls.includes('/guide') && urls.includes('/public_league'))
  for (const p of urls) {
    assert.equal(ROBOTS_DISALLOW.some((d) => p === d || p.startsWith(d + '/')) && !ROBOTS_ALLOW.some((a) => a !== '/' && (p === a || p.startsWith(a + '/'))), false, `${p} 不該出現在 sitemap`)
  }
  assert.match(robots().sitemap, /\/sitemap\.xml$/)
})

test('中間件只精確放行 /robots.txt（維護模式時搜尋引擎也拿得到；/robots.txt.bak 之類不跳過中間件）', () => {
  const src = read('src/middleware.js')
  const m = /matcher:\s*\['([^']+)'\]/.exec(src)
  assert.ok(m, '找不到 matcher')
  // 檔案裡的字串字面值要先還原跳脫（'\\.' → '\.'），再用和 Next 相同的方式包成 regex 比對
  const inner = m[1].replace(/\\\\/g, '\\')
  const re = new RegExp(`^${inner}$`)
  for (const p of ['/robots.txt', '/favicon.ico', '/sw.js', '/manifest.webmanifest']) assert.equal(re.test(p), false, `${p} 不該經過中間件`)
  for (const p of ['/robots.txt.bak', '/robots.txt/x', '/robots-txt', '/xrobots.txt', '/home', '/maintenance', '/api/login']) assert.equal(re.test(p), true, `${p} 要經過中間件`)
})

// 錯誤頁會不會把錯誤內容印給使用者：用 AST 檢查，不靠字串比對（改變數名稱、用 props.error 都躲不掉）。
// 規則：頁面元件（default export）的參數裡，除了 reset 以外的東西都視為「錯誤內容」；它們不能出現在回傳的 JSX 裡。
//   · ({ error, reset })、({ reset, err })、({ error: e })  → 除了 reset 的綁定名稱都不能在 JSX 裡被引用
//   · (props)  → JSX 裡只能用 props.reset，其他（props.error…）不行
export function leaksErrorDetails(source) {
  const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } })
  const decl = ast.body.find((n) => n.type === 'ExportDefaultDeclaration')
  if (!decl) throw new Error('找不到 default export')
  const fn = decl.declaration
  const param = fn.params[0]
  const unsafe = new Set()
  let isProps = false
  if (param?.type === 'Identifier') { unsafe.add(param.name); isProps = true }
  else if (param?.type === 'ObjectPattern') {
    for (const prop of param.properties) {
      if (prop.type === 'RestElement') { unsafe.add(prop.argument.name); continue }
      const key = prop.key?.name ?? prop.key?.value
      if (key === 'reset') continue
      const v = prop.value.type === 'AssignmentPattern' ? prop.value.left : prop.value
      if (v.type === 'Identifier') unsafe.add(v.name)
    }
  }
  if (unsafe.size === 0) return false
  let leaked = false
  const visit = (node, inJsx, parent, key) => {
    if (!node || typeof node.type !== 'string' || leaked) return
    const nowJsx = inJsx || node.type === 'JSXElement' || node.type === 'JSXFragment'
    if (nowJsx && node.type === 'Identifier' && unsafe.has(node.name)) {
      const isMemberProp = parent?.type === 'MemberExpression' && key === 'property' && !parent.computed
      const isObjKey = parent?.type === 'Property' && key === 'key' && !parent.computed
      const isResetOnProps = isProps && parent?.type === 'MemberExpression' && key === 'object' && parent.property?.name === 'reset' && !parent.computed
      if (!isMemberProp && !isObjKey && !isResetOnProps) leaked = true
    }
    for (const k of Object.keys(node)) {
      const v = node[k]
      if (Array.isArray(v)) v.forEach((c) => visit(c, nowJsx, node, k))
      else if (v && typeof v.type === 'string') visit(v, nowJsx, node, k)
    }
  }
  visit(fn.body, false, fn, 'body')
  return leaked
}

test('leaksErrorDetails：各種寫法都抓得到（改名、props、字串化），沒用到錯誤內容的不誤判', () => {
  const wrap = (params, jsx) => `export default function P(${params}) { return (<div>${jsx}</div>) }`
  const leaks = [
    ['{ error, reset }', '{error.message}'],
    ['{ error, reset }', '{String(error)}'],
    ['{ error, reset }', '<p title={error.digest}>x</p>'],
    ['{ reset, err }', '{err.message}'],
    ['{ error: e, reset }', '{e.stack}'],
    ['{ error = {}, reset }', '{error.message}'],
    ['props', '{props.error.message}'],
    ['props', '{JSON.stringify(props)}'],
    ['{ reset, ...rest }', '{rest.error.message}'],
  ]
  for (const [params, jsx] of leaks) assert.equal(leaksErrorDetails(wrap(params, jsx)), true, `${params} / ${jsx}`)
  const safe = [
    ['{ reset }', '<button onClick={() => reset()}>x</button>'],
    ['{ error, reset }', '<button onClick={() => reset()}>x</button>'],
    ['props', '<button onClick={() => props.reset()}>x</button>'],
    ['', '<p>x</p>'],
  ]
  for (const [params, jsx] of safe) assert.equal(leaksErrorDetails(wrap(params, jsx)), false, `${params} / ${jsx}`)
})

test('404／錯誤頁：中文、有回首頁，不顯示錯誤的技術細節', () => {
  const nf = read('src/app/not-found.js')
  assert.match(nf, /找不到這個頁面/)
  assert.match(nf, /<AuthAwareLinks variant="notfound"/) // 按鈕（含回首頁）由 AuthAwareLinks 依登入狀態決定
  assert.match(read('src/components/AuthAwareLinks.js'), /href="\/home"/)
  for (const f of ['src/app/error.js', 'src/app/global-error.js']) {
    const src = read(f)
    assert.match(src, /^'use client'/, `${f} 必須是 client component`)
    assert.match(src, /重新整理/)
    assert.match(src, /href="\/home"/)
    assert.equal(leaksErrorDetails(src), false, `${f} 不能把錯誤內容印給使用者`)
  }
  assert.match(read('src/app/global-error.js'), /<html[\s\S]*<body/, 'global-error 要自己輸出 html／body')
})
