'use client';

import Dropdown from '@/components/Dropdown'
import DragScroll from '@/components/DragScroll'
import { useEffect, useState } from 'react';
import { DRAFT_STAT_WINDOW } from '@/lib/shared/draftConfig';
import { getTeamRankings } from '@/lib/client/api/standings';

// 玩家排名：每位玩家已選球員的各項 Z 分數加總，和其他玩家比較（算法與球員排名相同，見 src/lib/server/domains/standings/playerRanks.js）。
// 每一格：上面是這一項的總和，下面小字是這一項在所有玩家中的名次；最左邊是依總分的總排名。
const WINDOWS = [
    { value: '2026 Season', label: '2026 球季' },
    { value: '2025 Season', label: '2025 球季' },
];

const abbr = (cat) => {
    const m = cat.match(/\(([^)]+)\)/g);
    return m && m.length ? m[m.length - 1].replace(/[()]/g, '') : cat;
};

const ordinal = (n) => {
    const v = n % 100;
    if (v >= 11 && v <= 13) return `${n}th`;
    return `${n}${['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
};

const fmt = (z) => (z > 0 ? `+${z.toFixed(2)}` : z.toFixed(2));

export default function TeamRankings({ leagueId, myManagerId, picksCount, defaultWindow = DRAFT_STAT_WINDOW }) {
    const [win, setWin] = useState(defaultWindow);
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // 切換區間、或有新的選秀結果時重新計算
    useEffect(() => {
        let alive = true;
        setLoading(true);
        getTeamRankings(leagueId, win)
            .then((d) => {
                if (!alive) return;
                setData(d); setError('');
            })
            // 伺服器回的錯誤照原樣顯示；連不上（沒有回應內容）維持原本的提示
            .catch((err) => { if (alive) setError(err?.data ? err.message : '讀取失敗，請稍後再試'); })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, [leagueId, win, picksCount]);

    const batter = data?.categories?.batter || [];
    const pitcher = data?.categories?.pitcher || [];
    const teams = data?.teams || [];

    // 表頭固定：第一列（打者／投手）高度固定 h-8，第二列（各項目）固定在它下面（top-8）；左邊「排名」「玩家」也固定
    const th = 'sticky -top-4 z-20 sm:-top-5 whitespace-nowrap bg-beige-200 px-2 py-2 text-center text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200';
    const th2 = 'sticky top-4 z-20 sm:top-3 whitespace-nowrap bg-beige-200 px-2 py-2 text-center text-[11px] font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-200';
    const stickyL = 'sticky left-0 z-30 bg-beige-200 dark:bg-slate-800';

    const cell = (t, key) => {
        const c = t.cells[key];
        if (!c) return <td key={key} className="px-2 py-2 text-center text-slate-400">-</td>;
        // 這一項所有玩家分數都一樣（例如大家都還沒有人拿到），名次沒有意義，不顯示名次
        const allSame = teams.every((x) => x.cells[key]?.z === c.z);
        return (
            <td key={key} className="px-2 py-1.5 text-center" data-testid="team-rank-cell">
                <div className="font-mono text-xs font-bold tabular-nums text-slate-800 dark:text-slate-100">{fmt(c.z)}</div>
                <div className={`text-[10px] font-black leading-none ${allSame ? 'text-slate-400' : c.rank === 1 ? 'text-amber-600 dark:text-amber-400' : c.rank === teams.length ? 'text-red-500/80' : 'text-slate-500 dark:text-slate-400'}`}>{allSame ? '—' : ordinal(c.rank)}</div>
            </td>
        );
    };

    // 手機：一格 = 項目縮寫＋分數＋名次
    const mobileCell = (t, key, label) => {
        const c = t.cells[key];
        const allSame = c && teams.every((x) => x.cells[key]?.z === c.z);
        return (
            <div key={key} className="w-12 shrink-0 text-center" title={label}>
                <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500">{abbr(label)}</div>
                {c ? (
                    <>
                        <div className="font-mono text-xs font-bold tabular-nums text-slate-800 dark:text-slate-100">{fmt(c.z)}</div>
                        <div className={`text-[10px] font-black leading-none ${allSame ? 'text-slate-400' : c.rank === 1 ? 'text-amber-600 dark:text-amber-400' : c.rank === teams.length ? 'text-red-500/80' : 'text-slate-500 dark:text-slate-400'}`}>{allSame ? '—' : ordinal(c.rank)}</div>
                    </>
                ) : <div className="text-slate-400">-</div>}
            </div>
        );
    };

    return (
        <div data-testid="team-rankings">
            <div className="mb-3 flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-black text-slate-900 dark:text-white">玩家排名</h2>
                <Dropdown
                    data-testid="team-rank-window"
                    value={win}
                    onChange={(e) => setWin(e.target.value)}
                    className="rounded-lg border border-beige-400 bg-beige-100 px-2.5 py-1.5 text-xs text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/30 dark:border-white/10 dark:bg-slate-800/80 dark:text-slate-100"
                    title="各項分數依這個數據區間計算"
                >
                    {WINDOWS.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
                </Dropdown>
                {loading && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-cyan-500 border-t-transparent" />}
            </div>
            <p className="mb-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                每一格是這位玩家<strong>已選球員</strong>在該項的分數總和（算法和球員排名相同，已換算成 Z 分數），下面的小字是這一項在所有玩家中的名次。「總分」是所有計分項目相加，總排名依總分。
            </p>

            {error && <div className="mb-3 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-300">{error}</div>}

            {/* 手機：每位玩家一張卡。第一排 名次＋名字＋總分，下面打者／投手各一行（可左右滑動） */}
            {teams.length > 0 && (
                <ul className="space-y-2 lg:hidden">
                    {teams.map((t) => {
                        const mine = String(t.manager_id) === String(myManagerId);
                        return (
                            <li key={t.manager_id} data-testid="team-rank-card" className={`rounded-xl border px-3 py-2.5 ${mine ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-beige-300 bg-beige-100 dark:border-white/10 dark:bg-slate-900'}`}>
                                <div className="flex items-center gap-2">
                                    <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-black ${t.rank === 1 ? 'bg-amber-400 text-slate-950' : 'bg-beige-300 text-slate-700 dark:bg-white/10 dark:text-slate-200'}`}>{t.rank}</span>
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-sm font-black text-slate-900 dark:text-white">{t.nickname}{mine ? <span className="ml-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">（你）</span> : null}</div>
                                        <div className="text-[10px] text-slate-500 dark:text-slate-400">已選 {t.pick_count}・打 {t.bat_z.toFixed(1)}・投 {t.pitch_z.toFixed(1)}</div>
                                    </div>
                                    <div className="shrink-0 text-right">
                                        <div className="text-[10px] font-bold text-slate-400 dark:text-slate-500">總分</div>
                                        <div className="font-mono text-base font-black tabular-nums text-slate-900 dark:text-white">{fmt(t.total_z)}</div>
                                    </div>
                                </div>
                                {batter.length > 0 && (
                                    <div className="mt-2">
                                        <div className="text-[10px] font-black text-cyan-700 dark:text-cyan-300">打者</div>
                                        <DragScroll className="scrollbar-hide -mx-3 mt-0.5 flex gap-1 overflow-x-auto px-3">{batter.map((c) => mobileCell(t, `b:${c}`, c))}</DragScroll>
                                    </div>
                                )}
                                {pitcher.length > 0 && (
                                    <div className="mt-2">
                                        <div className="text-[10px] font-black text-sky-700 dark:text-sky-300">投手</div>
                                        <DragScroll className="scrollbar-hide -mx-3 mt-0.5 flex gap-1 overflow-x-auto px-3">{pitcher.map((c) => mobileCell(t, `p:${c}`, c))}</DragScroll>
                                    </div>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}

            {teams.length > 0 && (
                <div className="hidden w-max min-w-full rounded-xl lg:block border border-beige-300 dark:border-white/10">
                    <table className="w-full min-w-max border-collapse text-left">
                        <thead>
                            <tr className="bg-beige-300/70 dark:bg-slate-800">
                                <th rowSpan={2} className={`${th} ${stickyL} w-12`}>排名</th>
                                <th rowSpan={2} className={`${th} ${stickyL} left-12 min-w-[110px] text-left`} style={{ left: '3rem' }}>玩家</th>
                                <th rowSpan={2} className={th}>已選</th>
                                <th rowSpan={2} className={`${th} !bg-beige-300 dark:!bg-slate-700`}>總分</th>
                                {batter.length > 0 && <th colSpan={batter.length} className={`${th} h-8 !py-0 border-l border-beige-400/60 text-cyan-800 dark:border-white/10 dark:text-cyan-300`}>打者</th>}
                                {pitcher.length > 0 && <th colSpan={pitcher.length} className={`${th} h-8 !py-0 border-l border-beige-400/60 text-sky-800 dark:border-white/10 dark:text-sky-300`}>投手</th>}
                            </tr>
                            <tr className="bg-beige-300/40 dark:bg-slate-800/70">
                                {batter.map((c, i) => <th key={`b:${c}`} className={`${th2} ${i === 0 ? 'border-l border-beige-400/60 dark:border-white/10' : ''}`} title={c}>{abbr(c)}</th>)}
                                {pitcher.map((c, i) => <th key={`p:${c}`} className={`${th2} ${i === 0 ? 'border-l border-beige-400/60 dark:border-white/10' : ''}`} title={c}>{abbr(c)}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {teams.map((t) => {
                                const mine = String(t.manager_id) === String(myManagerId);
                                const rowBg = mine ? 'bg-emerald-500/10' : 'bg-beige-100 dark:bg-slate-900';
                                return (
                                    <tr key={t.manager_id} data-testid="team-rank-row" data-mine={mine ? '1' : '0'} className={`border-t border-beige-200 dark:border-white/5 ${mine ? 'bg-emerald-500/10' : 'even:bg-beige-200/40 dark:even:bg-transparent'}`}>
                                        <td className={`sticky left-0 z-[1] px-2 py-2 text-center ${rowBg}`}>
                                            <span className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-black ${t.rank === 1 ? 'bg-amber-400 text-slate-950' : 'bg-beige-300 text-slate-700 dark:bg-white/10 dark:text-slate-200'}`}>{t.rank}</span>
                                        </td>
                                        <td className={`sticky z-[1] min-w-[110px] px-2 py-2 text-sm font-bold text-slate-900 dark:text-white ${rowBg}`} style={{ left: '3rem' }}>
                                            {t.nickname}{mine ? <span className="ml-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">（你）</span> : null}
                                        </td>
                                        <td className="px-2 py-2 text-center font-mono text-xs text-slate-600 dark:text-slate-300">{t.pick_count}</td>
                                        <td className="bg-beige-300/30 px-2 py-2 text-center dark:bg-white/5">
                                            <div className="font-mono text-sm font-black tabular-nums text-slate-900 dark:text-white">{fmt(t.total_z)}</div>
                                            <div className="text-[10px] leading-none text-slate-500 dark:text-slate-400">打 {t.bat_z.toFixed(1)}・投 {t.pitch_z.toFixed(1)}</div>
                                        </td>
                                        {batter.map((c) => cell(t, `b:${c}`))}
                                        {pitcher.map((c) => cell(t, `p:${c}`))}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {!loading && !error && teams.length === 0 && (
                <div className="flex h-32 items-center justify-center text-sm text-slate-500">還沒有資料</div>
            )}
        </div>
    );
}
