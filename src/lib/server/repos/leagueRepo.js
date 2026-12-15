import 'server-only'
import supabaseAdmin from '@/lib/server/supabaseAdmin'

// 聯盟的設定、狀態、成員：最常被查的三張表（league_settings／league_statuses／league_members）的讀取集中在這裡。
// 注入 client（預設 supabaseAdmin），測試可以丟假的；每個函式都回 { data, error }（和 supabase 一樣），不丟例外、不轉成 HTTP 回應。
// 其他領域（roster、draft、trade、waiver、player）之後各開一個 repo。
export function createLeagueRepo(client = supabaseAdmin) {
  return {
    /** 一個聯盟的設定。columns 要明確列出需要的欄位（預設 '*' 只給還沒盤點欄位的舊呼叫端用）。查無此聯盟時 data 是 null、error 是 null */
    getSettings: (leagueId, columns = '*') => client.from('league_settings').select(columns).eq('league_id', leagueId).maybeSingle(),
    /** 聯盟狀態字串（pre-draft、drafting now、in season…）。查無此聯盟時 data 是 null */
    getStatus: async (leagueId) => {
      const { data, error } = await client.from('league_statuses').select('status').eq('league_id', leagueId).maybeSingle()
      return { data: data?.status ?? null, error }
    },
    /** 某個人在這個聯盟的成員資料（沒有是 null） */
    getMember: (leagueId, managerId, columns = 'manager_id, role, nickname') => client.from('league_members').select(columns).eq('league_id', leagueId).eq('manager_id', managerId).maybeSingle(),
    /** 聯盟所有成員 */
    listMembers: (leagueId, columns = 'manager_id, role, nickname') => client.from('league_members').select(columns).eq('league_id', leagueId),
  }
}

export const leagueRepo = createLeagueRepo()
