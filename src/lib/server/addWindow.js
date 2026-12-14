import 'server-only'
// 「每週 Add 次數」的計算區間（#220）。
//   規則：以週次表 schedule_week 的異動週（kind = 'add'）為準——今天落在哪個異動週，就只數那一段區間內的 ADD／WAIVER ADD，
//   上限就是聯盟設定的「每週最多 Add 次數」，不乘任何倍數（長週在表裡拆成多個異動週）。
//   沒有對應異動週的日期（2026 舊賽季，週次還放在舊表）維持原本的算法：聯盟自己的那一週，倍數＝舊表 schedule_date 在該週內開始的週數。
//   SQL 端（Waiver 結算）用 acquisition_window()，兩邊要一致。
// 這個檔案不使用 '@/' 別名，node 測試腳本也能直接用。

/** 純函式：addRow＝今天所在的異動週（沒有就 null）；legacyCount＝舊表在該週內開始的週數；weekData＝聯盟自己的那一週。 */
export function pickAddWindow(addRow, legacyCount, weekData) {
  if (addRow) return { start: addRow.week_start, end: addRow.week_end, multiplier: 1, source: 'add_week' }
  return { start: weekData.week_start, end: weekData.week_end, multiplier: legacyCount > 0 ? legacyCount : 1, source: 'legacy' }
}

/**
 * 查今天的 Add 計算區間。回傳 { start, end, multiplier, source }。
 * 查詢失敗時退回舊算法（只記錄錯誤，不讓加人整個失敗）。
 */
export async function loadAddWindow(supabase, weekData, today) {
  const { data: addRow, error } = await supabase
    .from('schedule_week')
    .select('week_start, week_end')
    .eq('kind', 'add')
    .lte('week_start', today)
    .gte('week_end', today)
    .order('season', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) console.error('[addWindow] 讀取異動週失敗，改用舊算法：', error.message)
  if (addRow) return pickAddWindow(addRow, 0, weekData)

  const { count, error: countError } = await supabase
    .from('schedule_date')
    .select('*', { count: 'exact', head: true })
    .gte('week_start', weekData.week_start)
    .lte('week_start', weekData.week_end)
  if (countError) console.error('[addWindow] 讀取舊週次表失敗：', countError.message)
  return pickAddWindow(null, count || 0, weekData)
}
