import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// #409：除錯用的 console.log 不要留在正式程式碼（使用者的瀏覽器開發者工具看得到）。console.error／warn 可以。
// 真的需要的診斷請用只在開發環境輸出的 debugLog；那一行以 `eslint-disable-next-line no-console` 標明理由。
const SRC = fileURLToPath(new URL('../src', import.meta.url))

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* files(p)
    else if (/\.(js|jsx|mjs)$/.test(name)) yield p
  }
}

test('src 沒有 console.log／debug／info（含被註解掉的除錯碼），除非明確標示 eslint-disable no-console', () => {
  const hits = []
  for (const f of files(SRC)) {
    const lines = readFileSync(f, 'utf8').split(/\r?\n/)
    lines.forEach((line, i) => {
      if (!/console\.(log|debug|info)\(/.test(line)) return
      if (/eslint-disable-next-line no-console/.test(lines[i - 1] || '')) return
      hits.push(`${f.slice(SRC.length + 1)}:${i + 1}`)
    })
  }
  assert.deepEqual(hits, [], '請刪掉，或改用 debugLog')
})
