// 同分／平手說明：explainStandingsTies 的說明必須和 strictRanks／舊規則算出來的順序一致；文字格式；季後賽平手判定。
import test from 'node:test'
import assert from 'node:assert/strict'
import { strictRanks, explainStandingsTies, sidesOf, resolveTie, explainPair } from '../src/lib/shared/standingsTiebreak.js'
import { standingsTieText, playoffTieReason, playoffTieText } from '../src/lib/shared/tieNoteText.js'

const M = (a, b, scoreA, scoreB, week = 1) => ({ a, b, scoreA, scoreB, winner: scoreA === scoreB ? null : (scoreA > scoreB ? a : b), isTie: scoreA === scoreB, tieCats: 0, week })

test('同分 → 先看同分組之間的對戰：說明和排名一致，並寫出雙方的對戰勝率', () => {
  // 週 1：A-B 6:4、C-D 5:5；週 2：A-C 4:6、B-D 6:4 → A、B 都是 10-10（同勝率），A 贏過 B
  const mem = ['A', 'B', 'C', 'D']
  const mu = [M('A', 'B', 6, 4, 1), M('C', 'D', 5, 5, 1), M('A', 'C', 4, 6, 2), M('B', 'D', 6, 4, 2)]
  const lots = { A: 0.1, B: 0.2, C: 0.3, D: 0.4 }
  const ranks = strictRanks({ members: mem, matchups: mu, isCategory: true, lots })
  const rows = mem.map((m) => ({ manager_id: m, wins: 0, win_pct: 0, rank: ranks[m] })).sort((x, y) => x.rank - y.rank)
  const notes = explainStandingsTies({ rows, matchups: mu, isCategory: true, lots, mode: 'official' })
  assert.ok(Object.keys(notes).length >= 1, '有同勝率的組就要有說明')
  const withH2h = Object.entries(notes).find(([, n]) => n.step === 'h2h')
  assert.ok(withH2h, '至少有一組是靠對戰分出來的')
  const n = withH2h[1]
  assert.ok(n.a > n.b, '排前面的對戰勝率較高')
  assert.match(standingsTieText(n, '對手隊'), /^同勝率，領先 對手隊：例行賽對戰勝率 \d+(\.\d+)?% vs \d+(\.\d+)?%$/)
})

test('對戰成績相同 → 上一週淨分；再相同 → 抽籤（籤號大的在前）', () => {
  const log = []
  // 三隊互打一輪、每場都平手 → 對戰成績全是 0.5、上一週淨分全是 0 → 抽籤
  const mu = [M('X', 'Y', 5, 5, 1), M('Y', 'Z', 5, 5, 2), M('X', 'Z', 5, 5, 3)]
  const order = resolveTie(['X', 'Y', 'Z'], sidesOf(mu, true), { X: 0.3, Y: 0.9, Z: 0.5 }, log)
  assert.deepEqual(order, ['Y', 'Z', 'X'])
  assert.equal(explainPair(log, 'Y', 'Z').step, 'lot')
  assert.match(standingsTieText({ step: 'lot', group: 3 }, 'Z隊'), /抽籤決定/)
  // X、Y 彼此各 5:5（對戰成績相同），但各自最後一週對別人的淨分不同
  const mu2 = [M('X', 'Y', 5, 5, 1), M('X', 'W', 7, 3, 2), M('Y', 'V', 4, 6, 2)]
  const log2 = []
  const ord2 = resolveTie(['X', 'Y'], sidesOf(mu2, true), { X: 0, Y: 1 }, log2)
  assert.deepEqual(ord2, ['X', 'Y'], '上一週淨分 X +4 > Y −2，雖然 Y 的籤號比較大')
  const e = explainPair(log2, 'X', 'Y')
  assert.equal(e.step, 'lastNet'); assert.equal(e.a, 4); assert.equal(e.b, -2)
  assert.match(standingsTieText(e, 'Y隊'), /上一週淨分 \+4 vs −2/)
})

test('三隊同分：每一對相鄰的隊伍各有說明，值是「同分組」的對戰勝率', () => {
  // A 贏 B、C；B 贏 C → 組內對戰勝率 A 100%、B 50%、C 0%
  const mu = [M('A', 'B', 6, 4, 1), M('A', 'C', 6, 4, 2), M('B', 'C', 6, 4, 3), M('A', 'D', 4, 6, 4), M('B', 'D', 6, 4, 4), M('C', 'D', 6, 4, 4)]
  const mem = ['A', 'B', 'C', 'D']
  const lots = { A: 0, B: 0, C: 0, D: 0 }
  const ranks = strictRanks({ members: mem, matchups: mu, isCategory: true, lots })
  const rows = mem.map((m) => ({ manager_id: m, rank: ranks[m] })).sort((x, y) => x.rank - y.rank)
  const notes = explainStandingsTies({ rows, matchups: mu, isCategory: true, lots, mode: 'official' })
  const upper = rows.filter((r) => notes[r.manager_id]).map((r) => r.manager_id)
  assert.ok(upper.length >= 1)
  for (const id of upper) assert.equal(notes[id].next, rows[rows.findIndex((r) => r.manager_id === id) + 1].manager_id, '說明對的是「下一列」')
})

