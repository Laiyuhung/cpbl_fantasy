import 'server-only'
// Supabase（PostgREST）單次最多回 1000 列，.limit(5000) 也沒用，超過會「靜靜地少資料」。
// 用法：把原本的查詢包成函式交進來，會分頁讀完並回傳和一般查詢一樣的 { data, error }：
//   const { data, error } = await pagedQuery(() => supabase.from('t').select('a, b').eq('x', 1).order('id'))
// 注意：分頁要有「穩定且唯一」的排序才不會漏列／重複，所以請在查詢裡 .order(主鍵) 當最後一個排序。
const PAGE = 1000

export async function pagedQuery(buildQuery) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await buildQuery().range(from, from + PAGE - 1)
    if (error) return { data: null, error }
    rows.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return { data: rows, error: null }
}

// .in('player_id', ids) 的 ids 太多時網址會過長而失敗：每 size 個一批，結果合併。
//   const { data, error } = await inChunks(ids, (chunk) => supabase.from('t').select('a').in('id', chunk))
export async function inChunks(ids, run, size = 100) {
  const list = Array.from(ids || [])
  const rows = []
  for (let i = 0; i < list.length; i += size) {
    const { data, error } = await run(list.slice(i, i + size))
    if (error) return { data: null, error }
    rows.push(...(data || []))
  }
  return { data: rows, error: null }
}
