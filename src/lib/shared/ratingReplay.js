// 玩家積分（issue #484）的「整批重放」：把全站已定案的對戰依結束日排好，一批一批用 rating.js 的 settleWeek 算出每個人的戰績分。
// 純函式：不碰資料庫、不讀時間（今天的日期由呼叫端傳入），輸入什麼就算什麼；公式全部在 rating.js，這裡只負責「哪些對戰要算、依什麼順序、怎麼和已存的結果比對」。
//
// 為什麼整批重放：Elo 是連續的，第 3 週某場的結果改了，之後每一週的分數都會受影響（連對手的下一場也會連鎖）。
// 所以不去「修補」單場，而是每次都從頭算一遍，和資料庫裡已存的結果比對，從第一個不一樣的結算日起整批改寫。
// 全站每季只有幾千場對戰，成本很低；而且結果只取決於輸入，重跑幾次都一樣（冪等）。

import { RATING_DEFAULTS, settleWeek, lsi as leagueStrength, kMultiplier, anchorPull, seasonRegression } from './rating.js'
import { isoWeekStart } from './ratingDates.js'

export { isoWeekStart }

// 積分自 2027 賽季起算（維護者 2026-12-28 決定）：結束日早於這天的對戰一律不算，不回補 2026。
export const RATING_EPOCH_DATE = '2027-01-01'

/**
 * 賽季邊界（季末往 500 拉回 25%，#484 第四節）：每個日曆年的 1 月 1 日。
 * CPBL 賽季在 3～10 月，1 月 1 日一定在休賽季，不會把賽季切成兩半；也不需要另外維護賽季日期表。
 * 第一個賽季是 epoch 所在的年度（2027），所以第一個邊界是 epoch 年度的下一年 1 月 1 日（2028-01-01）。
 * 回傳 epoch 之後、≤ today 的所有邊界（由舊到新）。today 是台灣日期字串 YYYY-MM-DD；沒給 today 就沒有邊界。
 * 隔了好幾年都沒有對戰時每個邊界都會各拉回一次（每過一個賽季就拉回一次，與誰有沒有出賽無關）。
 */
export function seasonBoundaries({ epoch = RATING_EPOCH_DATE, today } = {}) {
  if (!today) return []
  const first = Number(String(epoch).slice(0, 4)) + 1
  const last = Number(String(today).slice(0, 4))
  const out = []
  for (let y = first; y <= last; y++) out.push(`${y}-01-01`)
  return out.filter((d) => d <= today)
}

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

// isoWeekStart（YYYY-MM-DD 所在日曆週的週一）在 ratingDates.js：錨點拉回「每位玩家每週只拉一次」用它當「週」的定義。

// Map 或一般物件都收（呼叫端方便）
const getFrom = (src) => (id) => (src instanceof Map ? src.get(id) : src?.[id])

