'use client'
// 球員英文姓對照（player_id → 英文姓）的前端快取：整個網頁只抓一次，所有頭像共用；抓不到（沒登入、還沒建欄位、斷線）就當作沒有，頭像改顯示中文姓名。
import { useEffect, useState } from 'react'

const TTL_MS = 5 * 60 * 1000
let cache = null // { names, at }
let inflight = null
const listeners = new Set()

function load() {
  if (cache && Date.now() - cache.at < TTL_MS) return Promise.resolve(cache.names)
  if (inflight) return inflight
  inflight = fetch('/api/player-names', { credentials: 'same-origin' })
    .then((res) => (res.ok ? res.json() : null))
    .then((json) => {
      cache = { names: json?.success ? json.names || {} : {}, at: json?.success ? Date.now() : Date.now() - TTL_MS + 15000 } // 失敗時 15 秒後才再試
      listeners.forEach((fn) => fn(cache.names))
      return cache.names
    })
    .catch(() => {
      cache = { names: {}, at: Date.now() - TTL_MS + 15000 }
      return cache.names
    })
    .finally(() => { inflight = null })
  return inflight
}

/** 後台改了英文姓之後呼叫，下一次顯示頭像就會重新抓。 */
export function invalidatePlayerEnglishNames() {
  cache = null
  load()
}

/** 取得某位球員的英文姓（沒有就回 null）。傳進來的 player 物件本身帶了 english_last_name 就直接用。 */
export function usePlayerEnglishName(player) {
  const direct = player?.english_last_name || null
  const [names, setNames] = useState(() => (cache && Date.now() - cache.at < TTL_MS ? cache.names : null))
  useEffect(() => {
    if (direct) return undefined
    let alive = true
    const onUpdate = (n) => { if (alive) setNames(n) }
    listeners.add(onUpdate)
    load().then((n) => { if (alive) setNames(n) })
    return () => { alive = false; listeners.delete(onUpdate) }
  }, [direct])
  if (direct) return direct
  return (player?.player_id && names?.[player.player_id]) || null
}
