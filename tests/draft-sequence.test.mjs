import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DRAFT_ORDER_TYPES, DEFAULT_DRAFT_ORDER_TYPE, DRAFT_ORDER_LABELS, DRAFT_ORDER_BADGES, DRAFT_ORDER_DESCRIPTIONS, COMMISSIONER_RULE_TEXT,
  COMMISSIONER_DECIDED_TEXT, COMMISSIONER_UNDECIDED_TEXT, draftOrderLabel, draftOrderBadge, normalizeDraftOrderType, isOrderDecided,
  shuffle, buildDraftSequence, sequenceToRounds, validateDraftSequence, reorderDraftSequence, moveItem, sameOrder,
} from '../src/lib/shared/draftSequence.js'

// #503、#511：選秀順位方式（S型、順序、盟主決定）。整份順序由純函式算出，資料庫只檢查與寫入。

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

test('常數：三種方式（沒有每輪隨機）、預設S型、顯示名稱（全站用字：S型、順序、盟主決定）', () => {
  assert.deepEqual(DRAFT_ORDER_TYPES, ['snake', 'linear', 'commissioner'])
  assert.equal(DEFAULT_DRAFT_ORDER_TYPE, 'snake')
  assert.deepEqual(DRAFT_ORDER_LABELS, { snake: 'S型', linear: '順序', commissioner: '盟主決定' })
  assert.deepEqual(DRAFT_ORDER_BADGES, { snake: 'S型選秀', linear: '順序選秀', commissioner: '盟主決定' })
  assert.equal(draftOrderBadge('snake'), 'S型選秀')
  assert.equal(draftOrderBadge('linear'), '順序選秀')
  assert.equal(draftOrderBadge('commissioner'), '盟主決定')
  assert.equal(draftOrderBadge('random'), 'S型選秀', '已經移除的「每輪隨機」當舊資料，視為S型')
  for (const text of [...Object.values(DRAFT_ORDER_LABELS), ...Object.values(DRAFT_ORDER_BADGES), ...Object.values(DRAFT_ORDER_DESCRIPTIONS), COMMISSIONER_RULE_TEXT, COMMISSIONER_DECIDED_TEXT, COMMISSIONER_UNDECIDED_TEXT]) {
    assert.doesNotMatch(text, /蛇形|蛇行|S 型|線性|隨機/, `使用者看到的字只用「S型／順序／盟主決定」：${text}`)
  }
  assert.equal(COMMISSIONER_RULE_TEXT, '每一輪的順序都由盟主決定（也可以一鍵帶入S型或順序）；盟主沒有排序時，系統預設用S型。')
  assert.equal(COMMISSIONER_DECIDED_TEXT, '盟主已排定')
  assert.equal(COMMISSIONER_UNDECIDED_TEXT, '尚未排序，將使用預設S型')
})

test('isOrderDecided：draft_order_decided_at 有值才算盟主已排（欄位還沒建、null、空字串都是還沒排）', () => {
  assert.equal(isOrderDecided('2027-03-01T10:00:00Z'), true)
  assert.equal(isOrderDecided(new Date()), true)
  for (const v of [null, undefined, '']) assert.equal(isOrderDecided(v), false, String(v))
})

test('normalizeDraftOrderType：舊資料（null、undefined、空字串、亂值、已移除的 random）一律當S型', () => {
  for (const v of [null, undefined, '', 'Snake', 'zigzag', 'random', 0, {}]) assert.equal(normalizeDraftOrderType(v), 'snake', String(v))
  for (const v of DRAFT_ORDER_TYPES) assert.equal(normalizeDraftOrderType(v), v)
  assert.equal(draftOrderLabel(undefined), 'S型')
})

test('S型：與舊 SQL 公式逐位元相同（所有隊數、輪數組合）', () => {
  for (const teams of TEAMS) for (const rounds of [...ROUNDS, 2, 3, 25]) {
    const order = ids(teams)
    assert.deepEqual(buildDraftSequence({ type: 'snake', managerOrder: order, rounds }), oldSqlSnake(order, rounds), `${teams} 隊 ${rounds} 輪`)
  }
})

test('S型：奇數輪 1→N，偶數輪 N→1（具體例子）', () => {
  assert.deepEqual(buildDraftSequence({ type: 'snake', managerOrder: ['a', 'b', 'c'], rounds: 3 }), ['a', 'b', 'c', 'c', 'b', 'a', 'a', 'b', 'c'])
})

