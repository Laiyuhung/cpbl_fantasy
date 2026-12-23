// 同分／平手時「誰前誰後、為什麼」的文字（戰績表、季後賽對戰圖共用；純函式，方便測試）。

const pct = (x) => `${Math.round(Number(x) * 1000) / 10}%`
const signed = (x) => { const n = Math.round(Number(x) * 100) / 100; return `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}` }
const num = (x) => String(Math.round(Number(x) * 100) / 100)

/**
 * 戰績表：note 是 explainStandingsTies 給的 { step, a, b, group }；nextName＝排在下一列的球隊名稱。
 * 文字掛在「排在前面的那一隊」底下：「同勝率，領先 X：…」
 */
export function standingsTieText(note, nextName) {
  if (!note) return ''
  const head = `同勝率，領先 ${nextName}`
  switch (note.step) {
    case 'h2h': return `${head}：${note.group > 2 ? `同分的 ${note.group} 隊之間` : ''}例行賽對戰勝率 ${pct(note.a)} vs ${pct(note.b)}`
    case 'lastNet': return `${head}：對戰成績相同，上一週淨分 ${signed(note.a)} vs ${signed(note.b)}`
    case 'lot': return `${head}：對戰成績與上一週淨分都相同，抽籤決定`
    case 'wins': return `${head}：勝場 ${num(note.a)} vs ${num(note.b)}`
    case 'points': return `${head}：勝場相同，總得分 ${num(note.a)} vs ${num(note.b)}`
    case 'tied': return `與 ${nextName} 完全同分（名次並列）`
    default: return ''
  }
}

/**
 * 戰績表「!」說明視窗用的結構化內容（和 standingsTieText 同一套規則，只是拆成欄位，方便排版）。
 * note：explainStandingsTies 的 { step, a, b, group }；aName＝排在前面的隊、bName＝排在後面的隊。
 * 回傳 { rule（用哪一關分出先後）, values: [aText, bText] | null, detail（補充一句話） }。
 */
export function standingsTieDetail(note, aName, bName) {
  if (!note) return null
  switch (note.step) {
    case 'h2h': return { rule: '例行賽對戰勝率', values: [pct(note.a), pct(note.b)], detail: note.group > 2 ? `只計同分的 ${note.group} 隊彼此之間的對戰。` : '只計這兩隊彼此之間的例行賽對戰。' }
    case 'lastNet': return { rule: '上一週淨分', values: [signed(note.a), signed(note.b)], detail: '例行賽對戰勝率相同，改比上一週（自己得分減對手得分）。' }
    case 'lot': return { rule: '抽籤', values: null, detail: '例行賽對戰勝率與上一週淨分都相同，由抽籤決定先後。' }
    case 'wins': return { rule: '勝場', values: [num(note.a), num(note.b)], detail: '勝率相同時，勝場多的排前面。' }
    case 'points': return { rule: '總得分', values: [num(note.a), num(note.b)], detail: '勝率與勝場都相同，改比總得分。' }
    case 'tied': return { rule: '完全同分', values: null, detail: `${aName} 與 ${bName} 的勝率、勝場與總得分都相同，名次並列。` }
    default: return null
  }
}

/**
 * 某一列要顯示在「!」說明視窗裡的項目：和上一列（rows[i-1]，若 note 指向本隊）與下一列（本隊自己的 tie_note）各一項。
 * rows：戰績列（由上到下，含 manager_id、nickname、tie_note）；nickOf(id)：取隊名。沒有任何說明時回傳空陣列。
 * 每項：{ role: 'ahead'（本隊排前面）| 'behind'（本隊排後面）, other: 對方隊名, note }
 */
export function tieNoteItems(rows, index, nickOf) {
  const me = rows[index]
  if (!me) return []
  const items = []
  const prev = rows[index - 1]
  if (prev?.tie_note && prev.tie_note.next === me.manager_id) items.push({ role: 'behind', other: nickOf(prev.manager_id), note: prev.tie_note })
  if (me.tie_note) items.push({ role: 'ahead', other: nickOf(me.tie_note.next), note: me.tie_note })
  return items
}

