// 歷史賽季頁的季後賽對戰圖資料：沿用總覽的新版對戰圖（PlayoffBracket，資料格式是資料庫函式 playoff_plan 的回傳），
// 但歷史聯盟是「已經打完的固定資料」，要和實際打過的比賽一致。
//   · 舊聯盟（legacy）的季後賽是手動排的，playoff_plan 會另外「推算」出排名賽等實際沒有打的場次（沒有對應的對戰）。
//     這些場次在歷史頁不能畫（會顯示成沒有比分的已結束場次），所以只留：有對應真實對戰（matchup_id）的場次，以及輪空。
//     輪空也只留季後賽賽道（trk 'P'）的（和手動排的 bye 列吻合）；排名賽賽道（trk 'C'）推算出來的輪空沒有真實對應，不畫。
//   · 新版引擎產生的聯盟，每一場都是真的（排名賽也有對應對戰），原樣呈現。
// 純函式，沒有 plan（或沒有季後賽）回 null，歷史頁會退回原本的對戰圖。
export function historyPlayoffPlan(plan) {
  if (!plan || !plan.enabled || !Array.isArray(plan.nodes)) return null
  const nodes = plan.legacy ? plan.nodes.filter((n) => (n.kind === 'bye' && n.trk === 'P') || n.matchup_id) : plan.nodes
  if (!nodes.some((n) => n.kind === 'match')) return null
  return { ...plan, nodes }
}

/** 歷史頁季後賽分頁怎麼畫：有可用的 plan（nodes 是非空陣列）→ 'bracket'（新版對戰圖）；否則 'legacy'（退回原本的對戰圖）。 */
export function playoffViewMode(playoffs) {
  const nodes = playoffs?.plan?.nodes
  return Array.isArray(nodes) && nodes.length > 0 ? 'bracket' : 'legacy'
}
