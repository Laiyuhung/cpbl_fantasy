'use client'
// 交易提案視窗（只負責畫面；選取、驗證、送出都由呼叫端處理）。
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell'
import PlayerAvatar from '@/components/PlayerAvatar'
import TradeStatsCompare from '@/components/TradeStatsCompare'
import { useEffect, useState } from 'react'

function PlayerColumn({ title, nick, tone, players, selectedIds, onToggle }) {
  const accent = tone === 'mine'
    ? { chip: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300', on: 'border-cyan-500 bg-cyan-500/10', dot: 'bg-cyan-500 border-cyan-500' }
    : { chip: 'bg-sky-500/10 text-sky-700 dark:text-sky-300', on: 'border-sky-500 bg-sky-500/10', dot: 'bg-sky-500 border-sky-500' }
  return (
    <div className="flex min-h-0 flex-col">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-black text-slate-800 dark:text-slate-100">{title}</h3>
        <span className={`truncate rounded-full px-2.5 py-0.5 text-xs font-bold ${accent.chip}`}>{nick}</span>
      </div>
      <div className="max-h-[38vh] space-y-1.5 overflow-y-auto pr-1 sm:max-h-[44vh]">
        {players.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">沒有可交易的球員</div>
        )}
        {players.map((player) => {
          const selected = selectedIds.includes(player.player_id)
          return (
            <label
              key={player.player_id}
              className={`flex cursor-pointer items-center gap-3 rounded-xl border p-2 transition-colors ${selected ? accent.on : 'border-slate-200 bg-slate-50 hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10'}`}
            >
              <input type="checkbox" className="hidden" checked={selected} onChange={(e) => onToggle(player.player_id, e.target.checked)} />
              <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${selected ? accent.dot : 'border-slate-400 dark:border-slate-500'}`}>
                {selected && <svg className="h-3 w-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
              </span>
              <PlayerAvatar player={player} size="h-9 w-9" textSize="text-sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-slate-900 dark:text-white">{player.name || '未知球員'}</span>
                <span className="flex items-center gap-1.5 truncate text-xs text-slate-500 dark:text-slate-400">
                  <span className="font-bold">{player.team || '-'}</span>
                  <span>·</span>
                  <span>{player.position_list || player.position || '-'}</span>
                  <span className="font-bold text-amber-600 dark:text-amber-400">({player.position || '-'})</span>
                </span>
              </span>
            </label>
          )
        })}
      </div>
    </div>
  )
}

function Steps({ step }) {
  const item = (n, label) => (
    <span className={`flex items-center gap-1.5 text-xs font-bold ${step === n ? 'text-cyan-700 dark:text-cyan-300' : 'text-slate-400 dark:text-slate-500'}`}>
      <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${step === n ? 'bg-cyan-500 text-white' : 'bg-slate-200 dark:bg-white/10'}`}>{n}</span>{label}
    </span>
  )
  return <div className="flex items-center gap-3">{item(1, '選擇球員')}<span className="h-px w-6 bg-slate-300 dark:bg-white/20" />{item(2, '比較數據並送出')}</div>
}

export default function TradeProposalDialog({
  leagueId, isOpen, onClose, loadingRosters, myNick, theirNick, myPlayers, theirPlayers,
  selectedMyIds, selectedTheirIds, onToggleMy, onToggleTheir,
  myViolations = [], theirViolations = [], isValid, submitting, onSubmit,
}) {
  const hasViolations = myViolations.length > 0 || theirViolations.length > 0
  const [step, setStep] = useState(1)
  useEffect(() => { if (!isOpen) setStep(1) }, [isOpen])
  const pickedMy = myPlayers.filter((p) => selectedMyIds.includes(p.player_id))
  const pickedTheir = theirPlayers.filter((p) => selectedTheirIds.includes(p.player_id))
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      title="交易提案"
      subtitle={`${myNick} ⇌ ${theirNick}`}
      maxWidth={step === 2 ? 'max-w-5xl' : 'max-w-3xl'}
      zIndex="z-[1001]"
      footer={
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500 dark:text-slate-400">* 收到的球員會先放在 Active（BN）格。</p>
          <div className="flex justify-end gap-2">
            {step === 1 ? (
              <>
                <button type="button" className={MODAL_GHOST_BTN} onClick={onClose} disabled={submitting}>取消</button>
                <button type="button" data-testid="trade-next" className={MODAL_PRIMARY_BTN} onClick={() => setStep(2)} disabled={!isValid}>下一步：比較數據</button>
              </>
            ) : (
              <>
                <button type="button" className={MODAL_GHOST_BTN} onClick={() => setStep(1)} disabled={submitting}>上一步</button>
                <button type="button" className={MODAL_PRIMARY_BTN} onClick={onSubmit} disabled={submitting || !isValid}>
                  {submitting && <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent" />}
                  {submitting ? '送出中…' : '送出交易'}
                </button>
              </>
            )}
          </div>
        </div>
      }
    >
      {loadingRosters ? (
        <div className="flex min-h-[260px] flex-col items-center justify-center gap-3">
          <div className="h-10 w-10 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent" />
          <div className="text-sm font-semibold text-slate-500 dark:text-slate-400">載入雙方陣容中…</div>
        </div>
      ) : (
        <div className="space-y-4">
          <Steps step={step} />
          {step === 2 && (
            <TradeStatsCompare leagueId={leagueId} myNick={myNick} theirNick={theirNick} myPlayers={pickedMy} theirPlayers={pickedTheir} />
          )}
          <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 ${step === 2 ? 'hidden' : ''}`}>
            <PlayerColumn title="我方球員" nick={myNick} tone="mine" players={myPlayers} selectedIds={selectedMyIds} onToggle={onToggleMy} />
            <PlayerColumn title="對方球員" nick={theirNick} tone="theirs" players={theirPlayers} selectedIds={selectedTheirIds} onToggle={onToggleTheir} />
          </div>
          {step === 1 && hasViolations && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 dark:border-red-500/30 dark:bg-red-500/10">
              <h4 className="mb-1 text-sm font-bold text-red-700 dark:text-red-300">⚠ 陣容不符合規則</h4>
              <ul className="list-inside list-disc space-y-0.5 text-xs text-red-700 dark:text-red-200">
                {myViolations.map((v, i) => <li key={`my-${i}`}>{myNick}：{v}</li>)}
                {theirViolations.map((v, i) => <li key={`their-${i}`}>{theirNick}：{v}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}
    </ModalShell>
  )
}
