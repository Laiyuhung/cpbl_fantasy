import { requireCronSecret } from '@/lib/server/cronAuth'
import { NextResponse } from 'next/server'
import { probeCpbl } from '@/lib/server/cpblProbe'

// 診斷：讓「這個網址所在的 Vercel 機房」去打中職官網，逐步回報看到什麼（狀態碼、轉址、標頭、出口 IP…），
// 用來確認官網是不是擋了 Vercel 的來源。不會回傳比賽數據、不會寫資料庫。
//   GET /api/cron/cpbl-probe?game=G-1        Header：Authorization: Bearer <CPBL_INGEST_SECRET>
//   機房：/cpbl-probe（Vercel 預設，通常是美國 iad1）、/cpbl-probe-hkg（香港）、/cpbl-probe-hnd（東京）、/cpbl-probe-sin（新加坡）
//   每次約 6～8 個請求，不要連續狂按。
export async function probeHandler(request) {
  const denied = requireCronSecret(request)
  if (denied) return denied
  const m = /^([A-Z])-(\d{1,4})$/i.exec(new URL(request.url).searchParams.get('game') || 'G-1')
  const out = await probeCpbl({ kindCode: (m?.[1] || 'G').toUpperCase(), gameNo: Number(m?.[2] || 1) })
  return NextResponse.json(out, { headers: { 'Cache-Control': 'no-store' } })
}
