// 球員身分判斷（前後端共用）。
// player_list.identity 有資料庫約束，只能是 'local' 或 'foreigner'（小寫）。
// 以前各處自己寫 .toLowerCase() === 'foreigner'、=== 'Foreigner'、=== 'F'…，其中區分大小寫的那幾處永遠不會成立（#183）。
// 一律用這個函式：可以傳球員物件（讀它的 identity），也可以直接傳 identity 字串；不分大小寫、忽略前後空白。
export function isForeigner(playerOrIdentity) {
  const identity = playerOrIdentity && typeof playerOrIdentity === 'object' ? playerOrIdentity.identity : playerOrIdentity
  return String(identity ?? '').trim().toLowerCase() === 'foreigner'
}
