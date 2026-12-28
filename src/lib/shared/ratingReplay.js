// 玩家積分（issue #484）的「整批重放」：把全站已定案的對戰依結束日排好，一批一批用 rating.js 的 settleWeek 算出每個人的戰績分。
// 純函式：不碰資料庫、不讀時間（今天的日期由呼叫端傳入），輸入什麼就算什麼；公式全部在 rating.js，這裡只負責「哪些對戰要算、依什麼順序、怎麼和已存的結果比對」。
//
// 為什麼整批重放：Elo 是連續的，第 3 週某場的結果改了，之後每一週的分數都會受影響（連對手的下一場也會連鎖）。
// 所以不去「修補」單場，而是每次都從頭算一遍，和資料庫裡已存的結果比對，從第一個不一樣的結算日起整批改寫。
// 全站每季只有幾千場對戰，成本很低；而且結果只取決於輸入，重跑幾次都一樣（冪等）。

import { RATING_DEFAULTS, settleWeek } from './rating.js'

// 積分自 2027 賽季起算（維護者 2026-12-28 決定）：結束日早於這天的對戰一律不算，不回補 2026。
export const RATING_EPOCH_DATE = '2027-01-01'

const BATCH_ID_SEPARATOR = '|'
const EPSILON = 1e-9

/**
 * 這場對戰的結果指紋：任何會改變積分的欄位變動，指紋就會不同。
 * 與現有戰績一樣，update_matchup_scores 在對戰結束後 7 天內仍會重算分數，所以指紋用來偵測「之後被改過」。
 */
export function matchupFingerprint(m) {
  return [
    m.a, m.b, m.winner ?? '', m.isTie ? 1 : 0, m.scoreA ?? '', m.scoreB ?? '', m.tieCats ?? 0, m.weekType ?? '', m.endDate, m.scoringType ?? '',
  ].join(BATCH_ID_SEPARATOR)
}

/**
 * 這場對戰可不可以結算（結束日在 [epoch, today) 之間 = 結束隔天起、已定案、不是輪空）。
 * 輪空（manager_id_b 為空）不計分；沒有勝者也不是和局的算「還沒定案」。棄隊（缺統計列）的對戰照常計分。
 * today 是台灣日期字串 YYYY-MM-DD。
 */
export function isSettleable(m, { today, epoch = RATING_EPOCH_DATE }) {
  if (!m.b) return false
  if (!(m.winner || m.isTie)) return false
  if (m.endDate < epoch) return false
  return m.endDate < today
}

// A 方視角的結果；勝者不是任何一方時回傳 null（資料異常，呼叫端要略過並回報）
function resultOf(m) {
  if (m.isTie) return 'tie'
  if (m.winner === m.a) return 'win'
  if (m.winner === m.b) return 'loss'
  return null
}

// A 方的類別得分比例；只有 Head-to-Head 才用（rating.js 的 matchScore 會再次確認），其餘回傳 null
export function categoryShareOf(m) {
  const sa = Number(m.scoreA) || 0
  const sb = Number(m.scoreB) || 0
  const tie = Number(m.tieCats) || 0
  const total = sa + sb + tie
  return total > 0 ? (sa + 0.5 * tie) / total : null
}

const compareStrings = (x, y) => (x < y ? -1 : x > y ? 1 : 0)

/**
 * 整批重放。
 * matchups：已通過 isSettleable 的對戰，每筆
 *   { id, leagueId, weekNumber, weekType, endDate, a, b, winner, isTie, scoreA, scoreB, tieCats, scoringType }
 * 回傳：
 *   rows    每場對戰每位玩家一列（依結算日、對戰 id、a 先 b 後排序）
 *   ratings { 玩家id: { rating, games, lastBatchDate } }（所有出現過的玩家）
 *   skipped 資料異常而略過的對戰 [{ id, reason }]
 * 同一個結算日（endDate）的所有對戰用「該日開始前」的戰績分與場數，不滾動，所以與處理順序無關。
 */
