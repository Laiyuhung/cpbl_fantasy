import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as espree from 'espree'

// #552：根 layout 用 title.template 自動加「｜CPBL Fantasy」後綴。
// 各頁（含 not-found、巢狀 layout、generateMetadata）的 title 只寫頁名，自己再帶站名就會變成「使用教學｜CPBL Fantasy｜CPBL Fantasy」。
const SITE = 'CPBL Fantasy'
const APP_DIR = fileURLToPath(new URL('../src/app', import.meta.url))
const ROOT_LAYOUT = join(APP_DIR, 'layout.js')
const read = (p) => readFileSync(p, 'utf8')
// Windows 的 relative() 用反斜線，統一成 /，才能和預期的路徑比對
const toPosix = (p) => p.replaceAll('\\', '/')
const appPath = (file) => toPosix(relative(APP_DIR, file))

function listJs(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = join(dir, d.name)
    if (d.isDirectory()) return listJs(p)
    return /\.(js|jsx|mjs)$/.test(d.name) ? [p] : []
  })
}

// 字串常值、樣板字串（只取固定的文字部分）都算
function stringOf(node) {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node?.type === 'TemplateLiteral') return node.quasis.map((q) => q.value.cooked).join('${}')
  return null
}

// 找出 metadata 物件／generateMetadata 回傳物件「最上層」的 title（openGraph.title 等不吃根 template，不算）
// 回傳 { objects: 找到幾個 metadata 物件, titles: [{ text, absolute }] }
// title 是物件時：absolute 本來就不套 template，可以寫全名（標記 absolute: true）；default／template 要檢查
const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])
export function metadataInfo(source) {
  const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } })
  const objects = []
  // 回傳的是物件，或三元運算式（兩個分支都算，可以巢狀）
  const collect = (expr) => {
    if (expr?.type === 'ObjectExpression') objects.push(expr)
    else if (expr?.type === 'ConditionalExpression') { collect(expr.consequent); collect(expr.alternate) }
  }
  // 只收 generateMetadata 自己的 return；巢狀函式（例如組 openGraph 的 helper）的回傳不是頁面 metadata，不往下找
  // 已知限制：透過函式間接回傳（return f()、return buildMeta(x)）看不到物件內容，這是靜態分析掃不到的，目前網站沒有這種寫法
  const walk = (node) => {
    if (!node || typeof node.type !== 'string' || FUNCTION_TYPES.has(node.type)) return
    if (node.type === 'ReturnStatement') collect(node.argument)
    for (const k of Object.keys(node)) {
      const v = node[k]
      if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v.type === 'string') walk(v)
    }
  }
  const returnsOf = (fn) => {
    if (!fn || !FUNCTION_TYPES.has(fn.type)) return
    if (fn.body.type === 'BlockStatement') walk(fn.body)
    else collect(fn.body)
  }
  for (const stmt of ast.body) {
    if (stmt.type !== 'ExportNamedDeclaration' || !stmt.declaration) continue
    const decl = stmt.declaration
    if (decl.type === 'VariableDeclaration') {
      for (const d of decl.declarations) {
        if (d.id.name === 'metadata' && d.init?.type === 'ObjectExpression') objects.push(d.init)
        if (d.id.name === 'generateMetadata') returnsOf(d.init)
      }
    } else if (decl.type === 'FunctionDeclaration' && decl.id?.name === 'generateMetadata') {
      returnsOf(decl)
    }
  }
  const titles = []
  for (const obj of objects) {
    for (const prop of obj.properties) {
      if (prop.type !== 'Property' || (prop.key.name ?? prop.key.value) !== 'title') continue
      if (prop.value.type === 'ObjectExpression') {
        for (const inner of prop.value.properties) {
          const key = inner.key?.name ?? inner.key?.value
          const text = stringOf(inner.value)
          if (text !== null) titles.push({ text, absolute: key === 'absolute' })
        }
      } else {
        const text = stringOf(prop.value)
        if (text !== null) titles.push({ text, absolute: false })
      }
    }
  }
  return { objects: objects.length, titles }
}

// 會套上根 template 的 title（absolute 除外）
export const pageTitles = (source) => metadataInfo(source).titles.filter((t) => !t.absolute).map((t) => t.text)

test('根 layout 的 title.template 會自動加站名後綴', () => {
  assert.match(read(ROOT_LAYOUT), /template: '%s｜CPBL Fantasy'/)
})