/**
 * 整批重放。
 * matchups：已通過 isSettleable 的對戰，每筆
 *   { id, leagueId, weekNumber, weekType, endDate, a, b, winner, isTie, scoreA, scoreB, tieCats, scoringType }
 * opts：rating.js 的 RATING_DEFAULTS 可覆寫的參數，加上可選的 skill（見下）。
 * 回傳：
 *   rows    每場對戰每位玩家一列（依結算日、對戰 id、a 先 b 後排序）。除了戰績分欄位，另有
 *             lsiMultiplier  這場套用的聯盟強度 K 倍率（沒有 skill 時是 1；k 已經包含它）
 *             anchorPull     錨點拉回量。一位玩家在一個結算日若被拉回，只記在他當天的第一列（依對戰 id），其餘列是 0，
 *                            所以把同一位玩家的列加總不會重複計算；沒有 skill 或當天沒被拉回時是 0。
 *             ratingAfter = ratingBefore + delta（只含這場對戰，不含錨點拉回；玩家目前的分數以 ratings 為準）
 *   ratings { 玩家id: { rating, games, lastBatchDate } }（所有出現過的玩家，含錨點拉回）
 *   skipped 資料異常而略過的對戰 [{ id, reason }]
 * 同一個結算日（endDate）的所有對戰用「該日開始前」的戰績分與場數，不滾動，所以與處理順序無關。
 *
 * seasonRegression（可選；不給時完全沒有季末拉回，結果與沒有這個功能時逐位元相同）：{ today, epoch?, boundaries? }
 *   把每個賽季邊界（預設：epoch 之後每年的 1 月 1 日，≤ today；見 seasonBoundaries）當成一個「季末事件」：
 *   在第一個結束日 ≥ 邊界的結算批次「之前」，對**所有已有積分的玩家**套用 rating.js 的 seasonRegression（預設保留 75%：500 + 0.75 × (分數 − 500)）；
 *   邊界之後完全沒有對戰時，在最後補套用，所以休賽季的 manager_ratings 在邊界當天（今天 ≥ 邊界）就已經拉回。
 *   - 守恆：拉回是對所有人的同一個仿射轉換，總和 = 500N + 0.75 × (總和 − 500N)；平均為 500（總和 = 500N）時總和不變，
 *     replay 的每個批次都維持這個不變量（對戰零和、錨點拉回扣平均），所以套用前後 sum(戰績分) = 500 × 人數（容許浮點誤差 1e-9）。
 *   - 場數（games）與最後結算日（lastBatchDate）不動：K 較大的前 10 場只有新帳號才有，跨季不重新開始算。
 *   - 歷史列不記錄這件事（不需要 migration）：歷史列的 ratingBefore 是當時「已含拉回」的值，賽季邊界由日期決定（seasonBoundaries），
 *     之後的個人積分頁若要顯示「季末拉回」，直接用邊界日期與 seasonEvents 推得。結果只取決於輸入（對戰、today、epoch），與處理順序無關、重放冪等。
 *   - 與錨點拉回的關係：邊界事件發生在批次之前，錨點拉回用的是「結算日開始前」的戰績分（已含季末拉回）；「每位玩家每個日曆週只拉一次」的標記不受影響。
 *   回傳多一個 seasonEvents（已套用的邊界 [{ date, retain }]）。
 *
 * skill（可選；不給時行為與 PR 3 完全相同，LSI 倍率 1、沒有錨點拉回）：
 *   {
 *     at(batchDate)    這個結算日當下的實力分，Map（或物件）玩家id → 數字，只列有實力分的人（沒列的當 500）
 *     leagueMembers    Map（或物件）聯盟id → [玩家id…]，算聯盟強度 LSI 用（排除測試盟由呼叫端負責）
 *   }
 *   ratingSkill.js 的 skillProvider(...) 可以直接產生這個物件。
 * 有 skill 時：
 *   - LSI：每個結算日、每個聯盟，用成員的實力分（沒有的當 500）算 lsi → kMultiplier，同一場雙方用同一個倍率（K 對稱，總分守恆）。
 *   - 錨點拉回：每位玩家「每個日曆週（週一起算，以結算日所在週為準）」只拉一次，拉在他當週「第一個有實力分、且出現在結算批次」的結算日：
 *     拉回量 = λ × (實力分 − 該結算日開始前的戰績分)，再扣掉「同一批被拉回玩家」的平均拉回量，使該批拉回量總和恰為 0（守恆）。
 *     沒有實力分的玩家不被拉、也不計入平均。取「當週第一個結算日」而不是最後一個，是為了讓之後才定案的對戰不會改動較早的拉回量。
 *   - 一批裡可拉回的玩家少於 2 位時不拉、也不標記「本週已拉」（#499）：只有一位時扣平均後拉回量一定是 0，若還標記，
 *     這位玩家當週之後（例如週日、人比較多的批次）就再也拉不到了；留給當週之後的批次。
 *     已知取捨：扣平均是在「同一批被拉回的玩家」之間做，批次越小拉回越弱（例如只有兩位玩家時實力分 600／580、戰績分都是 500，
 *     拉回只剩 ±1.00）；聯盟週結束日不一致時不同聯盟的玩家被拉回的力道也會不同。這是「每個結算日結束後總分必須守恆（總和恰為 500 × 人數）」
 *     的直接結果：想讓每個人都用全站平均來扣，就得把所有人放在同一個批次，等於要等「當週最後一場對戰定案」才拉，
 *     而最後一個批次會隨之後才定案的對戰改變，會讓較早的拉回量被反覆改寫。拉回量本來就只有 λ = 0.1 倍的差距，這個力道差異不影響守恆與排序，
 *     所以不採用固定批次，維持「每位玩家取當週第一個可拉回的批次」。
 */
