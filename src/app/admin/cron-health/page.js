'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from '@/lib/client/navigation'
import AdminAccessDenied from '@/components/admin/AdminAccessDenied'
import CronRunLog from '@/components/admin/CronRunLog'
import PageLoader from '@/components/PageLoader'
import { apiFetch, ApiClientError } from '@/lib/client/apiFetch'
import { CRON_GROUPS, cronJobInfo } from '@/lib/shared/cronJobInfo'

const STATUS_STYLE = {
  failing: { label: '失敗中', badge: 'bg-red-100 text-red-800', bar: 'bg-red-500', dot: 'bg-red-500' },
  stale: { label: '沒有成功紀錄', badge: 'bg-amber-100 text-amber-800', bar: 'bg-amber-400', dot: 'bg-amber-400' },
  ok: { label: '正常', badge: 'bg-emerald-100 text-emerald-800', bar: 'bg-emerald-500', dot: 'bg-emerald-500' },
  disabled: { label: '已停用', badge: 'bg-gray-100 text-gray-600', bar: 'bg-gray-300', dot: 'bg-gray-300' },
}
const ORDER = { failing: 0, stale: 1, ok: 2, disabled: 3 }

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false }) : '—')

// 距今多久（「3 分鐘前」）；排程每分鐘跑時，比起完整日期更容易一眼看出有沒有卡住
function ago(iso, nowMs) {
  if (!iso) return '—'
  const sec = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 1000))
  if (sec < 60) return `${sec} 秒前`
  if (sec < 3600) return `${Math.floor(sec / 60)} 分鐘前`
  if (sec < 86400) return `${Math.floor(sec / 3600)} 小時前`
  return `${Math.floor(sec / 86400)} 天前`
}

function SummaryTile({ label, value, tone }) {
  const tones = {
    neutral: 'text-gray-900', red: 'text-red-700', amber: 'text-amber-700', green: 'text-emerald-700', gray: 'text-gray-500',
  }
  return (
    <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm">
      <div className="text-xs font-medium text-gray-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${tones[tone]}`}>{value}</div>
    </div>
  )
}

