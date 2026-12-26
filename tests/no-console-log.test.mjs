import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// #409／#428：除錯用的 console.log 不要留在正式程式碼（使用者的瀏覽器開發者工具看得到）。console.error／warn 可以。
// 真的需要的診斷請用只在開發環境輸出的 debugLog；那一行以 `eslint-disable-next-line no-console` 標明理由。
// eslint 的 no-console 是第一層（error），這個測試是第二層。
const SRC = fileURLToPath(new URL('../src', import.meta.url))

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* files(p)
    else if (/\.(js|jsx|mjs)$/.test(name)) yield p
  }
}

// 整份檔案做比對（不是逐行），所以 console 與 .log 拆成兩行的寫法也抓得到；豁免只看「命中那一行的前一行」
const CONSOLE_LOG = /console\s*\.\s*(log|debug|info)\s*\(/g
const NEWLINE = /\r?\n/

export function findConsoleLogs(source) {
  const lines = source.split(NEWLINE)
  const hits = []
  for (const m of source.matchAll(CONSOLE_LOG)) {
    const line = source.slice(0, m.index).split(NEWLINE).length // 1-based
    if (/eslint-disable-next-line no-console/.test(lines[line - 2] || '')) continue
    hits.push(line)
  }
  return hits
}

test('findConsoleLogs：單行、拆行、註解掉的都抓得到；前一行有 eslint-disable-next-line no-console 才豁免', () => {
  assert.deepEqual(findConsoleLogs('a()\nconsole.log(1)\n'), [2])
  assert.deepEqual(findConsoleLogs('console.\nlog(1)'), [1])
  assert.deepEqual(findConsoleLogs('console\n  .debug (1)'), [1])
  assert.deepEqual(findConsoleLogs('// console.info("x")'), [1])
  assert.deepEqual(findConsoleLogs('x\r\nconsole.log(1)\r\n'), [2])
  assert.deepEqual(findConsoleLogs('// eslint-disable-next-line no-console\nconsole.log(1)'), [])
  assert.deepEqual(findConsoleLogs('console.error(1); console.warn(2)'), [])
})

test('src 沒有 console.log／debug／info（含被註解掉的除錯碼），除非明確標示 eslint-disable no-console', () => {
  const hits = []
  for (const f of files(SRC)) {
    for (const line of findConsoleLogs(readFileSync(f, 'utf8'))) hits.push(`${f.slice(SRC.length + 1)}:${line}`)
  }
  assert.deepEqual(hits, [], '請刪掉，或改用 debugLog')
})
