import 'server-only'
// 把「官網比賽數據」（cpbl_game_boxscores 的 data，格式見 cpblLive.js 的 normalize）整理成
// 後台「數據登錄」頁貼上框吃的純文字格式（跟從官網 box 頁複製貼上的格式相同），
// 這樣預覽、球員對應、比分檢查、寫入都走原本的流程，不用另外做一套。
//
//   第一行：球隊名（二軍加「二軍」）
//   打擊：表頭（含「打數」）＋每位打者一行：棒次 姓名 守位 AB R H RBI 2B 3B HR DP BB IBB HBP K SH SF SB CS E AVG
//   投球：表頭（含「投球局數」）＋每位投手一行：順序 姓名 (勝敗/救援/中繼) IP BF NP S H HR BB IBB HBP K WP BK R ER E ERA WHIP
//
// 沒有設定的欄位補 0。ERA／WHIP：官網資料沒有「球季」值，這裡放這一場的值（登錄頁不會用它算排名，排名都由原始數據加總）。

const BAT_HEADER = '打數 得分 安打 打點 二安 三安 全壘打 雙殺打 四壞 故意四壞 觸身 三振 犧打 犧飛 盜壘 盜壘失敗 失誤 打擊率'
const PIT_HEADER = '投球局數 面對打席 投球數 好球數 被安打 被全壘打 四壞 故意四壞 觸身 三振 暴投 投手犯規 失分 責失 失誤 防禦率 每局被上壘率'

const clean = (s) => String(s || '').replace(/[\s*#◎]/g, '')
const fix = (n, d) => (Number.isFinite(n) ? n.toFixed(d) : (0).toFixed(d))

/** 投手的勝敗／救援／中繼標記（登錄頁認 W、L、SV、HLD、BS）。 */
function recordOf(p) {
  if (p.decision === 'W' || p.decision === 'L') return p.decision
  if (p.save) return 'SV'
  if (p.save_fail) return 'BS'
  if (p.hold) return 'HLD'
  return null
}

function batterLine(b) {
  const pos = (b.positions && b.positions.length ? b.positions : ['DH']).join(',')
  const avg = b.season_avg == null ? 0 : b.season_avg
  return [
    b.battingOrder ?? 0, clean(b.name), pos,
    b.at_bats, b.runs, b.hits, b.rbis, b.doubles, b.triples, b.home_runs, b.double_plays,
    b.walks, b.ibb, b.hbp, b.strikeouts, b.sacrifice_bunts, b.sacrifice_flies, b.stolen_bases, b.caught_stealing, b.errors,
    fix(avg, 3),
  ].join(' ')
}

function pitcherLine(p) {
  const outs = Number(p.outs) || 0
  const ip = outs / 3
  const era = outs > 0 ? (p.earned_runs * 9) / ip : 0
  const whip = outs > 0 ? (p.walks + p.hits_allowed) / ip : 0
  const rec = recordOf(p)
  return [
    p.order, clean(p.name), ...(rec ? [`(${rec})`] : []),
    p.innings_pitched, p.batters_faced, p.pitches_thrown, p.strikes_thrown, p.hits_allowed, p.home_runs_allowed,
    p.walks, p.ibb, p.hbp, p.strikeouts, p.wild_pitches, p.balks, p.runs_allowed, p.earned_runs, p.errors,
    fix(era, 2), fix(whip, 2),
  ].join(' ')
}

/**
 * @param {object} box   cpbl_game_boxscores.data
 * @param {'away'|'home'} side
 * @param {{minor?: boolean}} opts   二軍比賽第一行會加「二軍」（登錄頁靠它判斷 is_major）
 * @returns {{ team: string, runs: number, batters: number, pitchers: number, text: string }}
 */
export function buildTeamText(box, side, { minor = false } = {}) {
  const t = side === 'away' ? 1 : 2
  const team = box[side]?.teamName || ''
  const batters = (box.batters || []).filter((b) => Number(b.visitingHomeType) === t)
  const pitchers = (box.pitchers || []).filter((p) => Number(p.visitingHomeType) === t)
  const lines = [
    `${team}${minor ? ' 二軍' : ''}`,
    BAT_HEADER,
    ...batters.map(batterLine),
    PIT_HEADER,
    ...pitchers.map(pitcherLine),
  ]
  return { team, runs: Number(box[side]?.runs) || 0, batters: batters.length, pitchers: pitchers.length, text: lines.join('\n') }
}
