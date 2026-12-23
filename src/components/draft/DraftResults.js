'use client';

import React, { useMemo, useState } from 'react';
import PlayerAvatar from '@/components/PlayerAvatar';
import Dropdown from '@/components/Dropdown';
import { LoadingBlock } from '@/components/ui/Spinner';

// 選秀結果：依輪次（格子／列表）、依球隊（列表）。
// picks：所有順位（含還沒選的），每筆 { pick_number, round_number, manager_id, player_id, player }。
const VIEWS = [
    { key: 'round-grid', label: '輪次・格子' },
    { key: 'round-list', label: '輪次・列表' },
    { key: 'manager-list', label: '球隊・列表' },
];

export default function DraftResults({ picks, positions = {}, rosterPositions = {}, members, myManagerId, currentPickNumber, TeamChip, loading }) {
    const [view, setView] = useState('round-grid');
    const [managerId, setManagerId] = useState(null);

    const nick = (id) => members.find(m => m.manager_id === id)?.nickname || '未知';
    // 守位：只列出「這個聯盟有開格子」的守位（和選秀頁其他地方、球員頁一樣），一個都沒有就顯示「—」（不放「NA」，那是二軍格的名稱）；用「, 」分隔，空間不夠時換行，不截斷。
    // 聯盟設定還沒載入時（沒有任何格位資料）先不過濾。
    const hasLeagueSlots = Object.keys(rosterPositions || {}).length > 0;
    const posOf = (p) => {
        const raw = positions[p.player_id] || (p.player?.batter_or_pitcher === 'pitcher' ? 'P' : 'Util');
        const all = String(raw).split(',').map((x) => x.trim()).filter(Boolean);
        if (!hasLeagueSlots) return all.join(', ');
        const open = all.filter((pos) => Number(rosterPositions[pos]) > 0);
        return open.filter((p) => p !== 'NA').join(', ') || '—'; // 守位字串裡不放「NA」（那是二軍格的名稱）；沒有任何可放的守位就顯示「—」
    };

    const { rounds, columns, byManager } = useMemo(() => {
        const rounds = new Map();
        (picks || []).forEach(p => {
            if (!rounds.has(p.round_number)) rounds.set(p.round_number, []);
            rounds.get(p.round_number).push(p);
        });
        const firstRound = [...(rounds.get(1) || [])].sort((a, b) => a.pick_number - b.pick_number);
        const columns = firstRound.map(p => p.manager_id);
        const byManager = new Map();
        (picks || []).forEach(p => {
            if (!byManager.has(p.manager_id)) byManager.set(p.manager_id, []);
            byManager.get(p.manager_id).push(p);
        });
        return { rounds, columns, byManager };
    }, [picks]);

    const activeManager = managerId || (byManager.has(myManagerId) ? myManagerId : columns[0]);
    const picked = (picks || []).filter(p => p.player_id).length;

    const playerCell = (p, compact = false) => {
        const isCurrent = p.pick_number === currentPickNumber && !p.player_id;
        if (!p.player_id) {
            return (
                <div className={`flex h-full min-h-[52px] items-center justify-center rounded-lg border border-dashed text-[11px] ${isCurrent ? 'animate-pulse border-cyan-500/60 bg-cyan-500/10 font-bold text-cyan-600 dark:text-cyan-300' : 'border-slate-200 text-slate-300 dark:border-white/10 dark:text-slate-600'}`}>
                    {isCurrent ? '選秀中…' : `#${p.pick_number}`}
                </div>
            );
        }
        return (
            <div className={`flex h-full min-h-[52px] items-center gap-2 rounded-lg border px-2 py-1.5 ${p.manager_id === myManagerId ? 'border-emerald-500/40 bg-emerald-500/10' : 'border-beige-300 bg-beige-200/70 dark:border-white/10 dark:bg-white/5'}`}>
                <PlayerAvatar player={{ ...p.player, player_id: p.player_id }} size={compact ? 'h-7 w-7' : 'h-8 w-8'} textSize="text-[11px]" />
                <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900 dark:text-white">{p.player?.name}</div>
                    <div className="mt-0.5 flex items-center gap-1">
                        <TeamChip team={p.player?.team} />
                        <span className="font-mono text-[10px] text-slate-400">#{p.pick_number}</span>
                    </div>
                    <div data-testid="result-positions" className="mt-0.5 break-words text-[10px] leading-tight text-slate-500 dark:text-slate-400">{posOf(p)}</div>
                </div>
            </div>
        );
    };

    const listRow = (p, showManager = true, showRound = false) => {
        const isCurrent = p.pick_number === currentPickNumber && !p.player_id;
        const mine = p.manager_id === myManagerId;
        return (
            <React.Fragment key={p.pick_number}>
                {/* 手機：第一排 順位＋球員名＋球隊，第二排 玩家／守位 */}
                <div className={`border-b border-slate-100 px-3 py-2.5 last:border-0 dark:border-white/5 sm:hidden ${mine ? 'bg-emerald-500/5' : ''} ${isCurrent ? 'bg-cyan-500/10' : ''}`}>
                    <div className="flex items-center gap-2">
                        <span className="w-9 shrink-0 text-center font-mono text-[11px] font-bold leading-tight text-slate-500">{showRound ? <span className="block">R{p.round_number}</span> : null}#{p.pick_number}</span>
                        {p.player_id ? (
                            <>
                                <PlayerAvatar player={{ ...p.player, player_id: p.player_id }} size="h-8 w-8" textSize="text-xs" />
                                <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900 dark:text-white">{p.player?.name}</span>
                                <span className="shrink-0"><TeamChip team={p.player?.team} /></span>
                            </>
                        ) : (
                            <span className={`text-xs italic ${isCurrent ? 'animate-pulse font-bold text-cyan-600 dark:text-cyan-300' : 'text-slate-400'}`}>{isCurrent ? '選秀中…' : '尚未選出'}</span>
                        )}
                    </div>
                    {(showManager || p.player_id) && (
                        <div className="mt-1 flex items-center gap-2 pl-11 text-[11px]">
                            {showManager && <span className={`min-w-0 max-w-[55%] shrink-0 truncate font-bold ${mine ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}`}>{nick(p.manager_id)}{mine ? '（你）' : ''}</span>}
                            {p.player_id && <span data-testid="result-positions" className="min-w-0 flex-1 truncate text-slate-500 dark:text-slate-400">{posOf(p)}</span>}
                        </div>
                    )}
                </div>
                {/* 桌機／平板 */}
                <div className={`hidden items-center gap-3 border-b border-slate-100 px-3 py-2 last:border-0 dark:border-white/5 sm:flex ${mine ? 'bg-emerald-500/5' : ''} ${isCurrent ? 'bg-cyan-500/10' : ''}`}>
                    <span className="w-12 shrink-0 font-mono text-[11px] text-slate-500">{showRound ? `R${p.round_number}・` : ''}#{p.pick_number}</span>
                    {showManager && <span className="w-28 shrink-0 truncate text-xs font-bold text-slate-700 dark:text-slate-200">{nick(p.manager_id)}{mine ? '（你）' : ''}</span>}
                    {p.player_id ? (
                        <>
                            <PlayerAvatar player={{ ...p.player, player_id: p.player_id }} size="h-8 w-8" textSize="text-xs" />
                            <span className="min-w-0 flex-1 truncate text-sm font-bold text-slate-900 dark:text-white">{p.player?.name}</span>
                            <TeamChip team={p.player?.team} />
                            <span data-testid="result-positions" className="max-w-[9rem] shrink-0 break-words text-right text-[11px] leading-tight text-slate-500 dark:text-slate-400">{posOf(p)}</span>
                        </>
                    ) : (
                        <span className={`text-xs italic ${isCurrent ? 'animate-pulse font-bold text-cyan-600 dark:text-cyan-300' : 'text-slate-400'}`}>{isCurrent ? '選秀中…' : '尚未選出'}</span>
                    )}
                </div>
            </React.Fragment>
        );
    };

    const roundList = (
        <div className="space-y-4">
            {[...rounds.keys()].sort((a, b) => a - b).map(r => (
                <div key={r}>
                    <h3 data-testid="results-sticky-round" className="sticky -top-4 z-10 sm:-top-5 mb-1.5 flex items-center gap-2 bg-beige-100 py-1.5 text-sm font-black text-slate-800 dark:bg-slate-900 dark:text-slate-100">
                        <span className="h-4 w-1 rounded-full bg-cyan-500" />第 {r} 輪
                    </h3>
                    <div className="overflow-hidden rounded-xl border border-beige-300 dark:border-white/10">
                        {[...rounds.get(r)].sort((a, b) => a.pick_number - b.pick_number).map(p => listRow(p, true))}
                    </div>
                </div>
            ))}
        </div>
    );

    return (
        <div data-testid="draft-results">
            <div className="mb-4 flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-black text-slate-900 dark:text-white">選秀結果</h2>
                <span className="rounded border border-beige-300 bg-beige-200/70 px-2 py-0.5 font-mono text-[11px] text-slate-500 dark:border-white/10 dark:bg-white/5">{picked} / {(picks || []).length}</span>
                <div className="ml-auto flex rounded-lg border border-beige-300 bg-beige-300/60 p-0.5 dark:border-white/10 dark:bg-white/5">
                    {VIEWS.map(v => (
                        <button key={v.key} data-testid={`results-view-${v.key}`} onClick={() => setView(v.key)}
                            className={`${v.key === 'round-grid' ? 'hidden sm:block' : ''} rounded-md px-3 py-1 text-xs font-bold transition-colors ${(view === v.key || (v.key === 'round-list' && view === 'round-grid')) ? 'max-sm:bg-cyan-500 max-sm:text-slate-950 max-sm:shadow' : ''} ${view === v.key ? 'bg-cyan-500 text-slate-950 shadow' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'}`}>
                            {v.label}
                        </button>
                    ))}
                </div>
            </div>

            {loading && !(picks || []).length ? (
                <LoadingBlock label="載入選秀結果中…" height="h-56" bordered={false} />
            ) : !(picks || []).length ? (
                <div className="py-16 text-center text-sm text-slate-500">還沒有選秀順位</div>
            ) : view === 'round-grid' ? (
                <>
                <div className="sm:hidden">{roundList}</div>
                <div className="hidden min-w-[640px] rounded-xl sm:block border border-beige-300 dark:border-white/10">
                    <table className="w-full border-collapse">
                        <thead className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                                <th className="sticky -top-4 z-10 sm:-top-5 w-14 rounded-tl-[11px] bg-beige-200 p-2 text-center dark:bg-slate-800">輪次</th>
                                {columns.map(id => (
                                    <th key={id} data-testid="results-sticky-th" className={`sticky -top-4 z-10 sm:-top-5 bg-beige-200 p-2 text-center dark:bg-slate-800 ${id === myManagerId ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>{nick(id)}{id === myManagerId ? '（你）' : ''}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {[...rounds.keys()].sort((a, b) => a - b).map(r => (
                                <tr key={r} className="border-t border-slate-100 dark:border-white/5">
                                    <td className="p-2 text-center text-xs font-black text-cyan-600 dark:text-cyan-300">R{r}</td>
                                    {columns.map(id => {
                                        const p = rounds.get(r).find(x => x.manager_id === id);
                                        return <td key={id} className="p-1.5 align-top">{p ? playerCell(p) : null}</td>;
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                </>
            ) : view === 'round-list' ? (
                roundList
            ) : (
                <div>
                    {/* 手機：下拉選單選玩家 */}
                    <div data-testid="results-manager-select" className="mb-3 sm:hidden">
                        <Dropdown
                            value={activeManager || ''}
                            onChange={(e) => setManagerId(e.target.value)}
                            className="w-full rounded-xl border border-beige-400 bg-beige-100 px-3 py-2.5 text-base font-bold text-slate-800 outline-none focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/30 dark:border-white/10 dark:bg-slate-800/80 dark:text-slate-100"
                        >
                            {columns.map(id => (
                                <option key={id} value={id}>
                                    {nick(id)}{id === myManagerId ? '（你）' : ''}　{(byManager.get(id) || []).filter(p => p.player_id).length}/{(byManager.get(id) || []).length}
                                </option>
                            ))}
                        </Dropdown>
                    </div>
                    <div data-testid="results-sticky-pills" className="scrollbar-hide sticky -top-4 z-10 sm:-top-5 mb-3 hidden gap-1.5 overflow-x-auto bg-beige-100 py-1.5 dark:bg-slate-900 sm:flex sm:flex-wrap">
                        {columns.map(id => (
                            <button key={id} data-testid="results-manager-pill" onClick={() => setManagerId(id)}
                                className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1 text-xs font-bold transition-colors ${activeManager === id ? 'border-cyan-500 bg-cyan-500 text-slate-950' : 'border-beige-300 bg-white text-slate-600 hover:bg-beige-200 dark:border-white/10 dark:bg-white/5 dark:text-slate-300 dark:hover:bg-white/10'}`}>
                                <span className="inline-block max-w-[7rem] truncate align-bottom">{nick(id)}{id === myManagerId ? '（你）' : ''}</span>
                                <span className="ml-1 font-mono text-[10px] opacity-70">{(byManager.get(id) || []).filter(p => p.player_id).length}/{(byManager.get(id) || []).length}</span>
                            </button>
                        ))}
                    </div>
                    <div className="overflow-hidden rounded-xl border border-beige-300 dark:border-white/10">
                        {(byManager.get(activeManager) || []).sort((a, b) => a.pick_number - b.pick_number).map(p => listRow(p, false, true))}
                    </div>
                </div>
            )}
        </div>
    );
}
