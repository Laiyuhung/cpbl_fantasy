'use client'

import AmericanDatePicker from '@/components/AmericanDatePicker'
import DraftTimeline from '@/components/DraftTimeline'
import { minDraftTimeLocal } from '@/lib/shared/draftSlots'

// 選秀重排面板（僅管理員／共同管理員看得到）。
// 日期選擇器與時間軸元件本身是深色設計，所以整個面板用深色。
export default function DraftResetPanel({
  leagueId, reason, startScoringOn,
  newDraftTime, onChangeTime,
  error, onErrorChange,
  conflicts, onConflictsChange,
  saving, success, onSubmit,
}) {
  // 最早可選：現在起 48 小時後的整點／半點（台灣時間）。選擇器用的是同一個「表單字串」座標，所以直接傳字串。
  const minDate = minDraftTimeLocal()

  const maxDate = (() => {
    if (!startScoringOn) return undefined
    const parts = startScoringOn.split('.')
    if (parts.length !== 3) return undefined
    const scoringDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]))
    scoringDate.setDate(scoringDate.getDate() - 2)
    scoringDate.setHours(23, 59, 59, 999)
    return scoringDate
  })()

  return (
    <section className="rounded-3xl border border-red-500/30 bg-gradient-to-br from-white to-red-50 dark:from-slate-900 dark:to-red-950/60 p-6 sm:p-8 shadow-xl shadow-slate-900/20">
      <div className="text-center">
        <div className="flex items-center justify-center gap-2.5">
          <svg className="w-7 h-7 text-red-400" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
          <h2 className="text-2xl font-black text-slate-900 dark:text-white">需要重新安排選秀時間</h2>
        </div>
        {reason && (
          <p className="mt-3 inline-block px-4 py-2 rounded-xl border border-red-500/30 bg-red-500/10 text-sm font-medium text-red-700 dark:text-red-300">原因：{reason}</p>
        )}
        <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">請選擇新的選秀日期與時間。</p>
      </div>

      {success ? (
        <div className="mt-6 flex justify-center">
          <span className="inline-flex items-center gap-2.5 px-7 py-3 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 font-black">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
            選秀時間已更新
          </span>
        </div>
      ) : (
        <div className="mt-6 max-w-md mx-auto space-y-4">
          <div>
            <label className="block text-xs font-bold tracking-wider text-slate-400 mb-2">新的選秀日期與時間</label>
            <AmericanDatePicker
              value={newDraftTime}
              onChange={(val) => { onChangeTime(val); onErrorChange(''); onConflictsChange([]) }}
              minDate={minDate}
              maxDate={maxDate}
              minuteOptions={[0, 30]}
              minLabel="距離現在至少 48 小時"
            />
          </div>

          {startScoringOn && (
            <p className="text-xs text-slate-400">必須距離現在至少 48 小時，且須在開季日（{startScoringOn}）的 2 天前。</p>
          )}

          {error && (
            <div className="px-4 py-2 rounded-xl border border-red-500/30 bg-red-500/15 text-sm font-bold text-red-300">{error}</div>
          )}

          <DraftTimeline
            proposedTime={newDraftTime || null}
            excludeLeagueId={leagueId}
            showAvailableSlots={true}
            onConflictDetected={(found) => {
              onConflictsChange(found || [])
              if (found && found.length > 0) {
                onErrorChange(`時間衝突：${found.map((c) => c.league_name).join('、')} 也排在這個時段。同一時段最多 2 個聯盟選秀。`)
              } else {
                onErrorChange('')
              }
            }}
          />

          {newDraftTime && (
            <div className={`px-4 py-2 rounded-xl border text-sm font-bold ${conflicts.length > 0
              ? 'border-red-500/30 bg-red-500/15 text-red-200'
              : 'border-emerald-500/30 bg-emerald-500/15 text-emerald-200'}`}>
              {conflicts.length > 0
                ? '這個時段已經有 2 個聯盟選秀，無法重排（同一時段最多 2 個聯盟）'
                : '這個時段可以重排（同一時段最多 2 個聯盟）'}
            </div>
          )}

          <button
            onClick={onSubmit}
            disabled={saving || !newDraftTime || conflicts.length > 0}
            className="w-full py-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-black shadow-lg shadow-cyan-500/25 transition-all"
          >
            {saving ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-5 h-5 border-2 border-slate-950 border-t-transparent rounded-full animate-spin"></span>
                儲存中…
              </span>
            ) : '確認新的選秀時間'}
          </button>
        </div>
      )}
    </section>
  )
}