export function replay(matchups, opts) {
  const { skill, seasonRegression: season, ...rest } = opts || {}
  const o = { ...RATING_DEFAULTS, ...rest }
  const skipped = []
  const usable = []
  for (const m of matchups) {
    if (!resultOf(m)) skipped.push({ id: m.id, reason: '勝者不是對戰雙方' })
    else if (m.a === m.b) skipped.push({ id: m.id, reason: '雙方是同一位玩家' })
    else usable.push(m)
  }
  usable.sort((x, y) => compareStrings(x.endDate, y.endDate) || compareStrings(String(x.id), String(y.id)))

  const membersOf = skill ? getFrom(skill.leagueMembers) : null
  const ratings = {}
  const games = {}
  const last = {}
  const pulledWeek = {} // 玩家 → 最近一次被錨點拉回的日曆週（週一日期）
  const rows = []
  const seasonEvents = []
  const boundaries = season ? (season.boundaries ? [...season.boundaries].sort(compareStrings) : seasonBoundaries({ epoch: season.epoch, today: season.today })) : []
  let nextBoundary = 0
  const applyBoundary = () => {
    for (const id of Object.keys(ratings)) ratings[id] = seasonRegression(ratings[id], o)
    seasonEvents.push({ date: boundaries[nextBoundary], retain: o.seasonRetain })
    nextBoundary++
  }
  let i = 0
  while (i < usable.length) {
    let j = i
    while (j < usable.length && usable[j].endDate === usable[i].endDate) j++
    const batch = usable.slice(i, j)
    const batchDate = usable[i].endDate
    while (nextBoundary < boundaries.length && boundaries[nextBoundary] <= batchDate) applyBoundary()
    for (const m of batch) {
      for (const id of [m.a, m.b]) {
        if (!(id in ratings)) {
          ratings[id] = o.startRating
          games[id] = 0
        }
      }
    }

    // 實力分與聯盟強度（沒有 skill 時略過，行為與 PR 3 相同）
    let skillOf = null
    const multiplierOf = new Map()
    if (skill) {
      skillOf = getFrom(skill.at(batchDate))
      for (const leagueId of new Set(batch.map((m) => m.leagueId))) {
        const scores = (membersOf(leagueId) || []).map((id) => skillOf(id) ?? o.startRating).sort((x, y) => x - y)
        multiplierOf.set(leagueId, kMultiplier(leagueStrength({ memberSkillScores: scores }, o), o))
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
          lsiMultiplier: skill ? multiplierOf.get(m.leagueId) : undefined,
        })),
      },
      o,
    )

    // 錨點拉回：用「結算日開始前」的戰績分，每位玩家每個日曆週只拉一次，同一批總和扣到 0
    const pulls = {}
    if (skill) {
      const weekKey = isoWeekStart(batchDate)
      const eligibleRatings = {}
      const eligibleSkills = {}
      for (const id of [...new Set(batch.flatMap((m) => [m.a, m.b]))].sort(compareStrings)) {
        const sk = skillOf(id)
        if (pulledWeek[id] === weekKey || sk === undefined || sk === null) continue
        eligibleRatings[id] = ratings[id]
        eligibleSkills[id] = sk
      }
      if (Object.keys(eligibleRatings).length >= 2) {
        Object.assign(pulls, anchorPull({ ratings: eligibleRatings, skills: eligibleSkills }, o))
        for (const id of Object.keys(pulls)) pulledWeek[id] = weekKey
      }
    }

    const pullRecorded = new Set()
    const pullFor = (id) => {
      if (!(id in pulls) || pullRecorded.has(id)) return 0
      pullRecorded.add(id)
      return pulls[id]
    }
    batch.forEach((m, idx) => {
      const r = week.results[idx]
      const fingerprint = matchupFingerprint(m)
      const base = {
        matchupId: m.id, leagueId: m.leagueId, weekNumber: m.weekNumber, batchDate: m.endDate, scoringType: m.scoringType,
        playoff: m.weekType === 'playoffs', fingerprint, k: r.k, lsiMultiplier: skill ? multiplierOf.get(m.leagueId) : 1,
      }
      const resultA = resultOf(m)
      const resultB = resultA === 'win' ? 'loss' : resultA === 'loss' ? 'win' : 'tie'
      rows.push({
        ...base, managerId: m.a, opponentId: m.b, result: resultA,
        ratingBefore: ratings[m.a], gamesBefore: games[m.a], expected: r.expectedA, score: r.scoreA, delta: r.deltaA, ratingAfter: ratings[m.a] + r.deltaA,
        anchorPull: pullFor(m.a),
      })
      rows.push({
        ...base, managerId: m.b, opponentId: m.a, result: resultB,
        ratingBefore: ratings[m.b], gamesBefore: games[m.b], expected: r.expectedB, score: r.scoreB, delta: r.deltaB, ratingAfter: ratings[m.b] + r.deltaB,
        anchorPull: pullFor(m.b),
      })
    })
    for (const id of Object.keys(week.ratings)) {
      ratings[id] = week.ratings[id] + (pulls[id] ?? 0)
      games[id] = week.games[id]
    }
    for (const m of batch) {
      last[m.a] = m.endDate
      last[m.b] = m.endDate
    }
    i = j
  }
  while (nextBoundary < boundaries.length) applyBoundary()
  const final = {}
  for (const id of Object.keys(ratings)) final[id] = { rating: ratings[id], games: games[id], lastBatchDate: last[id] ?? null }
  return { rows, ratings: final, skipped, seasonEvents }
}