function JobCard({ job, nowMs, open, onToggle, refreshKey }) {
  const st = STATUS_STYLE[job.status] || STATUS_STYLE.ok
  const info = cronJobInfo(job.jobname)
  const panelId = `cron-job-${job.jobid}`
  return (
    <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex">
        <div className={`w-1.5 shrink-0 ${st.bar}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={open}
            aria-controls={panelId}
            className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 text-left hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-gray-900"
          >
            <span className="text-base font-bold text-gray-900">{info?.title || job.jobname}</span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${st.badge}`}>{st.label}</span>
            <span className="ml-auto flex items-center gap-1 text-xs text-gray-400">
              {open ? '收合' : '說明與執行紀錄'}
              <svg className={`h-4 w-4 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" /></svg>
            </span>
          </button>

          <div className="px-4 pb-3">
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-gray-500">
              <span className="font-mono text-gray-400">{job.jobname}</span>
              <span>{info?.when || job.schedule}</span>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-3">
              <div><dt className="text-gray-400">最後成功</dt><dd className="font-medium text-gray-700" title={fmt(job.last_success_at)}>{ago(job.last_success_at, nowMs)}</dd></div>
              <div><dt className="text-gray-400">最近一次執行</dt><dd className="font-medium text-gray-700" title={fmt(job.last_run_at)}>{ago(job.last_run_at, nowMs)}</dd></div>
              <div><dt className="text-gray-400">近 24 小時 失敗／執行</dt><dd className={`font-medium tabular-nums ${job.failed_24h > 0 ? 'text-red-700' : 'text-gray-700'}`}>{job.failed_24h} ／ {job.runs_24h}</dd></div>
            </dl>
            {job.last_status === 'failed' && job.last_message && <div className="mt-2 break-words rounded-md bg-red-50 px-2 py-1 text-xs text-red-800 [overflow-wrap:anywhere]">{job.last_message}</div>}
            {job.business_last_ok === false && job.business_last_error && <div className="mt-2 break-words rounded-md bg-red-50 px-2 py-1 text-xs text-red-800 [overflow-wrap:anywhere]">{job.business_last_error}</div>}
          </div>

          {open && (
            <div id={panelId} className="space-y-4 border-t border-gray-100 bg-gray-50/60 px-4 py-4">
              {info ? (
                <div className="space-y-2 text-sm text-gray-700">
                  <p><span className="mr-2 inline-block rounded bg-gray-900 px-1.5 py-0.5 text-[11px] font-semibold text-white">功能</span>{info.what}</p>
                  <p><span className="mr-2 inline-block rounded bg-amber-500 px-1.5 py-0.5 text-[11px] font-semibold text-white">失敗時</span>{info.ifFails}</p>
                  <p className="text-xs text-gray-400">資料庫排程設定：<span className="font-mono">{job.schedule}</span>（UTC）</p>
                </div>
              ) : (
                <p className="text-sm text-gray-500">這個排程尚未補說明（資料庫排程設定：<span className="font-mono">{job.schedule}</span>，UTC）。</p>
              )}
              <CronRunLog jobname={job.jobname} refreshKey={refreshKey} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function CronHealthPage() {
  const router = useRouter()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [denied, setDenied] = useState(false)
  const [loading, setLoading] = useState(true)
  const [openJob, setOpenJob] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0) // 每次載入成功就遞增，讓已展開的執行紀錄一起重抓

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setData(await apiFetch('/api/admin/cron-health', { fallbackError: '讀取排程狀態失敗' }))
      setRefreshKey((k) => k + 1)
    } catch (err) {
      if (err instanceof ApiClientError && (err.status === 401 || err.status === 403)) setDenied(true)
      else setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const jobs = useMemo(() => [...(data?.jobs || [])].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.jobname.localeCompare(b.jobname)), [data])
  // 分組：有說明的照 CRON_GROUPS 分類，沒登記的排程放「其他」；每組內壞的排前面
  const groups = useMemo(() => {
    const byKey = new Map(CRON_GROUPS.map((g) => [g.key, { ...g, jobs: [] }]))
    const other = { key: 'other', label: '其他', jobs: [] }
    for (const j of jobs) (byKey.get(cronJobInfo(j.jobname)?.group) || other).jobs.push(j)
    return [...byKey.values(), other].filter((g) => g.jobs.length > 0)
  }, [jobs])

  if (denied) return <AdminAccessDenied title="你沒有網站管理員權限" />
  if (loading && !data) return <PageLoader />

  const http = data?.http
  const nowMs = data?.now ? new Date(data.now).getTime() : Date.now()
  const count = (s) => jobs.filter((j) => j.status === s).length
  const failing = count('failing')

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
        <div className="mb-6 flex items-center gap-3">
          <button onClick={() => router.push('/admin')} className="rounded-lg border border-gray-200 bg-white p-2 hover:bg-gray-50" aria-label="回後台首頁">
            <svg className="h-5 w-5 text-gray-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="text-2xl font-bold text-gray-900 sm:text-3xl">排程健康</h1>
            <p className="text-sm text-gray-500">資料庫排程（pg_cron）的狀態。點開排程看功能說明與最近的執行紀錄（只保留 3 天）。</p>
          </div>
          <button onClick={load} disabled={loading} className="shrink-0 rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-50">{loading ? '更新中…' : '重新整理'}</button>
        </div>

        {error && <div className="mb-4 rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">{error}</div>}

        {data && (
          <>
            <div className={`mb-4 flex items-center gap-3 rounded-xl border p-4 ${failing ? 'border-red-300 bg-red-50 text-red-800' : 'border-emerald-300 bg-emerald-50 text-emerald-800'}`}>
              <span className={`h-3 w-3 shrink-0 rounded-full ${failing ? 'bg-red-500' : 'bg-emerald-500'}`} aria-hidden="true" />
              <div>
                <div className="font-bold">{failing ? `有 ${failing} 個排程最近一次執行失敗` : 'pg_cron 記錄的最近一次執行都成功'}</div>
                <div className="text-xs opacity-80">資料時間：{fmt(data.now)}（台灣時間）</div>
              </div>
            </div>

            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <SummaryTile label="正常" value={count('ok')} tone="green" />
              <SummaryTile label="失敗中" value={failing} tone={failing ? 'red' : 'neutral'} />
              <SummaryTile label="沒有成功紀錄" value={count('stale')} tone={count('stale') ? 'amber' : 'neutral'} />
              <SummaryTile label="已停用" value={count('disabled')} tone="gray" />
            </div>

            {http && (
              <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                <div className="mb-2 text-sm font-semibold text-gray-900">資料庫回打網站（pg_net）最近一小時</div>
                <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <div><div className="text-xs text-gray-400">回應次數</div><div className="text-lg font-bold tabular-nums text-gray-900">{http.responses_1h}</div></div>
                  <div><div className="text-xs text-gray-400">HTTP ≥ 400</div><div className={`text-lg font-bold tabular-nums ${http.http_errors_1h > 0 ? 'text-red-700' : 'text-gray-900'}`}>{http.http_errors_1h}</div></div>
                  <div><div className="text-xs text-gray-400">逾時</div><div className={`text-lg font-bold tabular-nums ${http.timeouts_1h > 0 ? 'text-red-700' : 'text-gray-900'}`}>{http.timeouts_1h}</div></div>
                  <div><div className="text-xs text-gray-400">最近一次錯誤</div><div className="text-sm font-medium text-gray-700">{http.last_error_at ? ago(http.last_error_at, nowMs) : '—'}</div></div>
                </div>
              </div>
            )}

            <div className="space-y-8">
              {groups.map((g) => (
                <section key={g.key} aria-label={g.label}>
                  <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-gray-700">
                    {g.label}
                    <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs font-semibold text-gray-600">{g.jobs.length}</span>
                    <span className="ml-1 flex items-center gap-1" aria-hidden="true">
                      {g.jobs.map((j) => <span key={j.jobid} className={`h-1.5 w-1.5 rounded-full ${(STATUS_STYLE[j.status] || STATUS_STYLE.ok).dot}`} />)}
                    </span>
                  </h2>
                  <div className="space-y-3">
                    {g.jobs.map((j) => (
                      <JobCard key={j.jobid} job={j} nowMs={nowMs} open={openJob === j.jobname} refreshKey={refreshKey} onToggle={() => setOpenJob(openJob === j.jobname ? null : j.jobname)} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
            <p className="mt-6 text-xs text-gray-500">「成功」是指 pg_cron 沒有收到例外。只有對戰換日排程會回報函式內部的錯誤；其他排程若把錯誤吞在函式裡（例如 waiver、交易、選秀、排名刷新），這裡仍可能顯示成功。HTTP 回打錯誤依 pg_net 保留的紀錄統計。</p>
          </>
        )}
      </div>
    </div>
  )
}
