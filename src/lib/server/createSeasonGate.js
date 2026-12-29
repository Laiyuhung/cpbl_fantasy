import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { loadStartScoringOptions } from '@/lib/shared/startScoringOptions'
import { createCutoff } from '@/lib/shared/createCutoff'
import { taiwanToday } from '@/lib/shared/taiwanDate'

// 建立／續開聯盟的日期截止（#507）。選項來源與建立表單的「開始計分日」下拉選單是同一份（schedule_week），不另外維護日期表。
// 讀取失敗（資料庫錯誤）時往外丟，由呼叫端回 500、不放行也不假裝已截止。
export async function loadCreateCutoff({ supabase = supabaseAdmin, today = taiwanToday() } = {}) {
  const info = await loadStartScoringOptions(supabase, today)
  return { info, cutoff: createCutoff({ options: info.options, today }) }
}
