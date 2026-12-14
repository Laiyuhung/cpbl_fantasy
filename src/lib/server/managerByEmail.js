import 'server-only'

// 信箱查帳號：不分大小寫（新註冊的信箱一律存小寫，舊帳號可能有大寫），同時有多筆時優先完全相同的那一筆。
// select 一定會帶上 email_address（用來挑完全相同的那筆）。
export const escapeLike = (s) => String(s).replace(/[\\%_]/g, (c) => '\\' + c)

export async function findManagerByEmail(supabase, rawEmail, select) {
  const email = String(rawEmail ?? '').trim()
  if (!email) return { data: null, error: null }
  const cols = /(^|,)\s*email_address\s*(,|$)/.test(select) ? select : `${select}, email_address`
  const { data, error } = await supabase.from('managers').select(cols).ilike('email_address', escapeLike(email)).limit(5)
  if (error) return { data: null, error }
  const rows = data || []
  return { data: rows.find((r) => r.email_address === email) || rows[0] || null, error: null }
}

/** 這個信箱已經有別的帳號在用嗎（不分大小寫；excludeId 排除自己） */
export async function emailTaken(supabase, rawEmail, excludeId = null) {
  const email = String(rawEmail ?? '').trim()
  let q = supabase.from('managers').select('manager_id').ilike('email_address', escapeLike(email)).limit(2)
  if (excludeId) q = q.neq('manager_id', excludeId)
  const { data, error } = await q
  if (error) throw error
  return (data || []).length > 0
}
