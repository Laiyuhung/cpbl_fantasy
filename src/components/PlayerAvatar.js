'use client'
// 球員頭像。照片是否顯示由後台「球員照片」設定決定（透過 /api/photo/resolve 判斷）：
// 不顯示照片（或找不到照片）時，改用「姓氏 + 球隊顏色」的圓形標籤。
import { useEffect, useState } from 'react'

const DEFAULT_PHOTO = '/photo/defaultPlayer.png'

// 球隊代表色（背景、文字）
const TEAM_BADGE = {
  '統一獅': 'bg-orange-500 text-white',
  '富邦悍將': 'bg-blue-600 text-white',
  '台鋼雄鷹': 'bg-emerald-600 text-white',
  '味全龍': 'bg-red-600 text-white',
  '樂天桃猿': 'bg-rose-700 text-white',
  '中信兄弟': 'bg-yellow-400 text-slate-900',
}

// ── 批次解析：同一時間要顯示很多球員時，合併成一次請求；結果在整個瀏覽階段內快取 ──
const resolved = new Map()
const waiting = new Map()
let queue = []
let timer = null

const keyOf = (player) => String(player.player_id ?? player.name)

function candidatesOf(player) {
  const list = []
  if (player.name) list.push(`/photo/${player.name}.png`)
  if (player.original_name) {
    String(player.original_name).split(',').forEach((alias) => {
      if (alias.trim()) list.push(`/photo/${alias.trim()}.png`)
    })
  }
  if (player.player_id) list.push(`/photo/${player.player_id}.png`)
  return list
}

async function flush() {
  timer = null
  const batch = queue
  queue = []
  if (batch.length === 0) return
  let results = {}
  try {
    const res = await fetch('/api/photo/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ players: batch.map((b) => ({ id: b.key, candidates: candidatesOf(b.player) })) }),
    })
    results = (await res.json())?.results || {}
  } catch {
    // 查不到就當作沒有照片
  }
  batch.forEach((b) => {
    const path = results[b.key] || DEFAULT_PHOTO
    resolved.set(b.key, path)
    waiting.delete(b.key)
    b.resolve(path)
  })
}

function resolvePhoto(player) {
  const key = keyOf(player)
  if (resolved.has(key)) return Promise.resolve(resolved.get(key))
  if (waiting.has(key)) return waiting.get(key)
  const promise = new Promise((resolve) => {
    queue.push({ key, player, resolve })
    if (!timer) timer = setTimeout(flush, 30)
  })
  waiting.set(key, promise)
  return promise
}

export default function PlayerAvatar({ player, size = 'h-10 w-10', textSize = 'text-sm', className = '' }) {
  const key = player ? keyOf(player) : ''
  const [src, setSrc] = useState(() => (key && resolved.get(key)) || null)
  const [broken, setBroken] = useState(false)

  useEffect(() => {
    if (!player) return
    let cancelled = false
    setBroken(false)
    resolvePhoto(player).then((path) => { if (!cancelled) setSrc(path) })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const showPhoto = src && !src.endsWith('defaultPlayer.png') && !broken
  if (showPhoto) {
    return (
      <div className={`${size} shrink-0 overflow-hidden rounded-full border border-white/10 bg-slate-900 ${className}`}>
        <img src={src} alt={player?.name || ''} className="h-full w-full object-cover" onError={() => setBroken(true)} />
      </div>
    )
  }

  const surname = String(player?.name || '?').trim().charAt(0)
  const tone = TEAM_BADGE[player?.team] || 'bg-slate-600 text-white'
  return (
    <div
      className={`${size} ${textSize} ${tone} ${className} flex shrink-0 select-none items-center justify-center rounded-full font-black shadow-inner`}
      title={player?.name || ''}
      aria-label={player?.name || ''}
    >
      {surname}
    </div>
  )
}
