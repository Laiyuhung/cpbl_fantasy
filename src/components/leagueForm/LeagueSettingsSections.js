'use client'
// 建立／編輯聯盟共用：把 settings 物件畫成一個個設定區塊。
// 這裡只負責「畫出來」，資料怎麼存、怎麼驗證都由頁面決定（透過 props 傳入）。
import Dropdown from '@/components/Dropdown'
import { useState } from 'react'
import AmericanDatePicker from '@/components/AmericanDatePicker'
import DraftTimelineInline from '@/components/DraftTimelineInline'
import { NA_SLOT_DESCRIPTION, ACTIVE_ROSTER_MAX, NA_SLOT_MAX } from '@/lib/shared/rosterSlots'
import ScoringTypeInfo from '@/components/ScoringTypeInfo'
import StatName from '@/components/StatName'
import { statZhLabel } from '@/lib/shared/statNames'
import { SECTION_META, fieldLabel, fieldHint, optionLabel, translateError } from './labels'
import { FormSection, FieldRow, INPUT, INPUT_INVALID, Notice } from './ui'
import { manualDeadlineError, latestManualDeadlineDate } from '@/lib/shared/manualDraftDeadline'

const NA_ALLOW_KEY = 'Allow non-major players from waivers or free agents to be added directly to the NA slot'

// 選項少又短的欄位用按鈕組，其餘用下拉選單
const SEGMENT_KEYS = new Set([
  'Draft Type', 'Draft Order Type', 'Trade Review', 'Playoff/ranking Tie-Breaker', 'Playoff Reseeding', 'Lock Eliminated Teams',
  'Make League Publicly Viewable', 'Public Join Approval', 'Invite Permissions', NA_ALLOW_KEY,
])

const POSITION_GROUPS = [
  { title: '打者', positions: ['C', '1B', '2B', '3B', 'SS', 'CI', 'MI', 'LF', 'CF', 'RF', 'OF', 'Util'] },
  { title: '投手', positions: ['SP', 'RP', 'P'] },
  { title: '替補', positions: ['BN', 'NA'] },
]