test('順序：每一輪都是 1→N', () => {
  assert.deepEqual(buildDraftSequence({ type: 'linear', managerOrder: ['a', 'b', 'c'], rounds: 3 }), ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c'])
  for (const teams of TEAMS) for (const rounds of ROUNDS) {
    const order = ids(teams)
    const rs = sequenceToRounds(buildDraftSequence({ type: 'linear', managerOrder: order, rounds }), teams)
    assert.equal(rs.length, rounds)
    for (const r of rs) assert.deepEqual(r, order)
  }
})

test('盟主決定：第 1 輪＝盟主排的順序，之後各輪依S型（奇數輪正序、偶數輪反序）', () => {
  assert.deepEqual(buildDraftSequence({ type: 'commissioner', managerOrder: ['c', 'a', 'b'], rounds: 4 }), ['c', 'a', 'b', 'b', 'a', 'c', 'c', 'a', 'b', 'b', 'a', 'c'])
  for (const teams of TEAMS) for (const rounds of [...ROUNDS, 2, 3, 25]) {
    const order = ids(teams).reverse()
    const seq = buildDraftSequence({ type: 'commissioner', managerOrder: order, rounds })
    const rs = sequenceToRounds(seq, teams)
    assert.deepEqual(rs[0], order, '第 1 輪＝盟主排的順序')
    assert.deepEqual(seq, oldSqlSnake(order, rounds), '之後各輪與S型完全相同')
    assert.equal(validateDraftSequence({ sequence: seq, members: order, rounds }), '')
  }
  assert.notDeepEqual(buildDraftSequence({ type: 'commissioner', managerOrder: ['a', 'b', 'c'], rounds: 2 }), buildDraftSequence({ type: 'linear', managerOrder: ['a', 'b', 'c'], rounds: 2 }), '盟主決定不是順序（第 2 輪要反過來）')
})

test('已經移除的「每輪隨機」（random）：丟 RangeError，不默默用S型', () => {
  assert.throws(() => buildDraftSequence({ type: 'random', managerOrder: ['a', 'b'], rounds: 2 }), RangeError)
  assert.throws(() => reorderDraftSequence({ type: 'random', currentSequence: ['a', 'b', 'b', 'a'], newFirstRound: ['b', 'a'], teams: 2 }), RangeError)
})

test('shuffle：不改原陣列、每個元素一次；rng 可注入', () => {
  const src = ids(8)
  const copy = [...src]
  const out = shuffle(src, seeded(5))
  assert.deepEqual(src, copy)
  assert.deepEqual([...out].sort(), [...src].sort())
  assert.deepEqual(shuffle(src, seeded(5)), out)
})

test('錯誤輸入：不認得的方式、空名單、重複玩家、輪數不對都丟 RangeError（不默默用S型）', () => {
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

test('reorderDraftSequence：S型、盟主決定第 1 輪調整後其他輪依S型連動；順序其他輪照同一順序', () => {
  const order = ['a', 'b', 'c', 'd']
  const moved = ['b', 'a', 'c', 'd']
  for (const type of ['snake', 'commissioner']) {
    const cur = buildDraftSequence({ type, managerOrder: order, rounds: 4 })
    const next = reorderDraftSequence({ type, currentSequence: cur, newFirstRound: moved, teams: 4 })
    assert.deepEqual(next, buildDraftSequence({ type: 'snake', managerOrder: moved, rounds: 4 }), type)
    assert.deepEqual(next, oldSqlSnake(moved, 4), type)
  }
  const linear = buildDraftSequence({ type: 'linear', managerOrder: order, rounds: 3 })
  assert.deepEqual(reorderDraftSequence({ type: 'linear', currentSequence: linear, newFirstRound: moved, teams: 4 }), buildDraftSequence({ type: 'linear', managerOrder: moved, rounds: 3 }))
})

test('reorderDraftSequence：任何方式調整後每輪每位玩家剛好一次（所有隊數、輪數）', () => {
  for (const type of DRAFT_ORDER_TYPES) for (const teams of TEAMS) for (const rounds of [1, 3, 8]) {
    const order = ids(teams)
    const cur = buildDraftSequence({ type, managerOrder: order, rounds })
    const moved = moveItem(moveItem(order, teams - 1, -1), 0, 1)
    const next = reorderDraftSequence({ type, currentSequence: cur, newFirstRound: moved, teams })
    assert.deepEqual(next.slice(0, teams), moved)
    assert.equal(validateDraftSequence({ sequence: next, members: order, rounds }), '', `${type} ${teams} 隊 ${rounds} 輪`)
  }
})

test('reorderDraftSequence：成員不同、長度不對、未知方式丟 RangeError', () => {
  const cur = buildDraftSequence({ type: 'snake', managerOrder: ['a', 'b', 'c'], rounds: 2 })
  assert.throws(() => reorderDraftSequence({ type: 'snake', currentSequence: cur, newFirstRound: ['a', 'b', 'x'], teams: 3 }), RangeError)
  assert.throws(() => reorderDraftSequence({ type: 'snake', currentSequence: cur, newFirstRound: ['a', 'b'], teams: 3 }), RangeError)
  assert.throws(() => reorderDraftSequence({ type: 'zig', currentSequence: cur, newFirstRound: ['a', 'b', 'c'], teams: 3 }), RangeError)
})