export function replay(matchups, opts) {
  const o = { ...RATING_DEFAULTS, ...(opts || {}) }
  const skipped = []
  const usable = []
  for (const m of matchups) {
    if (!resultOf(m)) skipped.push({ id: m.id, reason: '勝者不是對戰雙方' })
    else if (m.a === m.b) skipped.push({ id: m.id, reason: '雙方是同一位玩家' })
    else usable.push(m)
  }
  usable.sort((x, y) => compareStrings(x.endDate, y.endDate) || compareStrings(String(x.id), String(y.id)))

  const ratings = {}
  const games = {}
  const last = {}
  const rows = []
  let i = 0
  while (i < usable.length) {
    let j = i
    while (j < usable.length && usable[j].endDate === usable[i].endDate) j++
    const batch = usable.slice(i, j)
    for (const m of batch) {
      for (const id of [m.a, m.b]) {
        if (!(id in ratings)) {
          ratings[id] = o.startRating
          games[id] = 0
        }
      }
    }
    const week = settleWeek(
      {
        ratings,
        games,
        matchups: batch.map((m) => ({
          a: m.a,
          b: m.b,
          scoringType: m.scoringType,
          result: resultOf(m),
          catShare: categoryShareOf(m),
          playoff: m.weekType === 'playoffs',
        })),
      },
      o,
    )
    batch.forEach((m, idx) => {
      const r = week.results[idx]
      const fingerprint = matchupFingerprint(m)
      const base = { matchupId: m.id, leagueId: m.leagueId, weekNumber: m.weekNumber, batchDate: m.endDate, scoringType: m.scoringType, playoff: m.weekType === 'playoffs', fingerprint, k: r.k }
      const resultA = resultOf(m)
      const resultB = resultA === 'win' ? 'loss' : resultA === 'loss' ? 'win' : 'tie'
      rows.push({
        ...base, managerId: m.a, opponentId: m.b, result: resultA,
        ratingBefore: ratings[m.a], gamesBefore: games[m.a], expected: r.expectedA, score: r.scoreA, delta: r.deltaA, ratingAfter: ratings[m.a] + r.deltaA,
      })
      rows.push({
        ...base, managerId: m.b, opponentId: m.a, result: resultB,
        ratingBefore: ratings[m.b], gamesBefore: games[m.b], expected: r.expectedB, score: r.scoreB, delta: r.deltaB, ratingAfter: ratings[m.b] + r.deltaB,
      })
    })
    for (const id of Object.keys(week.ratings)) {
      ratings[id] = week.ratings[id]
      games[id] = week.games[id]
    }
    for (const m of batch) {
      last[m.a] = m.endDate
      last[m.b] = m.endDate
    }
    i = j
  }
  const final = {}
  for (const id of Object.keys(ratings)) final[id] = { rating: ratings[id], games: games[id], lastBatchDate: last[id] ?? null }
  return { rows, ratings: final, skipped }
}

const keyOf = (r) => `${r.matchupId}${BATCH_ID_SEPARATOR}${r.managerId}`
const num = (x, y) => Math.abs(Number(x) - Number(y)) <= EPSILON

// 兩列是不是「完全相同的結算結果」：指紋、結算前分數與場數、K、預期、成績、變動都要一致
export function sameRow(x, y) {
  return (
    x.matchupId === y.matchupId && x.managerId === y.managerId && x.opponentId === y.opponentId && x.leagueId === y.leagueId &&
    x.batchDate === y.batchDate && x.weekNumber === y.weekNumber && x.fingerprint === y.fingerprint && x.result === y.result &&
    Boolean(x.playoff) === Boolean(y.playoff) && x.scoringType === y.scoringType && x.gamesBefore === y.gamesBefore &&
    num(x.ratingBefore, y.ratingBefore) && num(x.ratingAfter, y.ratingAfter) && num(x.k, y.k) && num(x.expected, y.expected) &&
    num(x.score, y.score) && num(x.delta, y.delta)
  )
}

/**
 * 已存的結算結果（stored）和這次重放（computed）比對，找出「第一個不一樣的結算日」。
 * 回傳 null 表示完全一致，什麼都不用改；否則回傳那一天（YYYY-MM-DD）：從那天起（含）的歷史列要整批刪掉重寫。
 * 不一樣包含：指紋變了（分數被修正）、前面某批變了所以結算前分數跟著變、多了或少了對戰（例如之前沒定案現在定案了）。
 */
export function firstDifferentBatch(stored, computed) {
  const byKey = (rows) => new Map(rows.map((r) => [keyOf(r), r]))
  const s = byKey(stored)
  const c = byKey(computed)
  let earliest = null
  const mark = (date) => {
    if (earliest === null || date < earliest) earliest = date
  }
  for (const [k, row] of c) {
    const old = s.get(k)
    if (!old || !sameRow(old, row)) mark(row.batchDate)
  }
  for (const [k, row] of s) {
    if (!c.has(k)) mark(row.batchDate)
  }
  return earliest
}

/** manager_ratings 要怎麼改：回傳 { upsert: [...], remove: [玩家id...] }（只列有差異的） */
export function diffRatings(storedRatings, computedRatings) {
  const stored = new Map(storedRatings.map((r) => [r.managerId, r]))
  const upsert = []
  for (const [managerId, v] of Object.entries(computedRatings)) {
    const old = stored.get(managerId)
    if (!old || !num(old.rating, v.rating) || old.games !== v.games || (old.lastBatchDate ?? null) !== (v.lastBatchDate ?? null)) {
      upsert.push({ managerId, rating: v.rating, games: v.games, lastBatchDate: v.lastBatchDate })
    }
  }
  const remove = [...stored.keys()].filter((id) => !(id in computedRatings))
  return { upsert, remove }
}
