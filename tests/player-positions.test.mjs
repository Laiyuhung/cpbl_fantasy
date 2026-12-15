import test from 'node:test'
import assert from 'node:assert/strict'
import { getPositionMap, defaultPositionList } from '../src/lib/server/playerPositions.js'

// 最小假 supabase：from(view).select().in('player_id', ids) → { data, error }
function fake({ batter = {}, pitcher = {}, fail = null } = {}) {
  const calls = []
  return {
    calls,
    from(view) {
      return {
        select: () => ({
          in: (_col, ids) => {
            calls.push({ view, n: ids.length })
            if (fail === view) return Promise.resolve({ data: null, error: new Error('boom') })
            const src = view === 'v_batter_positions' ? batter : pitcher
            return Promise.resolve({ data: ids.filter((i) => src[i]).map((i) => ({ player_id: i, position_list: src[i] })), error: null })
          },
        }),
      }
    },
  }
}

test('getPositionMap：沒有 id 不查詢；重複與空值會去掉', async () => {
  const db = fake()
  assert.deepEqual(await getPositionMap(db, []), {})
  assert.deepEqual(await getPositionMap(db, null), {})
  assert.equal(db.calls.length, 0)
  await getPositionMap(db, ['a', 'a', null, 'b'])
  assert.deepEqual(db.calls.map((c) => c.n), [2, 2])
})

test('getPositionMap：合併打者與投手，二刀流以投手為準', async () => {
  const db = fake({ batter: { a: '1B,DH', c: 'OF' }, pitcher: { b: 'SP', c: 'RP' } })
  assert.deepEqual(await getPositionMap(db, ['a', 'b', 'c', 'd']), { a: '1B,DH', b: 'SP', c: 'RP' })
})

test('getPositionMap：id 很多時分批（每批 100），兩個 view 各查一遍', async () => {
  const db = fake()
  await getPositionMap(db, Array.from({ length: 250 }, (_, i) => `p${i}`))
  const bat = db.calls.filter((c) => c.view === 'v_batter_positions').map((c) => c.n)
  const pit = db.calls.filter((c) => c.view === 'v_pitcher_positions').map((c) => c.n)
  assert.deepEqual(bat, [100, 100, 50])
  assert.deepEqual(pit, [100, 100, 50])
})

test('getPositionMap：任一 view 查詢失敗就丟出', async () => {
  await assert.rejects(getPositionMap(fake({ fail: 'v_pitcher_positions' }), ['a']), /boom/)
  await assert.rejects(getPositionMap(fake({ fail: 'v_batter_positions' }), ['a']), /boom/)
})

test('defaultPositionList：投手 P、其他 Util', () => {
  assert.equal(defaultPositionList('pitcher'), 'P')
  assert.equal(defaultPositionList('batter'), 'Util')
  assert.equal(defaultPositionList(undefined), 'Util')
})
