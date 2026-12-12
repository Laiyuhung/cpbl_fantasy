import 'server-only'
// 歷史聯盟 API 共用：把一批球員 ID 換成名字與球隊（分批查詢，避免網址太長）。
import supabaseAdmin from '@/lib/server/supabaseAdmin'

export async function loadPlayers(ids) {
  const unique = [...new Set(ids.filter(Boolean))]
  const map = new Map()
  for (let i = 0; i < unique.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('player_list').select('player_id, name, team, batter_or_pitcher, english_last_name').in('player_id', unique.slice(i, i + 100))
    if (error) throw error
    for (const p of data || []) map.set(p.player_id, { id: p.player_id, name: p.name, team: p.team, type: p.batter_or_pitcher, english_last_name: p.english_last_name })
  }
  return map
}
