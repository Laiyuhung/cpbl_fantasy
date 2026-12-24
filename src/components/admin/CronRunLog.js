'use client'

import { useEffect, useState } from 'react'
import { apiFetch } from '@/lib/client/apiFetch'
import { Spinner } from '@/components/ui/Spinner'

// 單一排程最近幾次的執行紀錄（點開排程卡片才載入）。pg_cron 只保留 3 天。
const RUN_STYLE = {
  succeeded: ['成功', 'bg-emerald-100 text-emerald-800'],
  failed: ['失敗', 'bg-red-100 text-red-800'],
  running: ['執行中', 'bg-sky-100 text-sky-800'],
  starting: ['啟動中', 'bg-sky-100 text-sky-800'],
  sending: ['送出中', 'bg-sky-100 text-sky-800'],
  connecting: ['連線中', 'bg-sky-100 text-sky-800'],
}

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '—')
const fmtDuration = (ms) => (ms == null ? '—' : ms < 1000 ? `${ms} 毫秒` : `${(ms / 1000).toFixed(1)} 秒`)

// refreshKey：父層按「重新整理」時遞增，已展開的紀錄跟著重抓（重抓時先留著舊資料，不閃回載入畫面）
export default function CronRunLog({ jobname, limit = 20, refreshKey = 0 }) {
  const [state, setState] = useState({ jobname, loading: true, error: '', runs: [], business: [] })

  useEffect(() => {
    let cancelled = false
    // 換了排程才清空；同一個排程重抓時保留舊資料
    setState((s) => (s.jobname === jobname ? { ...s, loading: true, error: '' } : { jobname, loading: true, error: '', runs: [], business: [] }))
    apiFetch(`/api/admin/cron-health/runs?job=${encodeURIComponent(jobname)}&limit=${limit}`, { fallbackError: '讀取執行紀錄失敗' })
      .then((data) => { if (!cancelled) setState({ jobname, loading: false, error: '', runs: data.runs || [], business: data.business || [] }) })
      .catch((err) => { if (!cancelled) setState({ jobname, loading: false, error: err.message, runs: [], business: [] }) })
    return () => { cancelled = true }
  }, [jobname, limit, refreshKey])

  if (state.loading && state.runs.length === 0 && !state.error) {
    return <div role="status" className="flex items-center gap-2 py-4 text-sm text-gray-500"><Spinner size="sm" />載入最近執行紀錄…</div>
  }
  if (state.error) return <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800 [overflow-wrap:anywhere]">{state.error}</div>
  if (state.runs.length === 0) return <p className="py-3 text-sm text-gray-500">最近 3 天沒有執行紀錄。</p>

  const failed = state.runs.filter((r) => r.status === 'failed').length
  return (
    <div>
      <p className="mb-2 text-xs text-gray-500">最近 {state.runs.length} 次執行（新到舊）{failed > 0 && <span className="font-semibold text-red-700">，其中 {failed} 次失敗</span>}</p>
      <div className="max-h-80 overflow-auto rounded-lg border border-gray-200">
        <table className="min-w-full text-xs">
          <thead className="sticky top-0 bg-gray-50 text-left text-gray-500">
            <tr>
              <th className="px-3 py-1.5 font-medium">開始時間（台灣）</th>
              <th className="px-3 py-1.5 font-medium">結果</th>
              <th className="px-3 py-1.5 font-medium">耗時</th>
              <th className="px-3 py-1.5 font-medium">回傳訊息</th>
            </tr>
          </thead>
          <tbody>
            {state.runs.map((r) => {
              const [label, cls] = RUN_STYLE[r.status] || [r.status, 'bg-gray-100 text-gray-700']
              return (
                <tr key={r.run_id} className="border-t border-gray-100 align-top">
                  <td className="whitespace-nowrap px-3 py-1.5 text-gray-700">{fmt(r.start_time)}</td>
                  <td className="px-3 py-1.5"><span className={`rounded-full px-2 py-0.5 font-semibold ${cls}`}>{label}</span></td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-gray-600">{fmtDuration(r.duration_ms)}</td>
                  <td className={`max-w-md break-words px-3 py-1.5 ${r.status === 'failed' ? 'text-red-700' : 'text-gray-500'}`}>{r.return_message || '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {state.business.length > 0 && (
        <div className="mt-3">
          <p className="mb-1 text-xs text-gray-500">函式自己回報的結果（pg_cron 看不到的 ok:false 會記在這裡）</p>
          <ul className="space-y-1 text-xs">
            {state.business.map((b) => (
              <li key={b.id} className="flex flex-wrap items-baseline gap-2">
                <span className="text-gray-700">{fmt(b.ran_at)}</span>
                {b.ok === true && <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-800">成功</span>}
                {b.ok === false && <span className="rounded-full bg-red-100 px-2 py-0.5 font-semibold text-red-800">失敗</span>}
                {b.ok == null && <span className="rounded-full bg-gray-100 px-2 py-0.5 font-semibold text-gray-600">舊紀錄</span>}
                {b.error && <span className="break-words text-red-700">{b.error}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
