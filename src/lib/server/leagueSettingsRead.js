import 'server-only'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { normalizeLeagueSettings } from '@/lib/shared/leagueSettings'

/**
 * 讀一個聯盟的設定。columns 是要 select 的欄位（字串，不要用 '*'）。
 * 回傳 { raw, settings, error }：raw 是資料庫原樣，settings 是 normalizeLeagueSettings(raw)（raw 為 null 時是 {}）。
 */
export async function getLeagueSettings(leagueId, columns, supabase = supabaseAdmin) {
  const { data, error } = await supabase.from('league_settings').select(columns).eq('league_id', leagueId).maybeSingle()
  return { raw: data || null, settings: normalizeLeagueSettings(data), error: error || null }
}