/**
 * 季後賽平手（兩隊比分相同）怎麼判勝負，和資料庫 playoff_engine 一致：
 *   · 聯盟設定 Head-to-head：比例行賽雙方對戰的勝場（誰多誰贏）；相同 → 種子高的贏
 *   · 其他（Higher seed wins）：種子高的贏
 * rule：league_settings.playoff_tie_breaker；aSd／bSd：兩隊種子；h2hA／h2hB：例行賽雙方對戰各贏幾場（沒有資料給 0）。
 */
export function playoffTieReason({ rule, aSd, bSd, h2hA = 0, h2hB = 0, h2hKnown = true, actualWinnerSd = null }) {
  const useH2h = rule === 'Head-to-head'
  const wa = useH2h ? Number(h2hA) || 0 : 0
  const wb = useH2h ? Number(h2hB) || 0 : 0
  let winnerSd, kind
  if (useH2h && !h2hKnown) { winnerSd = actualWinnerSd ?? null; kind = 'h2h-unknown' } // 沒有例行賽資料：不推定誰贏（不能直接當作高種子勝出）
  else if (wa > wb) { winnerSd = aSd; kind = 'h2h' }
  else if (wb > wa) { winnerSd = bSd; kind = 'h2h' }
  else { winnerSd = aSd < bSd ? aSd : bSd; kind = useH2h ? 'h2h-seed' : 'seed' }
  // 實際決勝的人（資料庫算的）和這裡依規則算的不一致 → 不亂說理由，只說結果
  if (actualWinnerSd != null && winnerSd !== actualWinnerSd) { winnerSd = actualWinnerSd; kind = 'unknown' }
  return { rule: useH2h ? 'Head-to-head' : 'Higher seed wins', kind, a_sd: aSd, b_sd: bSd, h2h_a: wa, h2h_b: wb, winner_sd: winnerSd }
}

export function playoffTieText(reason) {
  if (!reason) return ''
  const loserSd = reason.winner_sd === reason.a_sd ? reason.b_sd : reason.a_sd
  const lead = '雙方比分相同'
  if (reason.kind === 'h2h') return `${lead}，依聯盟設定比例行賽對戰勝場：#${reason.a_sd} ${reason.h2h_a} 勝 vs #${reason.b_sd} ${reason.h2h_b} 勝，#${reason.winner_sd} 勝出`
  if (reason.kind === 'h2h-unknown') return `${lead}，依聯盟設定先比例行賽對戰勝場、仍相同再比種子（對戰資料不足，無法顯示勝場）${reason.winner_sd != null ? `：#${reason.winner_sd} 勝出` : '，無法判定勝方'}`
  if (reason.kind === 'unknown') return `${lead}，依聯盟設定的平手規則由 #${reason.winner_sd} 勝出`
  if (reason.kind === 'h2h-seed') return `${lead}，例行賽對戰勝場也相同（各 ${reason.h2h_a} 勝），改由種子較高者勝出：#${reason.winner_sd} 勝 #${loserSd}`
  return `${lead}，依聯盟設定由種子較高者勝出：#${reason.winner_sd} 勝 #${loserSd}`
}

/**
 * 這場季後賽對戰是不是「已結算的平手」（比分相同、沒有 winner_manager_id，而且已經定案）。
 * 定案 ＝ 引擎已經寫入 tiebreak_winner_id，或那一週已經結束、而且結束後有被 update_matchup_scores 重算過（和 playoff_engine 判斷比分定案的條件相同）。
 * 比分相同但還沒結算（0:0、進行中、剛結束還沒重算）不算平手。
 * todayTw：台灣今天 YYYY-MM-DD；dateOf(updated_at)：把時間轉成台灣日期 YYYY-MM-DD。
 */
export function isSettledTiedMatchup(m, todayTw, dateOf) {
  if (!m || m.winner_manager_id != null) return false
  if (Number(m.score_a) !== Number(m.score_b)) return false
  if (m.tiebreak_winner_id) return true
  const end = String(m.end_date || '').slice(0, 10)
  if (!end || !(todayTw > end) || !m.updated_at) return false
  return dateOf(m.updated_at) > end
}
