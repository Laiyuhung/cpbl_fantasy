import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as espree from 'espree'

// #552：根 layout 用 title.template 自動加「｜CPBL Fantasy」後綴。
// 各頁（含 not-found、巢狀 layout、generateMetadata）的 title 只寫頁名，自己再帶站名就會變成「使用教學｜CPBL Fantasy｜CPBL Fantasy」。
const SITE = 'CPBL Fantasy'
const APP_DIR = fileURLToPath(new URL('../src/app', import.meta.url))
const ROOT_LAYOUT = join(APP_DIR, 'layout.js')
const read = (p) => readFileSync(p, 'utf8')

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
// title 是物件時：absolute 本來就不套 template，可以寫全名；default／template 要檢查
export function pageTitles(source) {
  const ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } })
  const objects = []
  const returnsOf = (node) => {
    if (!node || typeof node.type !== 'string') return
    if (node.type === 'ReturnStatement' && node.argument?.type === 'ObjectExpression') objects.push(node.argument)
    if (node.type === 'ArrowFunctionExpression' && node.body.type === 'ObjectExpression') objects.push(node.body)
    for (const k of Object.keys(node)) {
      const v = node[k]
      if (Array.isArray(v)) v.forEach(returnsOf)
      else if (v && typeof v.type === 'string') returnsOf(v)
    }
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
      returnsOf(decl.body)
    }
  }
  const titles = []
  for (const obj of objects) {
    for (const prop of obj.properties) {
      if (prop.type !== 'Property' || (prop.key.name ?? prop.key.value) !== 'title') continue
      if (prop.value.type === 'ObjectExpression') {
        for (const inner of prop.value.properties) {
          const key = inner.key?.name ?? inner.key?.value
          if (key === 'absolute') continue
          const s = stringOf(inner.value)
          if (s !== null) titles.push(s)
        }
      } else {
        const s = stringOf(prop.value)
        if (s !== null) titles.push(s)
      }
    }
  }
  return titles
}

test('根 layout 的 title.template 會自動加站名後綴', () => {
  assert.match(read(ROOT_LAYOUT), /template: '%s｜CPBL Fantasy'/)
})

test('pageTitles：抓得到 metadata、generateMetadata（function／arrow）的最上層 title；absolute 與 openGraph.title 不算', () => {
  assert.deepEqual(pageTitles("export const metadata = { title: 'A｜CPBL Fantasy', openGraph: { title: 'X' } }"), ['A｜CPBL Fantasy'])
  assert.deepEqual(pageTitles('export async function generateMetadata() { if (x) return {}; return { title: `${c.title}｜CPBL Fantasy` } }'), ['${}｜CPBL Fantasy'])
  assert.deepEqual(pageTitles("export const generateMetadata = async () => ({ title: 'B' })"), ['B'])
  assert.deepEqual(pageTitles("export const metadata = { title: { absolute: 'CPBL Fantasy 全名', default: 'C' } }"), ['C'])
  assert.deepEqual(pageTitles("export const metadata = { description: 'x' }"), [])
})

test('除了根 layout，src/app 各頁的 title 都不能自己帶「CPBL Fantasy」（根 template 會再加一次）', () => {
  const offenders = []
  let checked = 0
  for (const file of listJs(APP_DIR)) {
    if (file === ROOT_LAYOUT) continue
    const src = read(file)
    if (!/\b(metadata|generateMetadata)\b/.test(src)) continue
    for (const t of pageTitles(src)) {
      checked++
      if (t.includes(SITE)) offenders.push(`${relative(APP_DIR, file)}: ${t}`)
    }
  }
  assert.ok(checked >= 3, `只找到 ${checked} 個頁面 title，掃描可能失效`)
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
