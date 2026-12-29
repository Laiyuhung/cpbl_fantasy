import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DRAFT_ORDER_TYPES, DEFAULT_DRAFT_ORDER_TYPE, DRAFT_ORDER_LABELS, draftOrderLabel, draftOrderBadge, normalizeDraftOrderType,
  shuffle, buildDraftSequence, sequenceToRounds, validateDraftSequence, reorderDraftSequence, moveItem, sameOrder,
} from '../src/lib/shared/draftSequence.js'

// #503：選秀順位方式（蛇形、線性、每輪隨機）。整份順序由純函式算出，資料庫只檢查與寫入。

const ids = (n) => Array.from({ length: n }, (_, i) => `m${String(i + 1).padStart(2, '0')}`)
// 固定種子的亂數（mulberry32），測試可重現
const seeded = (seed) => () => {
  seed |= 0; seed = (seed + 0x6D2B79F5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const TEAMS = [2, 3, 6, 10]
const ROUNDS = [1, 20]

// 舊的蛇形公式（supabase/migrations/20270126_draft_functions.sql 的 draft_init）：r 為偶數輪反向
const oldSqlSnake = (order, rounds) => {
  const teams = order.length
  const out = []
  for (let r = 1; r <= rounds; r++) for (let i = 0; i < teams; i++) out.push(order[r % 2 === 0 ? teams - i - 1 : i])
  return out
}

test('常數：三種方式、預設蛇形、顯示名稱', () => {
  assert.deepEqual(DRAFT_ORDER_TYPES, ['snake', 'linear', 'random'])
  assert.equal(DEFAULT_DRAFT_ORDER_TYPE, 'snake')
  assert.deepEqual(DRAFT_ORDER_LABELS, { snake: '蛇形', linear: '線性', random: '每輪隨機' })
  assert.equal(draftOrderBadge('snake'), '蛇形選秀')
  assert.equal(draftOrderBadge('linear'), '線性選秀')
  assert.equal(draftOrderBadge('random'), '每輪隨機選秀')
})

test('normalizeDraftOrderType：舊資料（null、undefined、空字串、亂值）一律當蛇形', () => {
  for (const v of [null, undefined, '', 'Snake', 'zigzag', 0, {}]) assert.equal(normalizeDraftOrderType(v), 'snake', String(v))
  for (const v of DRAFT_ORDER_TYPES) assert.equal(normalizeDraftOrderType(v), v)
  assert.equal(draftOrderLabel(undefined), '蛇形')
})

test('蛇形：與舊 SQL 公式逐位元相同（所有隊數、輪數組合）', () => {
  for (const teams of TEAMS) for (const rounds of [...ROUNDS, 2, 3, 25]) {
    const order = ids(teams)
    assert.deepEqual(buildDraftSequence({ type: 'snake', managerOrder: order, rounds }), oldSqlSnake(order, rounds), `${teams} 隊 ${rounds} 輪`)
  }
})

test('蛇形：奇數輪 1→N，偶數輪 N→1（具體例子）', () => {
  assert.deepEqual(buildDraftSequence({ type: 'snake', managerOrder: ['a', 'b', 'c'], rounds: 3 }), ['a', 'b', 'c', 'c', 'b', 'a', 'a', 'b', 'c'])
})

test('線性：每一輪都是 1→N', () => {
  assert.deepEqual(buildDraftSequence({ type: 'linear', managerOrder: ['a', 'b', 'c'], rounds: 3 }), ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c'])
  for (const teams of TEAMS) for (const rounds of ROUNDS) {
    const order = ids(teams)
    const rs = sequenceToRounds(buildDraftSequence({ type: 'linear', managerOrder: order, rounds }), teams)
    assert.equal(rs.length, rounds)
    for (const r of rs) assert.deepEqual(r, order)
  }
})

test('每輪隨機：第 1 輪就是傳進來的順序，每輪每位玩家剛好一次（所有隊數、輪數組合、多個種子）', () => {
  for (const teams of TEAMS) for (const rounds of ROUNDS) for (const seed of [1, 2, 3, 42, 2027]) {
    const order = ids(teams)
    const seq = buildDraftSequence({ type: 'random', managerOrder: order, rounds, rng: seeded(seed) })
    assert.equal(seq.length, teams * rounds)
    const rs = sequenceToRounds(seq, teams)
    assert.deepEqual(rs[0], order, '第 1 輪＝傳進來的順序')
    for (const r of rs) assert.deepEqual([...r].sort(), [...order].sort(), `${teams} 隊 ${rounds} 輪 種子 ${seed}`)
    assert.equal(validateDraftSequence({ sequence: seq, members: order, rounds }), '')
  }
})

test('每輪隨機：同一個種子結果相同；不同輪確實不同（用多個種子，不是只驗一個）', () => {
  const order = ids(10)
  const a = buildDraftSequence({ type: 'random', managerOrder: order, rounds: 20, rng: seeded(7) })
  const b = buildDraftSequence({ type: 'random', managerOrder: order, rounds: 20, rng: seeded(7) })
  assert.deepEqual(a, b)
  for (const seed of [1, 2, 3, 11, 99, 2027]) {
    const rs = sequenceToRounds(buildDraftSequence({ type: 'random', managerOrder: order, rounds: 20, rng: seeded(seed) }), 10)
    const distinct = new Set(rs.map((r) => r.join(',')))
    assert.ok(distinct.size >= 15, `種子 ${seed}：20 輪應該幾乎每輪都不同，實際 ${distinct.size} 種`)
    // 不能是蛇形或線性的樣子（第 2 輪不是第 1 輪、也不是第 1 輪反過來）
    assert.notDeepEqual(rs[1], rs[0])
    assert.notDeepEqual(rs[1], [...rs[0]].reverse())
  }
  // 不給 rng 時用 Math.random：每輪仍然每人一次
  const seq = buildDraftSequence({ type: 'random', managerOrder: order, rounds: 5 })
  assert.equal(validateDraftSequence({ sequence: seq, members: order, rounds: 5 }), '')
})

test('shuffle：不改原陣列、每個元素一次；rng 可注入', () => {
  const src = ids(8)
  const copy = [...src]
  const out = shuffle(src, seeded(5))
  assert.deepEqual(src, copy)
  assert.deepEqual([...out].sort(), [...src].sort())
  assert.deepEqual(shuffle(src, seeded(5)), out)
})

test('錯誤輸入：不認得的方式、空名單、重複玩家、輪數不對都丟 RangeError（不默默用蛇形）', () => {
  assert.throws(() => buildDraftSequence({ type: 'zigzag', managerOrder: ['a', 'b'], rounds: 2 }), RangeError)
  assert.throws(() => buildDraftSequence({ type: 'snake', managerOrder: [], rounds: 2 }), RangeError)
  assert.throws(() => buildDraftSequence({ type: 'snake', managerOrder: undefined, rounds: 2 }), RangeError)
  assert.throws(() => buildDraftSequence({ type: 'snake', managerOrder: ['a', 'a'], rounds: 2 }), RangeError)
  for (const rounds of [0, -1, 1.5, 101, NaN, undefined, '3']) assert.throws(() => buildDraftSequence({ type: 'linear', managerOrder: ['a', 'b'], rounds }), RangeError, String(rounds))
  assert.throws(() => sequenceToRounds(['a', 'b', 'c'], 2), RangeError)
})

test('validateDraftSequence：長度、成員、每輪每人一次', () => {
  const m = ['a', 'b', 'c']
  assert.equal(validateDraftSequence({ sequence: buildDraftSequence({ type: 'snake', managerOrder: m, rounds: 4 }), members: m, rounds: 4 }), '')
  assert.match(validateDraftSequence({ sequence: ['a', 'b', 'c'], members: m, rounds: 2 }), /長度/)
  assert.match(validateDraftSequence({ sequence: ['a', 'b', 'c', 'a', 'a', 'b'], members: m, rounds: 2 }), /第 2 輪/)
  assert.match(validateDraftSequence({ sequence: ['a', 'b', 'x', 'a', 'b', 'c'], members: m, rounds: 2 }), /第 1 輪/)
  assert.match(validateDraftSequence({ sequence: null, members: m, rounds: 2 }), /不正確/)
  assert.match(validateDraftSequence({ sequence: [], members: [], rounds: 2 }), /不正確/)
})

test('moveItem／sameOrder：上移、下移、邊界不動、不改原陣列', () => {
  const l = ['a', 'b', 'c', 'd']
  assert.deepEqual(moveItem(l, 2, -1), ['a', 'c', 'b', 'd'])
  assert.deepEqual(moveItem(l, 1, 1), ['a', 'c', 'b', 'd'])
  assert.deepEqual(moveItem(l, 0, -1), l)
  assert.deepEqual(moveItem(l, 3, 1), l)
  assert.deepEqual(moveItem(l, 9, 1), l)
  assert.deepEqual(l, ['a', 'b', 'c', 'd'])
  assert.deepEqual(moveItem(undefined, 0, 1), [])
  assert.equal(sameOrder(l, ['a', 'b', 'c', 'd']), true)
  assert.equal(sameOrder(l, ['b', 'a', 'c', 'd']), false)
  assert.equal(sameOrder(l, ['a', 'b']), false)
  assert.equal(sameOrder(null, l), false)
})

test('reorderDraftSequence：蛇形、線性第 1 輪調整後其他輪連動重算', () => {
  const order = ['a', 'b', 'c', 'd']
  const snake = buildDraftSequence({ type: 'snake', managerOrder: order, rounds: 4 })
  const moved = ['b', 'a', 'c', 'd']
  assert.deepEqual(reorderDraftSequence({ type: 'snake', currentSequence: snake, newFirstRound: moved, teams: 4 }), buildDraftSequence({ type: 'snake', managerOrder: moved, rounds: 4 }))
  const linear = buildDraftSequence({ type: 'linear', managerOrder: order, rounds: 3 })
  assert.deepEqual(reorderDraftSequence({ type: 'linear', currentSequence: linear, newFirstRound: moved, teams: 4 }), buildDraftSequence({ type: 'linear', managerOrder: moved, rounds: 3 }))
})

test('reorderDraftSequence：每輪隨機只換第 1 輪，其他輪「保持原樣」（用多個種子驗證，不重洗）', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const order = ids(6)
    const cur = buildDraftSequence({ type: 'random', managerOrder: order, rounds: 8, rng: seeded(seed) })
    const moved = moveItem(moveItem(order, 3, -1), 0, 1)
    const next = reorderDraftSequence({ type: 'random', currentSequence: cur, newFirstRound: moved, teams: 6 })
    assert.deepEqual(next.slice(0, 6), moved)
    assert.deepEqual(next.slice(6), cur.slice(6), '第 2 輪起一個都不能變')
    assert.equal(validateDraftSequence({ sequence: next, members: order, rounds: 8 }), '')
  }
})

test('reorderDraftSequence：成員不同、長度不對、未知方式丟 RangeError', () => {
  const cur = buildDraftSequence({ type: 'snake', managerOrder: ['a', 'b', 'c'], rounds: 2 })
  assert.throws(() => reorderDraftSequence({ type: 'snake', currentSequence: cur, newFirstRound: ['a', 'b', 'x'], teams: 3 }), RangeError)
  assert.throws(() => reorderDraftSequence({ type: 'snake', currentSequence: cur, newFirstRound: ['a', 'b'], teams: 3 }), RangeError)
  assert.throws(() => reorderDraftSequence({ type: 'zig', currentSequence: cur, newFirstRound: ['a', 'b', 'c'], teams: 3 }), RangeError)
})
