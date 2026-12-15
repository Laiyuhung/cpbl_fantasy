import test from 'node:test'
import assert from 'node:assert/strict'
import { isForeigner } from '../src/lib/shared/playerStatus.js'

test('isForeigner：資料庫約束只有 local／foreigner；不分大小寫、忽略空白', () => {
  assert.equal(isForeigner({ identity: 'foreigner' }), true)
  assert.equal(isForeigner('foreigner'), true)
  assert.equal(isForeigner({ identity: 'Foreigner' }), true) // 舊程式有些地方寫成大寫
  assert.equal(isForeigner(' FOREIGNER '), true)
  assert.equal(isForeigner({ identity: 'local' }), false)
  assert.equal(isForeigner('local'), false)
})

test('isForeigner：空值、沒有 identity、不認識的值都不是外籍', () => {
  for (const v of [null, undefined, '', {}, { identity: null }, { identity: undefined }, 'F', 'foreign', 0, [], { identity: 42 }]) assert.equal(isForeigner(v), false, JSON.stringify(v))
})

test('原始碼裡不再有區分大小寫或自創縮寫的外籍判斷（#183）', async () => {
  const { execFileSync } = await import('node:child_process')
  let out = ''
  try {
    out = execFileSync('git', ['grep', '-nE', "=== 'Foreigner'|=== 'F'|=== 'foreign'|=== 'f'|identity\\.ilike\\.f", '--', 'src'], { encoding: 'utf8' })
  } catch (error) {
    if (error.status !== 1) throw error // git grep 1 代表沒有符合的行
  }
  assert.equal(out.trim(), '', out)
})
