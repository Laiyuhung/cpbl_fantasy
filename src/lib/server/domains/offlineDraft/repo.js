import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'

// 手動登錄選秀（離線登錄，#503／#511）的資料存取。寫入一律經過資料庫函式 offline_draft_*（20270180），這裡不直接寫表。

// 用 select('*')：manual_draft_deadline 是 20270178 才新增的欄位，欄位還不存在時不能因為明確選它而整個讀取失敗
export const findSettings = (leagueId) => supabase.from('league_settings').select('*').eq('league_id', leagueId).maybeSingle()
export const findStatus = (leagueId) => supabase.from('league_statuses').select('status').eq('league_id', leagueId).maybeSingle()
export const findFinalized = (leagueId) => supabase.from('league_finalized_status').select('id').eq('league_id', leagueId).maybeSingle()
export const listMembers = (leagueId) => supabase.from('league_members').select('manager_id, nickname, role, joined_at').eq('league_id', leagueId).order('joined_at', { ascending: true })
export const findDraftRow = (leagueId) => supabase.from('league_offline_drafts').select('draft_id, state, rounds, revision, started_at, updated_at, submitted_at').eq('league_id', leagueId).maybeSingle()
export const listEntries = (draftId) => supabase.from('league_offline_draft_entries').select('manager_id, slot, player_id').eq('draft_id', draftId).order('manager_id', { ascending: true }).order('slot', { ascending: true })
// 籤表（逐輪顯示用；只讀、欄位固定）：開始登錄時建立的空籤表，送出後每個順位帶 player_id
export const listPicks = (leagueId) => supabase.from('draft_picks').select('round_number, pick_number, manager_id, player_id').eq('league_id', leagueId).order('pick_number', { ascending: true })
export const listPlayersByIds = (ids) => supabase.from('player_list').select('player_id, name, team, identity').in('player_id', ids)
export const findLeagueName = (leagueId) => supabase.from('league_settings').select('league_name').eq('league_id', leagueId).maybeSingle()

export const startRpc = (leagueId, actorId, managerOrder, pickSequence = null) => supabase.rpc('offline_draft_start', {
  p_league_id: leagueId, p_actor: actorId, p_manager_order: managerOrder,
  ...(pickSequence ? { p_pick_sequence: pickSequence } : {}),
})
export const saveRpc = (leagueId, actorId, draftId, revision, entries) => supabase.rpc('offline_draft_save', { p_league_id: leagueId, p_actor: actorId, p_draft_id: draftId, p_revision: revision, p_entries: entries })
export const submitRpc = (leagueId, actorId, draftId, revision) => supabase.rpc('offline_draft_submit', { p_league_id: leagueId, p_actor: actorId, p_draft_id: draftId, p_revision: revision })
export const discardRpc = (leagueId, actorId, draftId, revision) => supabase.rpc('offline_draft_discard', { p_league_id: leagueId, p_actor: actorId, p_draft_id: draftId, p_revision: revision })