function Segmented({ value, options, onChange, disabled, fieldKey, invalid }) {
  return (
    <div className={`inline-flex flex-wrap gap-1 rounded-xl border p-1 ${invalid ? 'border-red-400' : 'border-slate-300 dark:border-white/10'} bg-slate-100 dark:bg-slate-800/60`}>
      {options.map((option) => {
        const active = value === option
        return (
          <button
            key={option}
            type="button"
            disabled={disabled}
            onClick={() => onChange(option)}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${
              active
                ? 'bg-cyan-500 text-slate-950 shadow'
                : 'text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10 disabled:hover:bg-transparent'
            } ${disabled ? 'opacity-60' : ''}`}
          >
            {optionLabel(fieldKey, option)}
          </button>
        )
      })}
    </div>
  )
}

function RosterPositionsField({ value, onChange, disabled }) {
  const known = new Set(POSITION_GROUPS.flatMap((g) => g.positions))
  const others = Object.keys(value).filter((p) => !known.has(p))
  const groups = others.length ? [...POSITION_GROUPS, { title: '其他', positions: others }] : POSITION_GROUPS
  const activeTotal = Object.entries(value).filter(([p]) => p !== 'NA').reduce((sum, [, c]) => sum + (Number(c) || 0), 0)
  const naCount = Number(value['NA']) || 0
  const activeOver = activeTotal > ACTIVE_ROSTER_MAX
  const naOver = naCount > NA_SLOT_MAX

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-xs font-bold">
        <span className={`rounded-full px-3 py-1 ${activeOver ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300' : 'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300'}`}>
          Active 格合計 {activeTotal} / {ACTIVE_ROSTER_MAX}
        </span>
        <span className={`rounded-full px-3 py-1 ${naOver ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'}`}>
          NA {naCount} / {NA_SLOT_MAX}
        </span>
      </div>
      {groups.map((group) => (
        <div key={group.title}>
          <div className="mb-2 text-[11px] font-bold tracking-[0.15em] text-slate-500 dark:text-slate-400">{group.title}</div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {group.positions.filter((p) => p in value).map((position) => {
              const count = Number(value[position]) || 0
              const max = position === 'NA' ? NA_SLOT_MAX : 10
              return (
                <div key={position} className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-800/50 p-2">
                  <div className="mb-1 text-center text-xs font-black text-slate-700 dark:text-slate-200">{position}</div>
                  <div className="flex items-center justify-between gap-1">
                    <button type="button" disabled={disabled || count <= 0} onClick={() => onChange(position, count - 1)} className="h-7 w-7 rounded-lg bg-white dark:bg-white/10 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-200 dark:hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed" aria-label={`${position} 減一`}>−</button>
                    <input
                      type="number" min="0" max={max} value={value[position]} disabled={disabled}
                      onChange={(e) => onChange(position, e.target.value)}
                      className="w-9 bg-transparent text-center text-sm font-bold text-slate-900 dark:text-white focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    />
                    <button type="button" disabled={disabled || count >= max} onClick={() => onChange(position, count + 1)} className="h-7 w-7 rounded-lg bg-white dark:bg-white/10 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-200 dark:hover:bg-white/20 disabled:opacity-40 disabled:cursor-not-allowed" aria-label={`${position} 加一`}>＋</button>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
      <Notice tone="warn" className="text-xs">{NA_SLOT_DESCRIPTION}</Notice>
    </div>
  )
}

function StatCategoriesField({
  fieldKey, value, options, disabled, isFantasyPoints, isAverageBased, categoryWeights, validateWeight,
  onToggle, onWeightChange, totalSelected, maxCategories,
}) {
  const [query, setQuery] = useState('')
  const selected = Array.isArray(value) ? value : []
  const categoryType = fieldKey === 'Batter Stat Categories' ? 'batter' : 'pitcher'
  // 搜尋同時比對英文全名與中文名稱（例如搜「打席」或「plate」都找得到）
  const shown = options.filter((o) => `${o} ${statZhLabel(o, categoryType === 'pitcher') || ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  const empty = !disabled && selected.length === 0

  return (
    <div className="space-y-3">
      {isFantasyPoints && (
        <Notice tone="info" className="text-xs">積分制：為每個項目設定權重（範圍 -10 到 10，最多小數一位，預設 1.0）。比率類項目（AVG、ERA 等）無法使用。</Notice>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜尋項目…"
          className={`${INPUT} !w-full sm:!w-56 !py-1.5`}
        />
        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
          已選 {selected.length} 項{maxCategories ? `（打者＋投手共 ${totalSelected} / ${maxCategories}）` : ''}
        </span>
      </div>
      <div className={`grid grid-cols-1 gap-1.5 rounded-xl border p-2 sm:grid-cols-2 max-h-96 overflow-y-auto ${empty ? 'border-red-400 bg-red-50 dark:bg-red-500/10' : 'border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-800/30'}`}>
        {shown.map((option) => {
          const isChecked = selected.includes(option)
          const averageBlocked = isFantasyPoints && isAverageBased(option)
          const limitBlocked = !isChecked && maxCategories && totalSelected >= maxCategories
          const blocked = disabled || averageBlocked || limitBlocked
          const weight = categoryWeights[categoryType]?.[option] !== undefined ? categoryWeights[categoryType][option] : 1.0
          const showWeight = isFantasyPoints && isChecked
          const weightError = showWeight ? translateError(validateWeight(weight)) : null
          return (
            <div key={option} className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 transition-colors ${isChecked ? 'bg-cyan-500/10' : 'hover:bg-white dark:hover:bg-white/5'}`}>
              <label className={`flex min-w-0 flex-1 items-start gap-2 text-sm ${blocked ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
                <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-500" checked={isChecked} disabled={blocked} onChange={(e) => onToggle(option, e.target.checked)} />
                {/* 中文在上、英文在下，兩行後面都接縮寫；長名稱（例如 On-base + Slugging Percentage (OPS)）要換行，不能被截成「…」 */}
                <span data-testid="stat-category-name" className="min-w-0 text-slate-800 dark:text-slate-200"><StatName option={option} pitcher={categoryType === 'pitcher'} /></span>
              </label>
              {showWeight && (
                <div className="flex shrink-0 flex-col items-end">
                  <input
                    type="number" min="-10" max="10" step="0.1" value={weight} disabled={disabled}
                    onChange={(e) => onWeightChange(categoryType, option, e.target.value)}
                    className={`${INPUT} !w-20 !py-1 text-center ${weightError ? INPUT_INVALID : ''}`}
                    aria-label={`${option} 權重`}
                  />
                  {weightError && <span className="mt-0.5 text-[11px] text-red-600 dark:text-red-400">{weightError}</span>}
                </div>
              )}
            </div>
          )
        })}
        {shown.length === 0 && <p className="col-span-full px-2 py-4 text-center text-sm text-slate-500">找不到符合的項目</p>}
      </div>
    </div>
  )
}

export default function LeagueSettingsSections({
  settings, sectionKeys, settingOptions, categoryWeights,
  onChange, onToggleCategory, onWeightChange, onRosterChange,
  isFieldDisabled = () => false, isHidden = () => false,
  dateErrors, minDraftDateTime, draftTimeConflicts, onConflicts, excludeLeagueId = null,
  maxCategories = null, validateWeight, isAverageBased,
}) {
  const isFantasyPoints = settings.general['Scoring Type'] === 'Head-to-Head Fantasy Points'
  const totalSelected =
    (Array.isArray(settings.scoring['Batter Stat Categories']) ? settings.scoring['Batter Stat Categories'].length : 0) +
    (Array.isArray(settings.scoring['Pitcher Stat Categories']) ? settings.scoring['Pitcher Stat Categories'].length : 0)

  const renderControl = (section, key, value) => {
    const disabled = isFieldDisabled(section, key)
    const blank = typeof value === 'string' && value.trim() === ''
    const invalid = !disabled && blank
    const set = (v) => onChange(section, key, v)

    if (key === 'League Name') {
      return <input type="text" value={value} disabled={disabled} onChange={(e) => set(e.target.value)} placeholder="例如：週末好友聯盟" className={`${INPUT} ${invalid ? INPUT_INVALID : ''}`} />
    }
    if (key === 'Live Draft Time') {
      const live = settings.general['Draft Type'] === 'Live Draft'
      return (
        <div className="space-y-3">
          <AmericanDatePicker value={value} onChange={set} minDate={minDraftDateTime()} minuteOptions={[0, 30]} minLabel="距離現在至少 48 小時" disabled={!live || disabled} className="w-full" />
          {live && value && dateErrors.draftTimeError && <p className="text-xs font-medium text-red-600 dark:text-red-400">{translateError(dateErrors.draftTimeError)}</p>}
          {live && !value && <p className="text-xs font-medium text-red-600 dark:text-red-400">請選擇選秀時間</p>}
          {live && value && !dateErrors.draftTimeError && draftTimeConflicts.length === 0 && <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">✓ 這個時間可以安排</p>}
          {live && <DraftTimelineInline proposedTime={value || null} excludeLeagueId={excludeLeagueId} onConflictDetected={(conflicts) => onConflicts(conflicts || [])} />}
        </div>
      )
    }
    if (key === 'Manual Draft Deadline') {
      // 手動登錄的登錄期限（#503／#511）：只選日期，當天 23:59 截止；上限依開始計分日與選秀後 Waiver 期間（決定 5.9）
      const manual = settings.general['Draft Type'] === 'Manual Entry'
      const basis = { startScoringOn: settings.scoring['Start Scoring On'], postDraftWaiverTime: settings.waivers['Post Draft Waiver Time'] }
      const err = manual ? manualDeadlineError({ date: value, ...basis }) : null
      const latest = latestManualDeadlineDate(basis)
      return (
        <div className="space-y-2">
          <input type="date" value={value || ''} max={latest || undefined} disabled={!manual || disabled} onChange={(e) => set(e.target.value)} aria-label="登錄期限" className={`${INPUT} ${err && !disabled ? INPUT_INVALID : ''}`} />
          {manual && err && !disabled && <p className="text-xs font-medium text-red-600 dark:text-red-400">{err.message}</p>}
          {manual && !err && value && <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">✓ {value} 23:59 截止{latest ? `（最晚可選 ${latest}）` : ''}</p>}
        </div>
      )
    }
    if (key === 'Roster Positions') {
      return <RosterPositionsField value={value} disabled={disabled} onChange={onRosterChange} />
    }
    if (key === 'Batter Stat Categories' || key === 'Pitcher Stat Categories') {
      return (
        <StatCategoriesField
          fieldKey={key} value={value} options={settingOptions[key] || []} disabled={disabled}
          isFantasyPoints={isFantasyPoints} isAverageBased={isAverageBased} categoryWeights={categoryWeights}
          validateWeight={validateWeight} totalSelected={totalSelected} maxCategories={maxCategories}
          onToggle={(option, checked) => onToggleCategory(section, key, option, checked)} onWeightChange={onWeightChange}
        />
      )
    }
    const options = settingOptions[key] || []
    if (SEGMENT_KEYS.has(key) && options.length <= 3) {
      return <Segmented fieldKey={key} value={value} options={options} onChange={set} disabled={disabled} invalid={invalid} />
    }
    const scoringBad = key === 'Start Scoring On' && value && dateErrors.scoringDateError
    return (
      <>
        <Dropdown value={value} disabled={disabled} onChange={(e) => set(e.target.value)} className={`${INPUT} ${invalid || scoringBad ? INPUT_INVALID : ''}`}>
          {options.map((option) => <option key={option} value={option}>{optionLabel(key, option)}</option>)}
        </Dropdown>
        {scoringBad && <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">{translateError(dateErrors.scoringDateError)}</p>}
      </>
    )
  }

  return (
    <>
      {sectionKeys.map((sectionKey, i) => {
        const meta = SECTION_META[sectionKey] || { title: sectionKey }
        const rows = Object.entries(settings[sectionKey]).filter(([key]) => !isHidden(sectionKey, key))
        return (
          <FormSection key={sectionKey} id={sectionKey} index={i + 1} title={meta.title} desc={meta.desc}>
            {rows.map(([key, value]) => (
              <FieldRow
                key={key}
                label={key === 'Scoring Type' ? <span className="inline-flex items-center gap-1.5">{fieldLabel(key)}<ScoringTypeInfo type={value} /></span> : fieldLabel(key)}
                hint={fieldHint(key)}
                locked={isFieldDisabled(sectionKey, key)}
              >
                {renderControl(sectionKey, key, value)}
              </FieldRow>
            ))}
          </FormSection>
        )
      })}
    </>
  )
}
