'use client'

import { useState } from 'react'
import { waiverStatusText } from '@/lib/waiverStatus'
import { SURFACE, SectionHeading, LoadingBlock, formatDateTime, formatMonthDay } from './shared'

const COLLAPSED_COUNT = 5

// 異動類型 → 圖示與說明
function typeMeta(type) {
  switch (type) {
    case 'ADD': return { sign: '+', tone: 'text-emerald-500', note: '來自 FA' }
    case 'WAIVER ADD': return { sign: '+', tone: 'text-amber-500', note: '來自 Waiver' }
    case 'DROP':
    case 'WAIVER DROP': return { sign: '−', tone: 'text-red-500', note: '釋出至 Waiver' }
    case 'TRADE': return { sign: '⇌', tone: 'text-sky-500', note: '' }
    default: return { sign: '•', tone: 'text-slate-400', note: '' }
  }
}

function waiverStatusMeta(status) {
  const ok = String(status || '').toLowerCase().includes('success')
  return {
    label: waiverStatusText(status),
    cls: ok
      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
      : 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  }
}

function PlayerName({ player, onClick }) {
  return (
    <button
      type="button"
      onClick={() => player && onClick(player)}
      className="text-left font-bold text-slate-900 hover:text-cyan-600 dark:text-white dark:hover:text-cyan-300 transition-colors"
    >
      {player?.name || '—'}
    </button>
  )
}

export default function ActivityFeed({ groupedTransactions, waiverResults, loading, onPlayerClick }) {
  const [tab, setTab] = useState('transactions')
  const [viewAll, setViewAll] = useState(false)

  const tabs = [
    { key: 'transactions', label: '異動紀錄', count: groupedTransactions.length },
    { key: 'waivers', label: 'Waiver 結果', count: waiverResults.length },
  ]
  const list = tab === 'transactions' ? groupedTransactions : waiverResults
  const visible = viewAll ? list : list.slice(0, COLLAPSED_COUNT)

  return (
    <section>
      <SectionHeading accent="bg-amber-500">聯盟動態</SectionHeading>

      <div className="flex gap-1 mb-3 p-1 rounded-xl w-fit bg-slate-200/70 dark:bg-slate-800/70">
        {tabs.map((t) => (
          <button
            key={t.key}
            onClick={() => { setTab(t.key); setViewAll(false) }}
            className={`px-4 py-1.5 rounded-lg text-sm font-bold transition-all ${tab === t.key
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
              : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'}`}
          >
            {t.label}
            {t.count > 0 && <span className="ml-1.5 text-xs font-semibold opacity-60">{t.count}</span>}
          </button>
        ))}
      </div>

      {loading ? (
        <LoadingBlock label="載入中…" height="h-32" />
      ) : list.length === 0 ? (
        <div className={`${SURFACE} py-10 text-center text-sm text-slate-500 dark:text-slate-400`}>
          {tab === 'transactions' ? '最近沒有異動紀錄。' : '還沒有 Waiver 結果。'}
        </div>
      ) : (
        <div className={`${SURFACE} overflow-hidden`}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {tab === 'transactions' && visible.map((group) => {
              const nicknames = [...new Set(group.items.map((i) => i.manager?.nickname).filter(Boolean))]
              return (
                <li key={group.id} className="px-4 sm:px-5 py-3.5 flex items-start justify-between gap-4 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
                  <div className="space-y-2 min-w-0">
                    {group.items.map((item) => {
                      const meta = typeMeta(item.transaction_type)
                      const isTrade = item.transaction_type === 'TRADE'
                      return (
                        <div key={item.transaction_id} className="flex items-center gap-3">
                          <span className={`w-5 text-center text-xl font-black leading-none ${meta.tone}`}>{meta.sign}</span>
                          <div className="min-w-0">
                            <PlayerName player={item.player} onClick={onPlayerClick} />
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {isTrade ? (item.manager?.nickname ? `交易至 ${item.manager.nickname}` : '交易') : meta.note}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-bold text-cyan-700 dark:text-cyan-300">
                      {nicknames.length > 1 ? `${nicknames[0]} ⇌ ${nicknames[1]}` : group.manager?.nickname}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{formatDateTime(group.time)}</div>
                  </div>
                </li>
              )
            })}

            {tab === 'waivers' && visible.map((w) => {
              const status = waiverStatusMeta(w.status)
              return (
                <li key={w.id} className="px-4 sm:px-5 py-3.5 flex items-start justify-between gap-4 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors">
                  <div className="space-y-2 min-w-0">
                    <div className="flex items-center gap-3">
                      <span className="w-5 text-center text-xl font-black leading-none text-amber-500">+</span>
                      <div className="min-w-0">
                        <PlayerName player={w.player} onClick={onPlayerClick} />
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">來自 Waiver</div>
                      </div>
                    </div>
                    {w.drop_player && (
                      <div className="flex items-center gap-3">
                        <span className="w-5 text-center text-xl font-black leading-none text-red-500">−</span>
                        <div className="min-w-0">
                          <PlayerName player={w.drop_player} onClick={onPlayerClick} />
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">釋出至 Waiver</div>
                        </div>
                      </div>
                    )}
                    <span className={`ml-8 inline-flex px-2 py-0.5 rounded text-[11px] font-bold ${status.cls}`}>{status.label}</span>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-bold text-cyan-700 dark:text-cyan-300">{w.manager?.nickname}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">{formatMonthDay(w.off_waiver)}</div>
                  </div>
                </li>
              )
            })}
          </ul>

          {list.length > COLLAPSED_COUNT && (
            <div className="px-5 py-3 text-center border-t border-slate-100 dark:border-slate-800">
              <button onClick={() => setViewAll(!viewAll)} className="text-xs font-bold text-cyan-600 hover:text-cyan-500 dark:text-cyan-300 transition-colors">
                {viewAll ? '收合' : `查看全部 ${list.length} 筆`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
