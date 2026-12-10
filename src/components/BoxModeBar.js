'use client';
// 「官網數據」模式的控制列（/roster 與對戰頁共用）：開關按鈕、更新方式、上次更新時間、不要重新整理的提醒。
//   更新方式：前端依後台爬官網的頻率主動重抓（賽前 5／比賽中 3／賽後 5／卡住 15 分鐘，多場取最小）。
//   樣式與選秀室右上角 conn-status 相同：綠＝正常更新；黃＝連線中／目前沒有進行中的比賽；紅＝網路斷線或問不到節奏。
import { useEffect, useState } from 'react';

const clock = (ms) => new Date(ms).toLocaleTimeString('zh-TW', { hour12: false, timeZone: 'Asia/Taipei' });

const PHASE_TEXT = { live: '比賽中', pre: '賽前', post: '賽後', stalled: '比賽暫停', minor: '二軍' };
const minText = (sec) => (sec % 60 === 0 ? `${sec / 60} 分鐘` : `${sec} 秒`);

// 開關按鈕（單獨輸出：手機版 /roster 把它放到頁首「賽季中」那個位置，見 externalToggle）
export function BoxToggleButton({ active, onToggle, disabled = false, disabledReason = '', loading = false, className = '' }) {
    return (
        <button
            type="button"
            data-testid="boxscore-toggle"
            onClick={onToggle}
            disabled={disabled}
            title={disabled ? disabledReason : active ? '即時數據：用爬官網的逐局資料計算（點一下關閉）' : '登錄數據：用後台登錄的成績計算（點一下改用即時數據）'}
            className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition-all disabled:cursor-not-allowed disabled:opacity-40 max-sm:px-3 max-sm:py-1 ${active
                ? 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300'
                : 'border-slate-300 bg-white text-slate-500 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-400 dark:hover:bg-slate-800'} ${className}`}
        >
            <span className={`h-2 w-2 rounded-full ${active ? 'animate-pulse bg-red-500' : 'bg-slate-400'}`} />
            即時數據{active ? '：開' : '：關'}{active && loading ? '…' : ''}
        </button>
    );
}

// externalToggle：手機版的開關按鈕由頁面自己放（BoxToggleButton），這個列在手機版只在開啟時顯示更新方式與上次更新時間
export default function BoxModeBar({ active, onToggle, disabled = false, disabledReason = '', loading = false, status, lastAt, intervalSec = null, phase = null, externalToggle = false, className = '' }) {
    const [online, setOnline] = useState(true);
    const [, force] = useState(0);
    useEffect(() => {
        setOnline(typeof navigator === 'undefined' ? true : navigator.onLine);
        const up = () => setOnline(true);
        const down = () => setOnline(false);
        window.addEventListener('online', up);
        window.addEventListener('offline', down);
        const timer = setInterval(() => force((n) => n + 1), 5000);
        return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); clearInterval(timer); };
    }, []);

    const running = PHASE_TEXT[phase];
    let level = 'ok', label = running ? `每 ${minText(intervalSec)}自動更新（${running}）` : '自動更新';
    if (!online) { level = 'bad'; label = '網路已斷線'; }
    else if (status === 'down') { level = 'bad'; label = '連不上伺服器，稍後重試'; }
    else if (status !== 'polling') { level = 'warn'; label = '連線中…'; }
    else if (!running) { level = 'warn'; label = phase === 'off' ? '即時同步關閉中' : '目前沒有進行中的比賽'; }
    const tone = level === 'ok' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
        : level === 'warn' ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            : 'border-red-500/40 bg-red-500/10 text-red-600 dark:text-red-300';
    const dot = level === 'ok' ? 'bg-emerald-500' : level === 'warn' ? 'bg-amber-500' : 'bg-red-500 animate-pulse';
    const ago = lastAt ? Math.max(0, Math.round((Date.now() - lastAt) / 1000)) : null;

    return (
        <div data-testid="box-mode-bar" className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm dark:border-white/10 dark:bg-slate-900/70 max-sm:gap-x-2 max-sm:gap-y-1 max-sm:px-2.5 max-sm:py-1.5 ${externalToggle && !active ? 'max-sm:hidden' : ''} ${className}`}>
            <BoxToggleButton active={active} onToggle={onToggle} disabled={disabled} disabledReason={disabledReason} loading={loading} className={externalToggle ? 'max-sm:hidden' : ''} />

            {active ? (
                <>
                    <div
                        data-testid="box-conn-status"
                        data-level={level}
                        data-rt={status} data-phase={phase || ''}
                        title={`更新方式：依後台爬官網的頻率主動重抓（賽前 5／比賽中 3／賽後 5／暫停 15 分鐘，多場比賽取最短間隔），資料庫有新資料才重新計算；最近一次更新：${ago === null ? '尚未更新' : `${ago} 秒前`}`}
                        className={`flex items-center gap-2 rounded-full border px-3 py-1 text-[11px] font-bold ${tone}`}
                    >
                        <span className={`h-2 w-2 rounded-full ${dot}`} />
                        <span>更新方式：{label}</span>
                    </div>
                    <span data-testid="box-last-update" className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                        上次更新：<span className="font-mono">{lastAt ? clock(lastAt) : '—'}</span>
                    </span>
                    <span data-testid="box-no-refresh-hint" className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        請勿重新整理網頁，有新資料會自動更新。
                    </span>
                </>
            ) : (
                <span className={`text-[11px] text-slate-500 dark:text-slate-400 ${disabled && disabledReason ? '' : 'max-sm:hidden'}`}>
                    {disabled && disabledReason ? disabledReason : '開啟後會依官網同步的頻率自動更新。'}
                </span>
            )}
        </div>
    );
}