test('pageTitles：抓得到 metadata、generateMetadata（function／arrow）的最上層 title；absolute 與 openGraph.title 不算', () => {
  assert.deepEqual(pageTitles("export const metadata = { title: 'A｜CPBL Fantasy', openGraph: { title: 'X' } }"), ['A｜CPBL Fantasy'])
  assert.deepEqual(pageTitles('export async function generateMetadata() { if (x) return {}; return { title: `${c.title}｜CPBL Fantasy` } }'), ['${}｜CPBL Fantasy'])
  assert.deepEqual(pageTitles("export const generateMetadata = async () => ({ title: 'B' })"), ['B'])
  assert.deepEqual(pageTitles("export const generateMetadata = async () => { return { title: 'B2' } }"), ['B2'])
  assert.deepEqual(pageTitles("export const metadata = { title: { absolute: 'CPBL Fantasy 全名', default: 'C' } }"), ['C'])
  assert.deepEqual(pageTitles("export const metadata = { description: 'x' }"), [])
})

test('pageTitles：generateMetadata 裡巢狀函式的回傳（例如組 openGraph 的 helper）不算頁面 title', () => {
  const src = `export function generateMetadata() {
    const f = () => ({ title: 'social | CPBL Fantasy' })
    function g() { return { title: 'helper | CPBL Fantasy' } }
    return { title: 'Chapter', openGraph: f(), twitter: g() }
  }`
  assert.deepEqual(pageTitles(src), ['Chapter'])
})

test('pageTitles：return 三元運算式時，兩個分支的 title 都要檢查', () => {
  const src = `export function generateMetadata() {
    if (!x) return {}
    return y
      ? { title: '章節｜CPBL Fantasy' }
      : { title: '章節' }
  }`
  assert.deepEqual(pageTitles(src), ['章節｜CPBL Fantasy', '章節'])
  assert.deepEqual(pageTitles("export const generateMetadata = () => (a ? { title: 'A' } : b ? { title: 'B' } : { title: 'C' })"), ['A', 'B', 'C'])
})

test('已知限制：透過 helper 間接回傳（return f()）看不到標題；記錄在這裡，改成支援時要更新這個測試', () => {
  const src = `export function generateMetadata() {
    const f = () => ({ title: '章節｜CPBL Fantasy' })
    if (!x) return {}
    return f()
  }`
  assert.deepEqual(pageTitles(src), [])
})

test('路徑比對：Windows 的反斜線路徑會統一成 /', () => {
  assert.equal(toPosix(win32.relative('C:\\repo\\src\\app', 'C:\\repo\\src\\app\\guide\\[slug]\\page.js')), 'guide/[slug]/page.js')
})

test('metadataInfo：合法的 absolute title 仍算「有掃到 metadata」，只是不列入要套後綴的 title', () => {
  const info = metadataInfo("export const metadata = { title: { absolute: '積分與等級｜CPBL Fantasy' } }")
  assert.equal(info.objects, 1)
  assert.deepEqual(info.titles, [{ text: '積分與等級｜CPBL Fantasy', absolute: true }])
  assert.deepEqual(pageTitles("export const metadata = { title: { absolute: '積分與等級｜CPBL Fantasy' } }"), [])
})

test('除了根 layout，src/app 各頁的 title 都不能自己帶「CPBL Fantasy」（根 template 會再加一次）', () => {
  const offenders = []
  const scannedFiles = []
  for (const file of listJs(APP_DIR)) {
    if (file === ROOT_LAYOUT) continue
    const src = read(file)
    if (!/\b(metadata|generateMetadata)\b/.test(src)) continue
    const info = metadataInfo(src)
    if (info.objects > 0) scannedFiles.push(appPath(file))
    for (const t of info.titles) {
      if (!t.absolute && t.text.includes(SITE)) offenders.push(`${appPath(file)}: ${t.text}`)
    }
  }
  // 掃描完整性：用「找到 metadata 的檔案」判斷，不看要套後綴的 title 數量（頁面改用合法 absolute 不該讓這裡失敗）
  for (const f of ['guide/page.js', 'guide/[slug]/page.js', 'not-found.js']) {
    assert.ok(scannedFiles.includes(f), `沒掃到 ${f} 的 metadata，掃描可能失效（目前：${scannedFiles.join(', ')}）`)
  }
  assert.deepEqual(offenders, [])
})

test('教學目錄與 404 套上 template 後，站名只出現一次', () => {
  const apply = (t) => '%s｜CPBL Fantasy'.replace('%s', t)
  for (const f of ['guide/page.js', 'not-found.js']) {
    const [t] = pageTitles(read(join(APP_DIR, f)))
    assert.ok(t, `${f} 沒有 title`)
    assert.equal(apply(t).split(SITE).length - 1, 1, `${f}：${apply(t)}`)
  }
  assert.equal(pageTitles(read(join(APP_DIR, 'guide/page.js')))[0], '使用教學')
})
