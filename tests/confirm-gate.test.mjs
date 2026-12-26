import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// #410：站內確認對話框的問答邏輯，以及 src 不再使用瀏覽器內建的 confirm／alert。
const { normalizeConfirm, createConfirmGate } = await import('../src/lib/client/confirmGate.js')

test('normalizeConfirm：字串當 message；物件補預設值；空值用預設', () => {
  assert.deepEqual(normalizeConfirm('確定嗎？'), { message: '確定嗎？', title: '請確認', confirmText: '確定', cancelText: '返回', tone: 'primary' })
  assert.deepEqual(normalizeConfirm({ message: 'm', title: '刪除', tone: 'danger', confirmText: '' }), { message: 'm', title: '刪除', confirmText: '確定', cancelText: '返回', tone: 'danger' })
  assert.equal(normalizeConfirm(undefined).message, '')
  assert.equal(normalizeConfirm({ message: 0 }).message, '0')
})

test('createConfirmGate：確定 → true、取消 → false，並通知畫面開／關', async () => {
  const seen = []
  const gate = createConfirmGate((r) => seen.push(r && r.message))
  const p = gate.ask('a')
  assert.equal(gate.current.message, 'a')
  gate.settle(true)
  assert.equal(await p, true)
  assert.equal(gate.current, null)
  const q = gate.ask({ message: 'b' })
  gate.settle(false)
  assert.equal(await q, false)
  assert.deepEqual(seen, ['a', null, 'b', null])
})

test('createConfirmGate：新問題進來時，前一個當作取消；沒有問題時 settle 不出錯', async () => {
  const gate = createConfirmGate()
  const first = gate.ask('1')
  const second = gate.ask('2')
  assert.equal(await first, false)
  assert.equal(gate.current.message, '2')
  gate.settle(true)
  assert.equal(await second, true)
  assert.doesNotThrow(() => gate.settle(true))
})

test('src 不再使用瀏覽器內建的 confirm／alert（要確認請用 useConfirm，提示請用 notify）', () => {
  const SRC = fileURLToPath(new URL('../src', import.meta.url))
  const hits = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(js|jsx|mjs)$/.test(name)) {
        readFileSync(p, 'utf8').split(/\r?\n/).forEach((line, i) => {
          if (/(^|[^.\w])(window\.)?(alert|confirm)\(/.test(line) && !/^\s*(\/\/|\*)/.test(line)) hits.push(`${p.slice(SRC.length + 1)}:${i + 1}`)
        })
      }
    }
  }
  walk(SRC)
  assert.deepEqual(hits, [])
})
