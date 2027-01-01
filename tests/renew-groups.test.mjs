import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDisplayRows, seasonYear } from '../src/lib/shared/renewGroups.js'

const L = (id, renewed_from = null) => ({ league_id: id, renewed_from })
const ids = (rows) => rows.map((r) => `${r.child ? '>' : ''}${r.league.league_id}`)

test('A→B→C：預設只列 C，展開依序 B、A', () => {
  const rows = [L('C', 'B'), L('B', 'A'), L('A')]
  assert.deepEqual(ids(buildDisplayRows(rows)), ['C'])
  assert.deepEqual(buildDisplayRows(rows)[0].older.map((l) => l.league_id), ['B', 'A'])
  assert.deepEqual(ids(buildDisplayRows(rows, { expanded: new Set(['C']) })), ['C', '>B', '>A'])
})

test('前一季不在列表內：當季照常顯示', () => {
  assert.deepEqual(ids(buildDisplayRows([L('B', 'GONE'), L('X')])), ['B', 'X'])
})

for (const [name, rows] of [
  ['自我引用', [L('A', 'A'), L('Z')]],
  ['兩筆互相引用', [L('A', 'B'), L('B', 'A'), L('Z')]],
  ['三筆環狀', [L('A', 'C'), L('B', 'A'), L('C', 'B'), L('Z')]],
]) {
  test(`${name}：每個聯盟可見且只出現一次（展開也不重複）`, () => {
    for (const expanded of [new Set(), new Set(rows.map((r) => r.league_id))]) {
      const out = ids(buildDisplayRows(rows, { expanded })).map((s) => s.replace('>', ''))
      assert.deepEqual([...out].sort(), rows.map((r) => r.league_id).sort())
    }
  })
}

test('環狀有尾巴：C→A、A↔B，三筆都在且不重複', () => {
  const rows = [L('C', 'A'), L('A', 'B'), L('B', 'A')]
  const out = ids(buildDisplayRows(rows, { expanded: new Set(['C']) })).map((s) => s.replace('>', ''))
  assert.deepEqual([...out].sort(), ['A', 'B', 'C'])
})

test('兩筆續開同一個舊盟：舊盟只掛在先出現的那條鏈', () => {
  const rows = [L('N1', 'OLD'), L('N2', 'OLD'), L('OLD')]
  const out = buildDisplayRows(rows, { expanded: new Set(['N1', 'N2']) })
  assert.deepEqual(ids(out), ['N1', '>OLD', 'N2'])
})

test('正常鏈與異常環並存互不影響', () => {
  const rows = [L('C', 'B'), L('X', 'Y'), L('B', 'A'), L('Y', 'X'), L('A')]
  assert.deepEqual(ids(buildDisplayRows(rows, { expanded: new Set(['C']) })), ['C', '>B', '>A', 'X', 'Y'])
})

test('搜尋符合最新一季：只顯示那一串，往季維持收合', () => {
  const rows = [L('C', 'B'), L('B', 'A'), L('A'), L('Z')]
  assert.deepEqual(ids(buildDisplayRows(rows, { matchIds: new Set(['C']) })), ['C'])
})

test('搜尋符合的是往季：顯示那一串並自動展開；不相干的串不顯示', () => {
  const rows = [L('C', 'B'), L('B', 'A'), L('A'), L('Z')]
  assert.deepEqual(ids(buildDisplayRows(rows, { matchIds: new Set(['A']) })), ['C', '>B', '>A'])
  assert.deepEqual(ids(buildDisplayRows(rows, { matchIds: new Set(['Z']) })), ['Z'])
  assert.deepEqual(ids(buildDisplayRows(rows, { matchIds: new Set() })), [])
})

test('搜尋時環狀異常資料仍只出現一次、符合才顯示', () => {
  const rows = [L('A', 'B'), L('B', 'A'), L('Z')]
  assert.deepEqual(ids(buildDisplayRows(rows, { matchIds: new Set(['B']) })), ['B'])
})

test('賽季年份：優先開始計分日，沒有就用建立日', () => {
  assert.equal(seasonYear({ start_scoring_on: '2026.3.28', created_at: '2025-12-01' }), '2026')
  assert.equal(seasonYear({ start_scoring_on: null, created_at: '2027-01-02T00:00:00Z' }), '2027')
  assert.equal(seasonYear({}), null)
})

test('排序：主列照傳入順序，展開的往季緊接主列', () => {
  const asc = [L('Z'), L('C', 'B'), L('B', 'A'), L('A'), L('M')]
  assert.deepEqual(ids(buildDisplayRows(asc, { expanded: new Set(['C']) })), ['Z', 'C', '>B', '>A', 'M'])
  const desc = [...asc].reverse()
  assert.deepEqual(ids(buildDisplayRows(desc, { expanded: new Set(['C']) })), ['M', 'C', '>B', '>A', 'Z'])
})

test('大量資料是線性時間（2 萬筆鏈 < 1 秒）', () => {
  const rows = Array.from({ length: 20000 }, (_, i) => L(`n${i}`, i ? `n${i - 1}` : null)).reverse()
  const t = Date.now()
  const out = buildDisplayRows(rows)
  assert.equal(out.length, 1)
  assert.ok(Date.now() - t < 1000)
})
