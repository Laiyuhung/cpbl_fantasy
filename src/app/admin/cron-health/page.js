'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from '@/lib/client/navigation'
import AdminAccessDenied from '@/components/admin/AdminAccessDenied'
import PageLoader from '@/components/PageLoader'
import { apiFetch, ApiClientError } from '@/lib/client/apiFetch'

const STATUS_STYLE = {
  failing: ['失敗中', 'bg-red-100 text-red-800'],
  stale: ['沒有成功紀錄', 'bg-amber-100 text-amber-800'],
  ok: ['正常', 'bg-emerald-100 text-emerald-800'],
  disabled: ['已停用', 'bg-gray-100 text-gray-600'],
}
const ORDER = { failing: 0, stale: 1, ok: 2, disabled: 3 }

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '—')

export default function CronHealthPage() {
  const router = useRouter()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await apiFetch('/api/admin/cron-health', { fallbackError: '讀取排程狀態失敗' }))
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) setDenied(true)
      else setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  if (denied) return <AdminAccessDenied title="你沒有網站管理員權限" />
  if (loading && !data) return <PageLoader />

  const jobs = [...(data?.jobs || [])].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.jobname.localeCompare(b.jobname))
  const http = data?.http
  const failing = jobs.filter((j) => j.status === 'failing').length

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-center gap-3">
          <button onClick={() => router.push('/admin')} className="rounded-lg border border-gray-200 bg-white p-2 hover:bg-gray-50" aria-label="回後台首頁">
            <svg className="h-5 w-5 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          </button>
          <div className="flex-1">
            <h1 className="text-3xl font-bold text-gray-900">排程健康</h1>
            <p className="text-sm text-gray-500">資料庫排程（pg_cron）的最後成功／失敗時間。執行紀錄只保留 3 天。</p>
          </div>
          <button onClick={load} disabled={loading} className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">重新整理</button>
        </div>

        {error && <div className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">{error}</div>}

        {data && (
          <>
            <div className={`mb-4 rounded-xl border p-4 text-sm ${failing ? 'border-red-300 bg-red-50 text-red-800' : 'border-emerald-300 bg-emerald-50 text-emerald-800'}`}>
              {failing ? `有 ${failing} 個排程最近一次執行失敗` : '所有排程最近一次執行都成功'}
            </div>

            {http && (
              <div className="mb-4 rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-700">
                <div className="mb-1 font-semibold text-gray-900">資料庫回打網站（pg_net）最近一小時</div>
                共 {http.responses_1h} 次回應，
                <span className={http.http_errors_1h > 0 ? 'font-bold text-red-700' : ''}>HTTP ≥ 400：{http.http_errors_1h} 次</span>，
                <span className={http.timeouts_1h > 0 ? 'font-bold text-red-700' : ''}>逾時：{http.timeouts_1h} 次</span>；
                最近一次錯誤：{fmt(http.last_error_at)}
              </div>
            )}

            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
              <table className="min-w-full text-sm">
                <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                  <tr>
                    <th className="px-3 py-2">排程</th>
                    <th className="px-3 py-2">狀態</th>
                    <th className="px-3 py-2">頻率</th>
                    <th className="px-3 py-2">最後成功（台灣時間）</th>
                    <th className="px-3 py-2">最近一次執行</th>
                    <th className="px-3 py-2">近 24 小時 失敗／執行</th>
                  </tr>
                </thead>
                <tbody>
                  {jobs.map((j) => {
                    const [label, cls] = STATUS_STYLE[j.status] || STATUS_STYLE.ok
                    return (
                      <tr key={j.jobid} className="border-t border-gray-100 align-top">
                        <td className="px-3 py-2 font-mono text-xs text-gray-900">{j.jobname}</td>
                        <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${cls}`}>{label}</span></td>
                        <td className="px-3 py-2 font-mono text-xs text-gray-600">{j.schedule}</td>
                        <td className="px-3 py-2 text-gray-700">{fmt(j.last_success_at)}</td>
                        <td className="px-3 py-2 text-gray-700">
                          {fmt(j.last_run_at)}
                          {j.last_status === 'failed' && j.last_message && <div className="mt-0.5 max-w-xs break-words text-xs text-red-700">{j.last_message}</div>}
                          {j.business_last_ok === false && j.business_last_error && <div className="mt-0.5 max-w-xs break-words text-xs text-red-700">{j.business_last_error}</div>}
                        </td>
                        <td className="px-3 py-2 text-gray-700">{j.failed_24h} ／ {j.runs_24h}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-gray-500">對戰換日排程的內部錯誤也會記錄並顯示；HTTP 回打錯誤依 pg_net 保留的紀錄統計。</p>
          </>
        )}
      </div>
    </div>
  )
}
