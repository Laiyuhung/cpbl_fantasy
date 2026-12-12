import 'server-only'

/**
 * 在同一個請求裡「直接呼叫」另一支 route 的處理函式，不再用 HTTP 打自己
 * （省掉一次網路往返；Cloudflare Workers 上自己 fetch 自己也容易失敗）。
 * 登入身分照常用 cookies() 取得，所以不需要另外轉送 cookie。
 * 回傳的是標準 Response，呼叫端照原本的 .ok／.status／.json() 使用即可。
 *   const res = await callRoute(GET, origin, `/api/trade/list?league_id=${id}`)
 *   const res = await callRoute(getLeague, origin, `/api/league/${id}`, { leagueId: id })   // 動態路徑要帶 params
 */
export function callRoute(handler, origin, path, params = {}) {
  return handler(new Request(origin + path), { params: Promise.resolve(params) })
}