const keyOf = (r) => `${r.matchupId}${BATCH_ID_SEPARATOR}${r.managerId}`
const num = (x, y) => Math.abs(Number(x) - Number(y)) <= EPSILON

// 兩列是不是「完全相同的結算結果」：指紋、結算前分數與場數、K、預期、成績、變動、聯盟強度倍率、錨點拉回量都要一致
// （舊資料沒有 lsiMultiplier／anchorPull 兩欄，視為 1 與 0）
export function sameRow(x, y) {
  return (
    x.matchupId === y.matchupId && x.managerId === y.managerId && x.opponentId === y.opponentId && x.leagueId === y.leagueId &&
    x.batchDate === y.batchDate && x.weekNumber === y.weekNumber && x.fingerprint === y.fingerprint && x.result === y.result &&
    Boolean(x.playoff) === Boolean(y.playoff) && x.scoringType === y.scoringType && x.gamesBefore === y.gamesBefore &&
    num(x.ratingBefore, y.ratingBefore) && num(x.ratingAfter, y.ratingAfter) && num(x.k, y.k) && num(x.expected, y.expected) &&
    num(x.score, y.score) && num(x.delta, y.delta) &&
    num(x.lsiMultiplier ?? 1, y.lsiMultiplier ?? 1) && num(x.anchorPull ?? 0, y.anchorPull ?? 0)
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
