import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fail } from '../src/lib/server/handler.js'

test('fail(status, error, extra)：狀態碼在前、額外欄位併入回應', async () => {
  const r = fail(409, '衝突', { blocked: [1], rowErrors: { a: 'x' } })
  assert.equal(r.status, 409)
  assert.deepEqual(await r.json(), { success: false, error: '衝突', blocked: [1], rowErrors: { a: 'x' } })
  const plain = fail(400, '不正確')
  assert.deepEqual(await plain.json(), { success: false, error: '不正確' })
})

test('route 不再自己定義參數順序相反的 fail／jsonError／bad（統一用 handler.fail）', () => {
  const out = spawnSync('git', ['grep', '-nE', '(const|function) (fail|jsonError|bad)\\b', '--', 'src/app/api', 'src/lib'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
  // handler.js 本身的 fail 是唯一定義
  assert.deepEqual(out.filter((l) => !l.startsWith('src/lib/server/handler.js:')), [])
})
