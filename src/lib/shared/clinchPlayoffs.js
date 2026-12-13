// 「已確定晉級季後賽」（clinched playoffs）的判斷。只看結算戰績（已結束的對戰），不含進行中的即時比分。
//
// 做法（保守、不會誤判）：每一隊的最終勝率一定落在區間內——
//   最差：剩下的對戰全輸 → 勝點不變，場數（W+L+T）加上剩餘單位
//   最好：剩下的對戰全贏 → 勝點加上剩餘單位
// 若「最好情況不輸給我最差情況」的其他隊少於晉級隊數，我就一定進季後賽（同勝率一律當作對方可能排在前面，因為同分規則看不確定的比分）。
//   勝點 = W + 0.5 × T；單位：類別制（Head-to-Head）每場對戰結算 N 個類別，其他計分方式每場對戰只算 1 勝／敗／和。
// 沒考慮「兩隊彼此對戰時不可能雙方都全贏」，所以是充分但不必要條件：顯示 x 的一定已經晉級，但可能比實際晚幾週才出現。

// 'Playoffs' 設定字串（例如 '4 teams - 2 weeks'）→ 晉級隊數；沒有季後賽或看不懂回傳 0
export function playoffSpots(playoffsSetting) {
  const m = String(playoffsSetting ?? '').match(/^\s*(\d+)\s*team/i)
  return m ? Number(m[1]) : 0
}

const num = (v) => Number(v) || 0

// standings：[{ manager_id, wins, losses, ties }]（結算戰績）
// matchups：這個聯盟例行賽的所有對戰 [{ manager_id_a, manager_id_b, winner_manager_id, is_tie }]（沒有對手＝輪空，不算）
// spots：晉級隊數；unit：每場對戰的結算單位數（類別制＝類別總數，其他＝1）
// 回傳 Set<manager_id>
export function computeClinched({ standings, matchups, spots, unit }) {
  const clinched = new Set()
  const teams = standings || []
  if (!spots || spots <= 0 || spots >= teams.length || !(unit > 0)) return clinched

  const remaining = new Map(teams.map((t) => [t.manager_id, 0]))
  for (const m of matchups || []) {
    if (!m.manager_id_a || !m.manager_id_b) continue
    if (m.winner_manager_id || m.is_tie) continue // 已結算
    if (remaining.has(m.manager_id_a)) remaining.set(m.manager_id_a, remaining.get(m.manager_id_a) + 1)
    if (remaining.has(m.manager_id_b)) remaining.set(m.manager_id_b, remaining.get(m.manager_id_b) + 1)
  }

  const bounds = teams.map((t) => {
    const points = num(t.wins) + 0.5 * num(t.ties)
    const played = num(t.wins) + num(t.losses) + num(t.ties)
    const left = remaining.get(t.manager_id) * unit
    const total = played + left
    return {
      id: t.manager_id,
      worst: total > 0 ? points / total : 0,
      best: total > 0 ? (points + left) / total : 0,
    }
  })

  for (const me of bounds) {
    const canPass = bounds.filter((o) => o.id !== me.id && o.best >= me.worst).length
    if (canPass < spots) clinched.add(me.id)
  }
  return clinched
}

// 每場對戰的結算單位：類別制 = 類別總數（打者＋投手），其他計分方式 = 1
export function matchupUnit({ scoringType, batterCategories, pitcherCategories, fallbackCategories }) {
  if (scoringType !== 'Head-to-Head') return 1
  const n = (Array.isArray(batterCategories) ? batterCategories.length : 0) + (Array.isArray(pitcherCategories) ? pitcherCategories.length : 0)
  return n > 0 ? n : (fallbackCategories || 0)
}
