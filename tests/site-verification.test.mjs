import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as espree from 'espree'

// Google Search Console 用 HTML 標記驗證網站擁有權：根 layout 的 metadata.verification.google
// 會讓 Next.js 在每頁 <head> 輸出 <meta name="google-site-verification" content="...">。拿掉或改錯，Search Console 會失去驗證。
const ROOT_LAYOUT = fileURLToPath(new URL('../src/app/layout.js', import.meta.url))
const GOOGLE_SITE_VERIFICATION = 'XzgmWt771XAUAkrRoGgtU-Du2Zsnc-VUaGlhCI-dP7k'

function rootMetadata() {
  const ast = espree.parse(readFileSync(ROOT_LAYOUT, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } })
  for (const stmt of ast.body) {
    if (stmt.type !== 'ExportNamedDeclaration' || stmt.declaration?.type !== 'VariableDeclaration') continue
    for (const d of stmt.declaration.declarations) {
      if (d.id.name === 'metadata' && d.init?.type === 'ObjectExpression') return d.init
    }
  }
  return null
}

const prop = (obj, name) => obj?.properties.find((p) => p.type === 'Property' && (p.key.name ?? p.key.value) === name)?.value

test('根 layout 的 metadata 帶 Google Search Console 驗證碼', () => {
  const metadata = rootMetadata()
  assert.ok(metadata, '根 layout 找不到 export const metadata')
  const verification = prop(metadata, 'verification')
  assert.equal(verification?.type, 'ObjectExpression', 'metadata.verification 應該是物件')
  const google = prop(verification, 'google')
  assert.equal(google?.type, 'Literal')
  assert.equal(google.value, GOOGLE_SITE_VERIFICATION)
})
