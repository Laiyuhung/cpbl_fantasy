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
  if (useH2h && !h2hKnown) { winnerSd = actualWinnerSd ?? (aSd < bSd ? aSd : bSd); kind = 'h2h-unknown' }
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
  if (reason.kind === 'h2h-unknown') return `${lead}，依聯盟設定先比例行賽對戰勝場、仍相同再比種子（對戰資料不足，無法顯示勝場）：#${reason.winner_sd} 勝出`
  if (reason.kind === 'unknown') return `${lead}，依聯盟設定的平手規則由 #${reason.winner_sd} 勝出`
  if (reason.kind === 'h2h-seed') return `${lead}，例行賽對戰勝場也相同（各 ${reason.h2h_a} 勝），改由種子較高者勝出：#${reason.winner_sd} 勝 #${loserSd}`
  return `${lead}，依聯盟設定由種子較高者勝出：#${reason.winner_sd} 勝 #${loserSd}`
}