test('畫面順序和規則對不上時不亂說原因；舊規則（勝場 → 總得分）能解釋才用', () => {
  // P、Q 勝率同（各 10-10）、勝場同、總得分同；策略規則的上一週淨分是 Q（0）> P（−4），所以 Q 應該在前
  const mu = [M('P', 'R', 7, 3, 1), M('Q', 'S', 5, 5, 1), M('P', 'S', 3, 7, 2), M('Q', 'R', 5, 5, 2)]
  const lots = { P: 0, Q: 1, R: 0, S: 0 }
  // 畫面 Q 在前（和策略規則一致）→ 有說明，是上一週淨分
  const ok = explainStandingsTies({ rows: [{ manager_id: 'Q', rank: 1 }, { manager_id: 'P', rank: 2 }, { manager_id: 'R', rank: 3 }, { manager_id: 'S', rank: 4 }], matchups: mu, isCategory: true, lots, mode: 'official' })
  assert.equal(ok.Q.step, 'lastNet')
  assert.equal(ok.Q.a, 0); assert.equal(ok.Q.b, -4)
  // 畫面 P 在前（和策略規則不符；勝場、總得分都相同、名次卻不同 → 舊規則也解釋不了）→ 不說
  const bad = explainStandingsTies({ rows: [{ manager_id: 'P', rank: 1 }, { manager_id: 'Q', rank: 2 }, { manager_id: 'R', rank: 3 }, { manager_id: 'S', rank: 4 }], matchups: mu, isCategory: true, lots, mode: 'official' })
  assert.equal(bad.P, undefined)
})

test('即時戰績：同勝率 → 勝場多的在前 → 總得分高的在前 → 完全相同並列', () => {
  const mu = [M('A', 'B', 3, 1, 1), M('C', 'D', 2, 2, 1)] // 進行中的對戰（比分非 0）
  const rows = [
    { manager_id: 'A', wins: 3, win_pct: 0.75, rank: 1 },
    { manager_id: 'C', wins: 2, win_pct: 0.5, rank: 2 },
    { manager_id: 'D', wins: 2, win_pct: 0.5, rank: 2 },
    { manager_id: 'B', wins: 1, win_pct: 0.25, rank: 4 },
  ]
  const notes = explainStandingsTies({ rows, matchups: mu, isCategory: true, lots: {}, mode: 'live' })
  assert.equal(notes.C.step, 'tied', 'C、D 勝場與總得分都相同 → 並列')
  assert.equal(standingsTieText(notes.C, 'D隊'), '與 D隊 完全同分（名次並列）')
  assert.equal(notes.A, undefined)
  const n2 = explainStandingsTies({ rows: [{ manager_id: 'A', wins: 4, win_pct: 0.5 }, { manager_id: 'B', wins: 3, win_pct: 0.5 }], matchups: [M('A', 'B', 4, 3, 1)], isCategory: true, mode: 'live' })
  assert.equal(n2.A.step, 'wins')
  assert.equal(standingsTieText(n2.A, 'B隊'), '同勝率，領先 B隊：勝場 4 vs 3')
})

test('季後賽平手：Higher seed wins → 種子高的勝；Head-to-head → 例行賽對戰勝場多的勝，相同再比種子', () => {
  const seed = playoffTieReason({ rule: 'Higher seed wins', aSd: 4, bSd: 1, h2hA: 3, h2hB: 0 })
  assert.equal(seed.winner_sd, 1); assert.equal(seed.kind, 'seed'); assert.equal(seed.h2h_a, 0, '這個規則不看對戰')
  assert.equal(playoffTieText(seed), '雙方比分相同，依聯盟設定由種子較高者勝出：#1 勝 #4')
  const h2h = playoffTieReason({ rule: 'Head-to-head', aSd: 4, bSd: 1, h2hA: 2, h2hB: 1 })
  assert.equal(h2h.winner_sd, 4); assert.equal(h2h.kind, 'h2h')
  assert.equal(playoffTieText(h2h), '雙方比分相同，依聯盟設定比例行賽對戰勝場：#4 2 勝 vs #1 1 勝，#4 勝出')
  const both = playoffTieReason({ rule: 'Head-to-head', aSd: 3, bSd: 2, h2hA: 1, h2hB: 1 })
  assert.equal(both.winner_sd, 2); assert.equal(both.kind, 'h2h-seed')
  assert.equal(playoffTieText(both), '雙方比分相同，例行賽對戰勝場也相同（各 1 勝），改由種子較高者勝出：#2 勝 #3')
  assert.equal(playoffTieReason({ rule: 'Head-to-head', aSd: 5, bSd: 6 }).winner_sd, 5)
  assert.equal(playoffTieText(null), '')
})
