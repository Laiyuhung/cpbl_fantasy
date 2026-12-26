import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, quiet } from './fake-postgrest.mjs'

// 歷史賽季頁的季後賽對戰圖改用新版（和聯盟總覽同一個 PlayoffBracket 元件）：
// 伺服器在歷史聯盟概況附上 playoffs.plan；舊聯盟（legacy）只留真正打過的場次。
const db = installFakeDb()
after(() => db.restore())
const { historyPlayoffPlan, playoffViewMode } = await import('../src/lib/shared/historyPlayoffPlan.js')
const { getHistoryLeagueSummary } = await import('../src/lib/server/domains/standings/index.js')

// 節點形狀貼近真實 playoff_plan：trk 'P' 是季後賽賽道、'C' 是排名賽賽道
const M = (key, round, extra = {}) => ({ key, round, kind: 'match', trk: 'P', week: 17 + round, label: '4強賽', a: { sd: 1 }, b: { sd: 4 }, phase: 'ended', ...extra })
const BYE = (key, round, extra = {}) => ({ key, round, kind: 'bye', trk: 'P', week: 17 + round, label: '輪空', a: { sd: 1 }, ...extra })
const planOf = (nodes, extra = {}) => ({ enabled: true, legacy: true, status: 'finished', projected: false, seeds: [], nodes, ...extra })

test('historyPlayoffPlan：舊聯盟只留有對應真實對戰的場次與輪空，推算出來的排名賽拿掉', () => {
  const out = historyPlayoffPlan(planOf([
    M('R1G1N1', 1, { matchup_id: 'm1' }),
    BYE('B1', 1),
    BYE('B2', 1, { trk: 'C', a: { sd: 5 } }), // 排名賽賽道推算出來的輪空，沒有真實對應
    M('R1G2N1', 1, { label: '排名賽 · 第5、6名' }), // 沒打過
    M('R2G1N1', 2, { matchup_id: 'm2', label: '冠軍賽' }),
    M('R2G2N1', 2, { label: '排名賽 · 季軍賽（第3、4名）' }), // 沒打過
  ]))
  assert.deepEqual(out.nodes.map((n) => n.key), ['R1G1N1', 'B1', 'R2G1N1'])
  assert.equal(out.legacy, true)
})

test('historyPlayoffPlan：舊聯盟留下的輪空只有季後賽賽道（trk P）的', () => {
  const out = historyPlayoffPlan(planOf([
    M('R1G1N1', 1, { matchup_id: 'm1' }),
    BYE('BP', 1),
    BYE('BC1', 1, { trk: 'C', a: { sd: 5 } }),
    BYE('BC2', 1, { trk: 'C', a: { sd: 6 } }),
  ]))
  assert.deepEqual(out.nodes.filter((n) => n.kind === 'bye').map((n) => n.key), ['BP'])
})

test('historyPlayoffPlan：新版引擎的聯盟原樣呈現（排名賽與排名賽賽道的輪空也是真的）', () => {
  const nodes = [M('R1G1N1', 1, { matchup_id: 'm1' }), M('R1G2N1', 1, { trk: 'C', label: '排名賽 · 第5、6名' }), BYE('BC', 1, { trk: 'C', a: { sd: 5 } })]
  assert.deepEqual(historyPlayoffPlan(planOf(nodes, { legacy: false })).nodes, nodes)
})

test('historyPlayoffPlan：沒有季後賽、沒有 plan、或濾完沒有任何比賽 → null（頁面退回原本的對戰圖）', () => {
  assert.equal(historyPlayoffPlan(null), null)
  assert.equal(historyPlayoffPlan({ enabled: false }), null)
  assert.equal(historyPlayoffPlan({ enabled: true, nodes: 'x' }), null)
  assert.equal(historyPlayoffPlan(planOf([M('R1G2N1', 1)])), null) // legacy 且一場真實對戰都沒有
})

const L = '00000000-0000-4000-8000-0000000000aa'
const U = '00000000-0000-4000-8000-0000000000bb'
const setup = (rpc) => {
  db.calls.length = 0
  db.tables = {
    archived_leagues: [{ league_id: L, season: 2026, note: '' }],
    league_members: [{ league_id: L, manager_id: U, nickname: '甲', role: 'manager', managers: { name: '甲玩家' } }],
    league_settings: [{ league_id: L, league_name: 'X', playoffs: '4 teams' }],
  }
  db.rpc = { playoff_plan: rpc }
}

test('getHistoryLeagueSummary：playoffs.plan 附上過濾後的新版對戰圖資料', async () => {
  setup(() => planOf([M('R1G1N1', 1, { matchup_id: 'm1' }), M('R1G2N1', 1, { label: '排名賽 · 第5、6名' })]))
  const out = await quiet(() => getHistoryLeagueSummary(L, U))
  assert.deepEqual(out.playoffs.plan.nodes.map((n) => n.key), ['R1G1N1'])
  assert.ok(db.calls.some((c) => c.table === 'playoff_plan'))
})

test('getHistoryLeagueSummary：playoff_plan 失敗不影響整頁，plan 為 null', async () => {
  setup(() => ({ __error: { code: 'XX000', message: 'boom' }, status: 500 }))
  const out = await quiet(() => getHistoryLeagueSummary(L, U))
  assert.equal(out.playoffs.plan, null)
  assert.equal(out.league.name, 'X')
})

test('playoffViewMode：有可用的 plan → bracket；沒有、nodes 不是陣列或為空、playoffs 本身是空的 → legacy', () => {
  const node = { key: 'R1G1N1', round: 1, kind: 'match', trk: 'P', a: { sd: 1 }, b: { sd: 4 }, matchup_id: 'm1' }
  assert.equal(playoffViewMode({ plan: planOf([node]) }), 'bracket')
  for (const playoffs of [{ plan: null }, { plan: undefined }, {}, { plan: { nodes: 'x' } }, { plan: { nodes: {} } }, { plan: { nodes: [] } }, null, undefined]) {
    assert.equal(playoffViewMode(playoffs), 'legacy', JSON.stringify(playoffs))
  }
})

test('歷史賽季頁的季後賽分頁有 import 新版 PlayoffBracket，並用 playoffViewMode 決定畫哪個', () => {
  const src = readFileSync(new URL('../src/components/history/PlayoffTab.js', import.meta.url), 'utf8')
  assert.match(src, /import PlayoffBracket from '@\/components\/overview\/PlayoffBracket'/)
  assert.match(src, /playoffViewMode\(playoffs\)/)
})
