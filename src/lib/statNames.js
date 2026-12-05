// 數據項目的中文名稱（縮寫本身維持英文）。聯盟設定、圖例、加入聯盟、歷史賽季設定…顯示項目名稱的地方共用這一份。
//   項目的值是英文全名加縮寫，例如 'Plate Appearances (PA)'；畫面上顯示成兩行：
//     打席 (PA)                      ← 中文全名＋縮寫
//     Plate Appearances (PA)         ← 英文全名＋縮寫
export const STAT_ZH = {
  GP: '出賽場數', PA: '打席', AB: '打數', H: '安打', '1B': '一壘安打', '2B': '二壘安打', '3B': '三壘安打', HR: '全壘打',
  XBH: '長打', TB: '壘打數', R: '得分', RBI: '打點', K: '三振', BB: '四壞球', HBP: '觸身球', SH: '犧牲短打', SF: '犧牲飛球',
  SB: '盜壘', CS: '盜壘失敗', GIDP: '雙殺打', CYC: '完全打擊', AVG: '打擊率', OBP: '上壘率', SLG: '長打率', OPS: '攻擊指數',
  APP: '登板場數', GS: '先發場數', RAPP: '救援登板場數', IP: '投球局數', OUT: '出局數', TBF: '面對打者數', PC: '投球數',
  W: '勝投', L: '敗投', HLD: '中繼成功', SV: '救援成功', 'SV+HLD': '救援＋中繼', RW: '救援勝投', RL: '救援敗投',
  RA: '失分', ER: '責任失分', IBB: '故意四壞', QS: '優質先發', CG: '完投', SHO: '完封', PG: '完全比賽', NH: '無安打比賽',
  ERA: '防禦率', WHIP: '每局被上壘率', 'WIN%': '勝率', 'K/9': '每九局三振', 'BB/9': '每九局保送', 'K/BB': '三振保送比',
  'H/9': '每九局被安打', OBPA: '被上壘率',
}

// 投手的 H、HR、K、BB、HBP 是「被／奪／保送」的意思，和打者的同縮寫不同
const PITCHER_ZH = { H: '被安打', HR: '被全壘打', K: '奪三振', BB: '保送', HBP: '觸身球' }

/** 'Plate Appearances (PA)' → 'PA'；'(Walks + Hits)/ Innings Pitched (WHIP)' → 'WHIP'（取最後一組括號）；沒有括號回 null */
export const statAbbr = (option) => (String(option ?? '').match(/\(([^()]+)\)\s*$/) || [])[1] || null

/** 縮寫 → 中文名稱（沒有對照回 null） */
export const statZhName = (abbr, pitcher = false) => (pitcher && PITCHER_ZH[abbr]) || STAT_ZH[abbr] || null

/** 'Plate Appearances (PA)' → '打席 (PA)'（中文全名＋縮寫）；沒有中文對照回 null */
export function statZhLabel(option, pitcher = false) {
  const abbr = statAbbr(option)
  const zh = abbr ? statZhName(abbr, pitcher) : null
  return zh ? `${zh} (${abbr})` : null
}
