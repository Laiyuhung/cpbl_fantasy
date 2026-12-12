'use client';

// 中職賽程（後台）：月曆版，週一在最左邊。
//   · 點某一天右上角的「＋」新增賽事；點賽事可編輯、延賽、新增補賽、刪除。
//   · 所有賽季的賽程都在 cpbl_schedule（用 season 欄位區分，season 由日期自動算出）。
//   · 「批次新增系列賽」可一次產生連續幾天的同一組對戰。
import Dropdown from '@/components/Dropdown'
import { useState, useEffect, useMemo, useCallback } from 'react';
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell';
import { restDayInfo } from '@/lib/shared/twHolidays';

const TEAMS = ['統一獅', '中信兄弟', '樂天桃猿', '富邦悍將', '味全龍', '台鋼雄鷹'];
const TEAM_SHORT = { '統一獅': '統一', '中信兄弟': '中信', '樂天桃猿': '樂天', '富邦悍將': '富邦', '味全龍': '味全', '台鋼雄鷹': '台鋼' };
const TEAM_COLOR = {
    '統一獅': 'text-orange-600 dark:text-orange-400',
    '中信兄弟': 'text-yellow-600 dark:text-yellow-400',
    '樂天桃猿': 'text-rose-600 dark:text-rose-400',
    '富邦悍將': 'text-blue-600 dark:text-blue-400',
    '味全龍': 'text-red-600 dark:text-red-500',
    '台鋼雄鷹': 'text-green-600 dark:text-green-500',
};
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']; // 週一在最左邊
const INPUT = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-cyan-500/60 dark:border-slate-700 dark:bg-slate-800/60 dark:text-white';
const LABEL = 'mb-1 block text-xs font-bold text-slate-500 dark:text-slate-400';

const pad = (n) => String(n).padStart(2, '0');
const todayTW = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const timeOf = (g) => (g.time ? new Date(g.time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' }) : '');

// 該月的月曆格（週一開頭），含前後月份補滿的日子
function buildGrid(y, m) {
    const first = new Date(Date.UTC(y, m - 1, 1));
    const offset = (first.getUTCDay() + 6) % 7;
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const weeks = Math.ceil((offset + dim) / 7);
    const start = Date.UTC(y, m - 1, 1 - offset);
    return Array.from({ length: weeks * 7 }, (_, i) => {
        const d = new Date(start + i * 86400000);
        return { date: d.toISOString().slice(0, 10), inMonth: d.getUTCMonth() === m - 1 };
    });
}

const isMajor = (g) => g.major_game !== false;
const isSpring = (g) => g.stage === 'spring_training';
const sameSeries = (a, b) => a.game_no === b.game_no && a.home === b.home && a.away === b.away && isMajor(a) === isMajor(b) && isSpring(a) === isSpring(b);

export default function CpblScheduleAdmin() {
    const today = todayTW();
    const [ym, setYm] = useState({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) });
    const [games, setGames] = useState([]);
    const [loading, setLoading] = useState(false);
    const [levelTab, setLevelTab] = useState('major'); // major | minor
    const [stageTab, setStageTab] = useState('all'); // all | regular_season | spring_training
    const [modal, setModal] = useState(null); // { type: 'edit', game } | { type: 'add', date }
    const [toast, setToast] = useState(null); // { tone, text }
    const [batchOpen, setBatchOpen] = useState(false);
    // 連續多天批次新增：開啟選取模式後，在月曆上點「開始日」再點「結束日」
    const [pickMode, setPickMode] = useState(false);
    const [pick, setPick] = useState({ start: null, end: null });
    // 批次選取賽事：開啟後點賽事（或點日期選那天全部）來選取，再批次修改或刪除
    const [selMode, setSelMode] = useState(false);
    const [sel, setSel] = useState(() => new Map()); // uuid → 賽事（跨月也保留）

    const grid = useMemo(() => buildGrid(ym.y, ym.m), [ym]);
    const range = useMemo(() => ({ from: grid[0].date, to: grid[grid.length - 1].date }), [grid]);

    const notify = (text, tone = 'ok') => {
        setToast({ text, tone });
        if (tone === 'ok') setTimeout(() => setToast((t) => (t && t.text === text ? null : t)), 4000);
    };

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/admin/cpbl-schedule?from=${range.from}&to=${range.to}`);
            const data = await res.json();
            if (data.success) setGames(data.data || []);
            else notify(`載入失敗：${data.error}`, 'err');
        } catch {
            notify('載入失敗，請稍後再試', 'err');
        } finally {
            setLoading(false);
        }
    }, [range.from, range.to]);

    useEffect(() => { load(); }, [load]);

    const visible = useMemo(() => games.filter((g) => {
        if (levelTab === 'major' ? !isMajor(g) : isMajor(g)) return false;
        if (stageTab === 'spring_training') return isSpring(g);
        if (stageTab === 'regular_season') return !isSpring(g);
        return true;
    }), [games, levelTab, stageTab]);

    const byDate = useMemo(() => {
        const map = {};
        visible.forEach((g) => { (map[g.date] ||= []).push(g); });
        Object.values(map).forEach((list) => list.sort((a, b) => String(a.time).localeCompare(String(b.time)) || a.game_no - b.game_no));
        return map;
    }, [visible]);

    const isMakeup = (g) => !g.is_postponed && (g.original_schedule_uuid || g.remark === '補賽' || visible.some((o) => o.is_postponed && o.uuid !== g.uuid && sameSeries(o, g)));

    const monthCount = visible.filter((g) => g.date.startsWith(`${ym.y}-${pad(ym.m)}`)).length;
    const shiftMonth = (delta) => setYm(({ y, m }) => { const d = new Date(Date.UTC(y, m - 1 + delta, 1)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1 }; });

    const inPick = (d) => pickMode && pick.start && d >= pick.start && d <= (pick.end || pick.start);
    const pickDates = useMemo(() => {
        if (!pick.start) return [];
        const out = [];
        for (let t = Date.parse(`${pick.start}T00:00:00Z`); t <= Date.parse(`${pick.end || pick.start}T00:00:00Z`); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
        return out;
    }, [pick]);
    const clickDay = (d) => {
        if (selMode) { selectDay(d); return; }
        if (!pickMode) return;
        setPick((p) => {
            if (!p.start || p.end) return { start: d, end: null }; // 第一下：開始日（也用來重新選）
            return d < p.start ? { start: d, end: p.start } : { start: p.start, end: d }; // 第二下：結束日
        });
    };
    const stopPick = () => { setPickMode(false); setPick({ start: null, end: null }); };
    const toggleSel = (g) => setSel((p) => { const n = new Map(p); if (n.has(g.uuid)) n.delete(g.uuid); else n.set(g.uuid, g); return n; });
    const selectDay = (d) => {
        const list = byDate[d] || [];
        if (list.length === 0) return;
        setSel((p) => { const n = new Map(p); const all = list.every((g) => n.has(g.uuid)); list.forEach((g) => (all ? n.delete(g.uuid) : n.set(g.uuid, g))); return n; });
    };
    const selectAllVisible = () => setSel((p) => { const n = new Map(p); visible.forEach((g) => n.set(g.uuid, g)); return n; });
    const stopSel = () => { setSelMode(false); setSel(new Map()); };
    const bulkDelete = async () => {
        const list = [...sel.values()].sort((a, b) => a.date.localeCompare(b.date) || a.game_no - b.game_no);
        const preview = list.slice(0, 5).map((g) => `${g.date.slice(5)} #${g.game_no} ${g.away}@${g.home}`).join('\n');
        if (!window.confirm(`確定要刪除選取的 ${list.length} 場賽事嗎？此動作無法復原。\n\n${preview}${list.length > 5 ? `\n…還有 ${list.length - 5} 場` : ''}`)) return;
        try {
            const res = await fetch('/api/admin/cpbl-schedule/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'delete', uuids: list.map((g) => g.uuid) }) });
            const data = await res.json();
            if (data.success) { setSel(new Map()); notify(`已刪除 ${data.count} 場賽事`); load(); }
            else notify(`${data.error}${data.blocked?.length ? `：${data.blocked.slice(0, 3).join('；')}${data.blocked.length > 3 ? '…' : ''}` : ''}`, 'err');
        } catch { notify('刪除失敗，請稍後再試', 'err'); }
    };

    const tabBtn = (active, tone = 'cyan') => `flex-1 rounded-md px-3 py-1.5 text-sm font-bold transition-all ${active
        ? (tone === 'cyan' ? 'bg-cyan-600 text-white shadow dark:bg-cyan-500 dark:text-slate-950' : 'bg-emerald-600 text-white shadow')
        : 'text-slate-500 hover:bg-slate-200 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/60 dark:hover:text-white'}`;

    return (
        <div className="p-4 md:p-8">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-3xl font-bold text-cyan-600 dark:text-cyan-400">中職賽程</h1>
                <div className="flex flex-wrap gap-2">
                    <button onClick={() => { if (pickMode) stopPick(); else { stopSel(); setPickMode(true); } }} data-testid="pick-toggle" className={pickMode ? MODAL_PRIMARY_BTN : MODAL_GHOST_BTN}>{pickMode ? '結束選取' : '在月曆上選連續幾天批次新增'}</button>
                    <button onClick={() => { if (selMode) stopSel(); else { stopPick(); setSelMode(true); } }} data-testid="sel-toggle" className={selMode ? MODAL_PRIMARY_BTN : MODAL_GHOST_BTN}>{selMode ? '結束批次選取賽事' : '批次選取賽事（修改／刪除）'}</button>
                    <button onClick={() => setBatchOpen((v) => !v)} data-testid="batch-toggle" className={MODAL_GHOST_BTN}>{batchOpen ? '收起表單式批次新增' : '表單式批次新增'}</button>
                </div>
            </div>

            {toast && (
                <div data-testid="toast" className={`mb-4 rounded-lg border px-4 py-2.5 text-sm font-medium ${toast.tone === 'err'
                    ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-500/40 dark:bg-red-900/30 dark:text-red-300'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-900/30 dark:text-emerald-300'}`}>
                    {toast.text}
                    {toast.tone === 'err' && <button onClick={() => setToast(null)} className="ml-3 underline">關閉</button>}
                </div>
            )}

            {batchOpen && <BatchPanel onDone={(firstDate, n) => { notify(`已新增 ${n} 場賽事`); if (firstDate) setYm({ y: Number(firstDate.slice(0, 4)), m: Number(firstDate.slice(5, 7)) }); load(); }} onError={(t) => notify(t, 'err')} />}

            {selMode && (
                <div data-testid="sel-bar" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-cyan-300 bg-cyan-50 px-4 py-2.5 text-sm text-cyan-900 dark:border-cyan-500/40 dark:bg-cyan-900/20 dark:text-cyan-100">
                    <span data-testid="sel-count">{sel.size === 0 ? '點賽事來選取（點日期可選那一天的全部賽事，可以跨月）。' : `已選 ${sel.size} 場`}</span>
                    <button onClick={selectAllVisible} data-testid="sel-all" className={MODAL_GHOST_BTN}>全選目前畫面的 {visible.length} 場</button>
                    {sel.size > 0 && (
                        <>
                            <button onClick={() => setModal({ type: 'bulk' })} data-testid="sel-edit" className={MODAL_PRIMARY_BTN}>批次修改</button>
                            <button onClick={bulkDelete} data-testid="sel-delete" className="inline-flex items-center justify-center rounded-xl bg-red-500 px-5 py-2 text-sm font-bold text-white transition-colors hover:bg-red-400">批次刪除</button>
                            <button onClick={() => setSel(new Map())} className={MODAL_GHOST_BTN}>清除選取</button>
                        </>
                    )}
                </div>
            )}

            {pickMode && (
                <div data-testid="pick-bar" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-cyan-300 bg-cyan-50 px-4 py-2.5 text-sm text-cyan-900 dark:border-cyan-500/40 dark:bg-cyan-900/20 dark:text-cyan-100">
                    <span>
                        {!pick.start && '在月曆上點「開始日」，再點「結束日」，就會選到這之間的每一天（可跨月）。'}
                        {pick.start && !pick.end && `開始日 ${pick.start}。再點一天當結束日；只要一天的話，直接按右邊的按鈕。`}
                        {pick.start && pick.end && `已選 ${pick.start} ～ ${pick.end}，共 ${pickDates.length} 天。`}
                    </span>
                    {pick.start && (
                        <>
                            <button onClick={() => setModal({ type: 'range', dates: pickDates })} data-testid="pick-create" className={MODAL_PRIMARY_BTN}>為這 {pickDates.length} 天新增賽事</button>
                            <button onClick={() => setPick({ start: null, end: null })} className={MODAL_GHOST_BTN}>清除選取</button>
                        </>
                    )}
                </div>
            )}

            {/* 工具列 */}
            <div className="mb-3 flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                    <button onClick={() => shiftMonth(-1)} aria-label="上個月" data-testid="prev-month" className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">‹</button>
                    <Dropdown value={ym.y} onChange={(e) => setYm((p) => ({ ...p, y: Number(e.target.value) }))} data-testid="year-select" className={`${INPUT} !w-auto !py-1.5`}>
                        {[2025, 2026, 2027, 2028, 2029].map((y) => <option key={y} value={y}>{y} 年</option>)}
                    </Dropdown>
                    <Dropdown value={ym.m} onChange={(e) => setYm((p) => ({ ...p, m: Number(e.target.value) }))} data-testid="month-select" className={`${INPUT} !w-auto !py-1.5`}>
                        {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1} 月</option>)}
                    </Dropdown>
                    <button onClick={() => shiftMonth(1)} aria-label="下個月" data-testid="next-month" className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">›</button>
                    <button onClick={() => setYm({ y: Number(today.slice(0, 4)), m: Number(today.slice(5, 7)) })} className="rounded-lg bg-cyan-50 px-3 py-1.5 text-sm font-bold text-cyan-700 hover:bg-cyan-100 dark:bg-cyan-500/20 dark:text-cyan-200 dark:hover:bg-cyan-500/30">今天</button>
                </div>
                <div className="flex w-52 rounded-lg bg-slate-100 p-1 dark:bg-slate-900/60">
                    <button onClick={() => setLevelTab('major')} className={tabBtn(levelTab === 'major')}>一軍</button>
                    <button onClick={() => setLevelTab('minor')} className={tabBtn(levelTab === 'minor')}>二軍</button>
                </div>
                <div className="flex w-64 rounded-lg bg-slate-100 p-1 dark:bg-slate-900/60">
                    <button onClick={() => setStageTab('all')} className={tabBtn(stageTab === 'all')}>全部</button>
                    <button onClick={() => setStageTab('regular_season')} className={tabBtn(stageTab === 'regular_season')}>例行賽</button>
                    <button onClick={() => setStageTab('spring_training')} className={tabBtn(stageTab === 'spring_training', 'green')}>春訓</button>
                </div>
                <span className="text-sm text-slate-500 dark:text-slate-400">{ym.y} 年 {ym.m} 月共 <b data-testid="month-count" className="text-slate-900 dark:text-white">{monthCount}</b> 場{loading ? '（載入中…）' : ''}</span>
            </div>

            {/* 月曆 */}
            <div data-testid="calendar" className="overflow-x-auto rounded-2xl border border-slate-200 bg-white/90 dark:border-slate-700 dark:bg-slate-900/70">
                <div className="min-w-[860px]">
                    <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60">
                        {WEEKDAYS.map((w, i) => (
                            <div key={w} data-testid="weekday" className={`px-2 py-2 text-center text-xs font-black tracking-widest ${i >= 5 ? 'text-rose-500 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>{w}</div>
                        ))}
                    </div>
                    <div className="grid grid-cols-7">
                        {grid.map((cell, idx) => {
                            const list = byDate[cell.date] || [];
                            const isToday = cell.date === today;
                            const rest = restDayInfo(cell.date); // 台灣行事曆的休息日（週末、國定假日、補假）
                            return (
                                <div
                                    key={cell.date}
                                    data-testid="day-cell"
                                    data-date={cell.date}
                                    onClick={() => clickDay(cell.date)}
                                    className={`group relative min-h-[112px] border-b border-r border-slate-100 p-1.5 dark:border-slate-800 ${pickMode || selMode ? 'cursor-pointer' : ''} ${inPick(cell.date) ? 'bg-cyan-100 ring-2 ring-inset ring-cyan-400 dark:bg-cyan-500/20' : cell.inMonth ? '' : 'bg-slate-50/70 dark:bg-slate-950/40'} ${idx % 7 === 6 ? 'border-r-0' : ''}`}
                                >
                                    <div className="mb-1 flex items-center justify-between">
                                        <span className="flex min-w-0 items-center gap-1">
                                            <span
                                                data-testid="day-number"
                                                data-rest={rest.rest ? '1' : '0'}
                                                title={rest.name || (rest.rest ? '休息日' : undefined)}
                                                className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-bold ${isToday ? 'bg-cyan-500 text-slate-950' : rest.rest ? (cell.inMonth ? 'text-red-600 dark:text-red-400' : 'text-red-300 dark:text-red-900') : cell.inMonth ? 'text-slate-700 dark:text-slate-200' : 'text-slate-300 dark:text-slate-600'}`}
                                            >
                                                {Number(cell.date.slice(8))}
                                            </span>
                                            {rest.name && <span data-testid="holiday-name" className={`truncate text-[10px] font-bold ${cell.inMonth ? 'text-red-500 dark:text-red-400' : 'text-red-300 dark:text-red-900'}`}>{rest.name}</span>}
                                        </span>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); if (!pickMode && !selMode) setModal({ type: 'add', date: cell.date }); }}
                                            aria-label={`在 ${cell.date} 新增賽事`}
                                            data-testid="add-on-day"
                                            className="rounded-md px-1.5 text-sm font-bold text-cyan-600 opacity-40 transition-opacity hover:bg-cyan-50 hover:opacity-100 group-hover:opacity-100 dark:text-cyan-400 dark:hover:bg-cyan-500/20"
                                        >＋</button>
                                    </div>
                                    <div className="space-y-1">
                                        {list.map((g) => (
                                            <button
                                                key={g.uuid}
                                                onClick={(e) => { if (pickMode) return; e.stopPropagation(); if (selMode) toggleSel(g); else setModal({ type: 'edit', game: g }); }}
                                                data-selected={selMode && sel.has(g.uuid) ? '1' : '0'}
                                                data-testid="game-chip"
                                                data-uuid={g.uuid}
                                                title={`#${g.game_no} ${g.away} @ ${g.home}${g.stadium ? `（${g.stadium}）` : ''}`}
                                                className={`flex w-full flex-col gap-0.5 rounded-md border px-1.5 py-1 text-left text-[11px] leading-tight transition-colors ${selMode && sel.has(g.uuid) ? 'ring-2 ring-cyan-400 ring-offset-1 dark:ring-offset-slate-900' : ''} ${g.is_postponed
                                                    ? 'border-red-200 bg-red-50/70 opacity-70 hover:bg-red-100 dark:border-red-500/30 dark:bg-red-900/20 dark:hover:bg-red-900/40'
                                                    : 'border-slate-200 bg-slate-50 hover:bg-cyan-50 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-700'}`}
                                            >
                                                {/* 第一行：賽事編號、時間、延／補標記；第二行：對戰 */}
                                                <span className="flex w-full items-center gap-1">
                                                    {selMode && <span aria-hidden className={`shrink-0 text-[12px] leading-none ${sel.has(g.uuid) ? 'text-cyan-500' : 'text-slate-400'}`}>{sel.has(g.uuid) ? '☑' : '☐'}</span>}
                                                    <span data-testid="game-no" className="shrink-0 rounded bg-slate-200 px-1 font-mono text-[10px] font-bold text-slate-600 dark:bg-slate-700 dark:text-slate-200">#{g.game_no}</span>
                                                    <span className="min-w-0 flex-1 truncate font-mono text-slate-400">{timeOf(g)}</span>
                                                    {g.is_postponed && <span className="shrink-0 rounded bg-red-500 px-1 text-[10px] font-bold text-white">延</span>}
                                                    {isMakeup(g) && <span className="shrink-0 rounded bg-amber-500 px-1 text-[10px] font-bold text-slate-950">補</span>}
                                                </span>
                                                <span className={`w-full truncate font-bold ${g.is_postponed ? 'line-through' : ''}`}>
                                                    <span className={TEAM_COLOR[g.away]}>{TEAM_SHORT[g.away] || g.away}</span>
                                                    <span className="px-0.5 text-slate-400">@</span>
                                                    <span className={TEAM_COLOR[g.home]}>{TEAM_SHORT[g.home] || g.home}</span>
                                                </span>
                                                {g.stadium && <span data-testid="game-stadium" className="w-full truncate text-[10px] text-slate-500 dark:text-slate-400">📍{g.stadium}</span>}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">紅色日期＝台灣休息日（週末、國定假日、補假）。#數字＝賽事編號、📍＝地點、延＝延賽、補＝補賽（在延賽的編輯視窗新增，或按「＋」新增時勾「這是補賽」）。點賽事可編輯；所有年度的賽事都存在 cpbl_schedule 這張表。</p>

            {modal?.type === 'edit' && (
                <EditModal key={modal.game.uuid} game={modal.game} onClose={() => setModal(null)} onSaved={(msg, tone) => { setModal(null); notify(msg, tone); load(); }} />
            )}
            {modal?.type === 'bulk' && (
                <BulkEditModal games={[...sel.values()]} onClose={() => setModal(null)} onSaved={(msg) => { setModal(null); setSel(new Map()); notify(msg); load(); }} />
            )}
            {modal?.type === 'range' && (
                <RangeModal dates={modal.dates} defaults={{ major: levelTab === 'major', stage: stageTab === 'spring_training' ? 'spring_training' : 'regular_season' }} onClose={() => setModal(null)} onSaved={(n) => { setModal(null); setPick({ start: null, end: null }); notify(`已新增 ${n} 場賽事`); load(); }} />
            )}
            {modal?.type === 'add' && (
                <AddModal date={modal.date} defaults={{ major: levelTab === 'major', stage: stageTab === 'spring_training' ? 'spring_training' : 'regular_season' }} onClose={() => setModal(null)} onSaved={(msg) => { setModal(null); notify(msg); load(); }} />
            )}
        </div>
    );
}

// ── 欄位小元件 ──────────────────────────────────────────────
function Field({ label, children, className = '' }) {
    return <div className={className}><label className={LABEL}>{label}</label>{children}</div>;
}

function TeamSelect({ value, onChange, testid, disabled = false }) {
    return (
        <Dropdown value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} data-testid={testid} className={`${INPUT} disabled:opacity-60`}>
            <option value="">選擇球隊</option>
            {TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}
        </Dropdown>
    );
}

// ── 編輯賽事（含延賽、補賽、刪除）────────────────────────────
function EditModal({ game, onClose, onSaved }) {
    const [form, setForm] = useState({
        game_no: game.game_no, date: game.date, time: timeOf(game), away: game.away, home: game.home,
        stadium: game.stadium || '', major_game: isMajor(game), stage: game.stage || 'regular_season',
        is_postponed: !!game.is_postponed, remark: game.remark || '',
    });
    const [makeup, setMakeup] = useState({ date: '', time: timeOf(game) || '18:35', stadium: '' });
    const [related, setRelated] = useState([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));

    useEffect(() => {
        let cancelled = false;
        fetch(`/api/admin/cpbl-schedule?related=${game.uuid}`).then((r) => r.json())
            .then((d) => { if (!cancelled && d.success) setRelated((d.data || []).filter((x) => x.uuid !== game.uuid)); })
            .catch(() => { });
        return () => { cancelled = true; };
    }, [game.uuid]);

    const activeMakeup = related.find((x) => !x.is_postponed && x.date !== game.date) || related.find((x) => !x.is_postponed);
    const wantsMakeup = form.is_postponed && !activeMakeup && makeup.date;

    const call = async (method, body, url = '/api/admin/cpbl-schedule') => {
        setBusy(true); setError('');
        try {
            const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
            const data = await res.json();
            if (!data.success) { setError(data.error || '操作失敗'); return null; }
            return data;
        } catch { setError('操作失敗，請稍後再試'); return null; } finally { setBusy(false); }
    };

    const save = async () => {
        const payload = { uuid: game.uuid, updates: { ...form, game_no: Number(form.game_no) } };
        if (wantsMakeup) payload.reschedule = { date: makeup.date, time: makeup.time, stadium: makeup.stadium };
        const data = await call('PUT', payload);
        if (data) onSaved(data.warning || (data.newGame ? `已儲存，並新增補賽 ${data.newGame.date}` : '已儲存'), data.warning ? 'err' : 'ok');
    };

    const remove = async () => {
        if (!window.confirm(`確定要刪除 #${game.game_no}（${game.away} @ ${game.home}，${game.date}）嗎？`)) return;
        const data = await call('DELETE', null, `/api/admin/cpbl-schedule?uuid=${game.uuid}`);
        if (data) onSaved('已刪除賽事');
    };

    return (
        <ModalShell
            isOpen
            onClose={onClose}
            title={`編輯 #${game.game_no}　${game.away} @ ${game.home}`}
            subtitle={`${game.date}　${isMajor(game) ? '一軍' : '二軍'}　${isSpring(game) ? '春訓' : '例行賽'}`}
            maxWidth="max-w-xl"
            footer={(
                <div className="flex items-center justify-between gap-2">
                    <button onClick={remove} disabled={busy} data-testid="delete-game" className="rounded-xl px-3 py-2 text-sm font-bold text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-900/30">刪除</button>
                    <div className="flex gap-2">
                        <button onClick={onClose} className={MODAL_GHOST_BTN}>取消</button>
                        <button onClick={save} disabled={busy} data-testid="save-game" className={MODAL_PRIMARY_BTN}>{busy ? '處理中…' : '儲存'}</button>
                    </div>
                </div>
            )}
        >
            <div data-testid="edit-modal" className="space-y-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <Field label="場次" className="col-span-2 sm:col-span-1"><input type="number" min="1" value={form.game_no} onChange={(e) => set('game_no', e.target.value)} className={INPUT} /></Field>
                    <Field label="日期"><input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} className={INPUT} /></Field>
                    <Field label="時間"><input type="time" value={form.time} onChange={(e) => set('time', e.target.value)} className={INPUT} /></Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Field label="客隊"><TeamSelect value={form.away} onChange={(v) => set('away', v)} /></Field>
                    <Field label="主隊"><TeamSelect value={form.home} onChange={(v) => set('home', v)} /></Field>
                </div>
                <Field label="球場"><input type="text" value={form.stadium} onChange={(e) => set('stadium', e.target.value)} placeholder="例如：台北大巨蛋" className={INPUT} /></Field>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <label className="flex items-center gap-2 text-sm font-bold text-cyan-700 dark:text-cyan-300"><input type="checkbox" checked={form.major_game} onChange={(e) => set('major_game', e.target.checked)} className="h-4 w-4" />一軍</label>
                    <Dropdown value={form.stage} onChange={(e) => set('stage', e.target.value)} className={`${INPUT} !w-auto !py-1.5`}>
                        <option value="regular_season">例行賽</option>
                        <option value="spring_training">春訓</option>
                    </Dropdown>
                    <label className="flex items-center gap-2 text-sm font-bold text-red-600 dark:text-red-400"><input type="checkbox" checked={form.is_postponed} onChange={(e) => set('is_postponed', e.target.checked)} data-testid="postponed-checkbox" className="h-4 w-4" />延賽</label>
                </div>

                {form.is_postponed && (
                    <div data-testid="makeup-section" className="space-y-3 rounded-xl border border-amber-300/60 bg-amber-50/60 p-3 dark:border-amber-500/30 dark:bg-amber-900/10">
                        <p className="text-xs font-bold tracking-wide text-amber-700 dark:text-amber-300">補賽</p>
                        {activeMakeup ? (
                            <p data-testid="makeup-existing" className="text-sm text-slate-700 dark:text-slate-200">
                                已有補賽：<b>{activeMakeup.date} {timeOf(activeMakeup)}</b>{activeMakeup.stadium ? `（${activeMakeup.stadium}）` : ''}。要改期請到月曆點那場補賽去編輯。
                            </p>
                        ) : (
                            <>
                                <p className="text-xs text-slate-500 dark:text-slate-400">補賽日期還沒定可以先留空，只儲存延賽；之後再回來這裡新增補賽。補賽會沿用同樣的場次編號、隊伍、一軍／二軍與階段。</p>
                                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                                    <Field label="補賽日期" className="col-span-2 sm:col-span-1"><input type="date" value={makeup.date} onChange={(e) => setMakeup((p) => ({ ...p, date: e.target.value }))} data-testid="makeup-date" className={INPUT} /></Field>
                                    <Field label="時間"><input type="time" value={makeup.time} onChange={(e) => setMakeup((p) => ({ ...p, time: e.target.value }))} data-testid="makeup-time" className={INPUT} /></Field>
                                    <Field label="球場（選填）"><input type="text" value={makeup.stadium} onChange={(e) => setMakeup((p) => ({ ...p, stadium: e.target.value }))} className={INPUT} /></Field>
                                </div>
                            </>
                        )}
                    </div>
                )}

                <Field label="備註（選填）"><input type="text" value={form.remark} onChange={(e) => set('remark', e.target.value)} placeholder="例如：雨天延賽" className={INPUT} /></Field>
                {error && <p data-testid="modal-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</p>}
            </div>
        </ModalShell>
    );
}

// ── 在月曆上選好連續幾天後，一次新增 ─────────────────────────
const WD = ['日', '一', '二', '三', '四', '五', '六'];
function RangeModal({ dates, defaults, onClose, onSaved }) {
    const [form, setForm] = useState({ time: '18:35', away: '', home: '', stadium: '', major_game: defaults.major, stage: defaults.stage, startNo: '', step: '3' });
    const [used, setUsed] = useState(() => new Set()); // 該年度該軍別該階段已用過的場次編號
    const [manual, setManual] = useState(false); // 逐場手動輸入編號
    const [manualNos, setManualNos] = useState({}); // { 日期: 編號 }
    const [skip, setSkip] = useState(() => new Set()); // 這幾天裡不要新增的日期
    const [times, setTimes] = useState({}); // { 日期: 'HH:mm' } 逐天調整過的開賽時間；沒調整的用上面的統一時間
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
    const chosen = dates.filter((d) => !skip.has(d));
    const years = [...new Set(chosen.map((d) => d.slice(0, 4)))];

    // 起始場次編號：該年度、該軍別、該階段的下一號（跨年度時以第一年為準）
    useEffect(() => {
        const year = dates[0].slice(0, 4);
        let cancelled = false;
        fetch(`/api/admin/cpbl-schedule?next_no=1&year=${year}&major=${form.major_game}&stage=${form.stage}`).then((r) => r.json())
            .then((d) => { if (!cancelled && d.success) { set('startNo', d.next_no); setUsed(new Set(d.used || [])); } }).catch(() => { });
        return () => { cancelled = true; };
    }, [form.major_game, form.stage, dates[0]]);

    // 每一天的場次編號：自動 = 起始編號 + 第幾場 × 每場加幾；手動 = 使用者自己填的（沒填的用自動值）
    // 第一場用「起始編號」，之後每場加「每場加幾」；遇到已經用過的編號就繼續往後跳，不會跟既有賽事重號
    const autoSeq = (() => {
        const st = Math.max(1, Number(form.step) || 1);
        const out = [];
        let n = Number(form.startNo);
        for (let i = 0; i < chosen.length; i++) {
            if (i > 0) { n += st; while (used.has(n)) n += st; }
            out.push(n);
        }
        return out;
    })();
    const autoNo = (idx) => autoSeq[idx];
    const noOf = (d) => {
        const idx = chosen.indexOf(d);
        const typed = manualNos[d];
        return manual && typed !== undefined && typed !== '' ? Number(typed) : autoNo(idx);
    };
    const switchManual = (on) => {
        if (on) setManualNos(Object.fromEntries(chosen.map((d, i) => [d, String(autoNo(i))]))); // 先帶入目前的自動編號再讓你改
        setManual(on);
    };

    const timeFor = (d) => times[d] ?? form.time;
    const overridden = Object.keys(times).filter((d) => times[d] !== form.time && dates.includes(d));
    const toggle = (d) => setSkip((prev) => { const n = new Set(prev); n.has(d) ? n.delete(d) : n.add(d); return n; });

    const save = async () => {
        setError('');
        if (!form.away || !form.home) { setError('請選擇客隊與主隊'); return; }
        if (form.away === form.home) { setError('主隊與客隊不能是同一隊'); return; }
        if (chosen.length === 0) { setError('至少要保留一天'); return; }
        if (!form.startNo) { setError('請填起始場次編號'); return; }
        if (chosen.some((d) => !/^\d{2}:\d{2}$/.test(timeFor(d) || ''))) { setError('每一天都要有開賽時間'); return; }
        if (!manual && (!Number.isInteger(Number(form.step)) || Number(form.step) < 1)) { setError('「每場加幾」要是 1 以上的整數'); return; }
        const nos = chosen.map((d) => noOf(d));
        if (nos.some((n) => !Number.isInteger(n) || n < 1)) { setError('場次編號必須是 1 以上的整數'); return; }
        if (new Set(nos).size !== nos.length) { setError('場次編號有重複，請修改'); return; }
        setBusy(true);
        try {
            const schedules = chosen.map((d, i) => ({ date: d, time: timeFor(d), away: form.away, home: form.home, stadium: form.stadium, major_game: form.major_game, stage: form.stage, game_no: nos[i] }));
            const res = await fetch('/api/admin/cpbl-schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ schedules }) });
            const data = await res.json();
            if (data.success) onSaved(data.count); else setError(data.error || '新增失敗');
        } catch { setError('新增失敗，請稍後再試'); } finally { setBusy(false); }
    };

    return (
        <ModalShell isOpen onClose={onClose} title={`批次新增 ${dates.length} 天`} subtitle={`${dates[0]} ～ ${dates[dates.length - 1]}`} maxWidth="max-w-xl"
            footer={<div className="flex justify-end gap-2"><button onClick={onClose} className={MODAL_GHOST_BTN}>取消</button><button onClick={save} disabled={busy} data-testid="range-save" className={MODAL_PRIMARY_BTN}>{busy ? '處理中…' : `新增 ${chosen.length} 場`}</button></div>}>
            <div data-testid="range-modal" className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                    <Field label="客隊"><TeamSelect value={form.away} onChange={(v) => set('away', v)} testid="range-away" /></Field>
                    <Field label="主隊"><TeamSelect value={form.home} onChange={(v) => set('home', v)} testid="range-home" /></Field>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Field label="統一開賽時間"><input type="time" value={form.time} onChange={(e) => set('time', e.target.value)} data-testid="range-time" className={INPUT} /></Field>
                    <Field label="起始場次編號"><input type="number" min="1" value={form.startNo} onChange={(e) => set('startNo', e.target.value)} data-testid="range-start-no" className={INPUT} /></Field>
                    <Field label="每場加幾（例如 +2）"><input type="number" min="1" value={form.step} onChange={(e) => set('step', e.target.value)} disabled={manual} data-testid="range-step" className={`${INPUT} disabled:opacity-50`} /></Field>
                    <Field label="球場"><input type="text" value={form.stadium} onChange={(e) => set('stadium', e.target.value)} placeholder="例如：台北大巨蛋" data-testid="range-stadium" className={INPUT} /></Field>
                </div>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <label className="flex items-center gap-2 text-sm font-bold text-cyan-700 dark:text-cyan-300"><input type="checkbox" checked={form.major_game} onChange={(e) => set('major_game', e.target.checked)} className="h-4 w-4" />一軍</label>
                    <Dropdown value={form.stage} onChange={(e) => set('stage', e.target.value)} className={`${INPUT} !w-auto !py-1.5`}>
                        <option value="regular_season">例行賽</option>
                        <option value="spring_training">春訓</option>
                    </Dropdown>
                </div>
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200">
                    <input type="checkbox" checked={manual} onChange={(e) => switchManual(e.target.checked)} data-testid="range-manual" className="h-4 w-4" />
                    逐場手動輸入場次編號（不用上面的「起始編號＋每場加幾」）
                </label>
                <div>
                    <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                        <p className={`${LABEL} !mb-0`}>要新增的日期（取消勾選的那天會跳過；每天的開賽時間可以各自調整）</p>
                        {overridden.length > 0 && <button type="button" onClick={() => setTimes({})} data-testid="range-reset-times" className="text-xs font-bold text-cyan-600 underline dark:text-cyan-400">全部改回統一時間</button>}
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {dates.map((d) => {
                            const idx = chosen.indexOf(d);
                            const wk = new Date(`${d}T00:00:00Z`).getUTCDay();
                            return (
                                <label key={d} data-testid="range-date" className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm ${skip.has(d) ? 'border-slate-200 text-slate-400 line-through dark:border-slate-700' : 'border-cyan-300 bg-cyan-50 text-slate-800 dark:border-cyan-500/40 dark:bg-cyan-900/20 dark:text-slate-100'}`}>
                                    <input type="checkbox" checked={!skip.has(d)} onChange={() => toggle(d)} className="h-4 w-4" />
                                    <span className="flex-1 whitespace-nowrap">{d.slice(5).replace('-', '/')}（{WD[wk]}）</span>
                                    <input type="time" value={timeFor(d)} onChange={(e) => setTimes((p) => ({ ...p, [d]: e.target.value }))} onClick={(e) => e.stopPropagation()} disabled={skip.has(d)} data-testid="range-time-input" className={`w-28 rounded border bg-white px-1.5 py-1 font-mono text-xs dark:bg-slate-800 ${timeFor(d) !== form.time ? 'border-cyan-500 ring-1 ring-cyan-400' : 'border-slate-300 dark:border-slate-600'}`} />
                                    {idx >= 0 && form.startNo && (manual
                                        ? <input type="number" min="1" value={manualNos[d] ?? ''} onChange={(e) => setManualNos((p) => ({ ...p, [d]: e.target.value }))} onClick={(e) => e.stopPropagation()} data-testid="range-no-input" className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono text-sm dark:border-slate-600 dark:bg-slate-800" />
                                        : <span data-testid="range-no" className="font-mono text-xs text-slate-500">#{noOf(d)}</span>)}
                                </label>
                            );
                        })}
                    </div>
                </div>
                {years.length > 1 && <p className="text-xs text-amber-700 dark:text-amber-300">這段日期跨年度，場次編號是依第一年的下一號往下接；跨年度的賽事會分別寫進不同的資料表。</p>}
                {error && <p data-testid="modal-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</p>}
            </div>
        </ModalShell>
    );
}

// ── 批次修改選取的賽事（對戰組合、開賽時間、球場）────────────────
function BulkEditModal({ games, onClose, onSaved }) {
    const [f, setF] = useState({ away: '', home: '', swap: false, time: '', stadium: '', clearStadium: false });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [blocked, setBlocked] = useState([]);
    const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
    const sorted = [...games].sort((a, b) => a.date.localeCompare(b.date) || a.game_no - b.game_no);

    const summary = [
        f.swap && '主客互換',
        !f.swap && f.away && `客隊 → ${f.away}`,
        !f.swap && f.home && `主隊 → ${f.home}`,
        f.time && `開賽時間 → ${f.time}`,
        f.stadium && `球場 → ${f.stadium}`,
        f.clearStadium && '清空球場',
    ].filter(Boolean);

    const save = async () => {
        setError(''); setBlocked([]);
        if (summary.length === 0) { setError('請至少設定一個要修改的項目（沒填的項目不會變動）'); return; }
        setBusy(true);
        try {
            const updates = { swap: f.swap || undefined, away: f.away || undefined, home: f.home || undefined, time: f.time || undefined, stadium: f.stadium || undefined, clear_stadium: f.clearStadium || undefined };
            const res = await fetch('/api/admin/cpbl-schedule/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'update', uuids: games.map((g) => g.uuid), updates }) });
            const data = await res.json();
            if (data.success) onSaved(data.message || `已修改 ${data.count} 場賽事`);
            else { setError(data.error || '修改失敗'); setBlocked(data.blocked || []); }
        } catch { setError('修改失敗，請稍後再試'); } finally { setBusy(false); }
    };

    return (
        <ModalShell isOpen onClose={onClose} title={`批次修改 ${games.length} 場賽事`} subtitle="沒填的項目不會變動；每一場保留自己的日期與場次編號" maxWidth="max-w-xl"
            footer={<div className="flex justify-end gap-2"><button onClick={onClose} className={MODAL_GHOST_BTN}>取消</button><button onClick={save} disabled={busy} data-testid="bulk-save" className={MODAL_PRIMARY_BTN}>{busy ? '處理中…' : `套用到 ${games.length} 場`}</button></div>}>
            <div data-testid="bulk-modal" className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                    <Field label="客隊（不選＝不變更）"><Dropdown value={f.away} onChange={(e) => set('away', e.target.value)} disabled={f.swap} data-testid="bulk-away" className={`${INPUT} disabled:opacity-50`}><option value="">不變更</option>{TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}</Dropdown></Field>
                    <Field label="主隊（不選＝不變更）"><Dropdown value={f.home} onChange={(e) => set('home', e.target.value)} disabled={f.swap} data-testid="bulk-home" className={`${INPUT} disabled:opacity-50`}><option value="">不變更</option>{TEAMS.map((t) => <option key={t} value={t}>{t}</option>)}</Dropdown></Field>
                </div>
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200"><input type="checkbox" checked={f.swap} onChange={(e) => setF((p) => ({ ...p, swap: e.target.checked, away: '', home: '' }))} data-testid="bulk-swap" className="h-4 w-4" />主客互換（每一場的主隊和客隊對調）</label>
                <div className="grid grid-cols-2 gap-3">
                    <Field label="開賽時間（空白＝不變更）"><input type="time" value={f.time} onChange={(e) => set('time', e.target.value)} data-testid="bulk-time" className={INPUT} /></Field>
                    <Field label="球場（空白＝不變更）"><input type="text" value={f.stadium} onChange={(e) => setF((p) => ({ ...p, stadium: e.target.value, clearStadium: e.target.value ? false : p.clearStadium }))} disabled={f.clearStadium} placeholder="例如：台北大巨蛋" data-testid="bulk-stadium" className={`${INPUT} disabled:opacity-50`} /></Field>
                </div>
                <label className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-200"><input type="checkbox" checked={f.clearStadium} onChange={(e) => setF((p) => ({ ...p, clearStadium: e.target.checked, stadium: e.target.checked ? '' : p.stadium }))} data-testid="bulk-clear-stadium" className="h-4 w-4" />清空球場</label>
                <div className="rounded-xl bg-slate-100 p-3 text-sm dark:bg-white/5">
                    <p className="font-bold text-slate-700 dark:text-slate-200">{summary.length ? `將修改：${summary.join('、')}` : '還沒有設定要修改的項目'}</p>
                    <ul data-testid="bulk-list" className="mt-2 max-h-40 space-y-0.5 overflow-y-auto text-xs text-slate-500 dark:text-slate-400">
                        {sorted.map((g) => <li key={g.uuid}>{g.date.slice(5).replace('-', '/')}　#{g.game_no}　{g.away} @ {g.home}　{timeOf(g)}{g.stadium ? `　📍${g.stadium}` : ''}</li>)}
                    </ul>
                </div>
                {error && <div data-testid="modal-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300"><p>{error}</p>{blocked.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{blocked.slice(0, 8).map((b) => <li key={b}>{b}</li>)}{blocked.length > 8 && <li>…還有 {blocked.length - 8} 場</li>}</ul>}</div>}
            </div>
        </ModalShell>
    );
}

// ── 新增單場賽事 ─────────────────────────────────────────────
function AddModal({ date, defaults, onClose, onSaved }) {
    const [form, setForm] = useState({ date, time: '18:35', away: '', home: '', stadium: '', major_game: defaults.major, stage: defaults.stage, game_no: '', is_makeup: false, original_schedule_uuid: '' });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [openPostponed, setOpenPostponed] = useState([]); // 還沒有補賽的延賽
    const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
    const year = form.date.slice(0, 4);
    const linked = form.is_makeup && form.original_schedule_uuid; // 連結了原延賽：場次、隊伍、軍別、階段由原賽事決定

    // 場次編號自動帶「該年度、該軍別、該階段」的下一個號碼（補賽的場次要沿用原賽事，不自動帶）
    useEffect(() => {
        if (!/^\d{4}$/.test(year) || form.is_makeup) return;
        let cancelled = false;
        fetch(`/api/admin/cpbl-schedule?next_no=1&year=${year}&major=${form.major_game}&stage=${form.stage}`).then((r) => r.json())
            .then((d) => { if (!cancelled && d.success) set('game_no', d.next_no); }).catch(() => { });
        return () => { cancelled = true; };
    }, [year, form.major_game, form.stage, form.is_makeup]);

    // 勾「補賽」後，列出該年度還沒補的延賽讓你選
    useEffect(() => {
        if (!form.is_makeup || !/^\d{4}$/.test(year)) return;
        let cancelled = false;
        fetch(`/api/admin/cpbl-schedule?open_postponed=1&year=${year}`).then((r) => r.json())
            .then((d) => { if (!cancelled && d.success) setOpenPostponed(d.data || []); }).catch(() => { });
        return () => { cancelled = true; };
    }, [form.is_makeup, year]);

    const toggleMakeup = (on) => setForm((p) => ({ ...p, is_makeup: on, original_schedule_uuid: '', game_no: on ? '' : p.game_no }));
    const pickOriginal = (uuid) => {
        const o = openPostponed.find((x) => x.uuid === uuid);
        if (!o) { set('original_schedule_uuid', ''); return; }
        setForm((p) => ({ ...p, original_schedule_uuid: uuid, game_no: o.game_no, away: o.away, home: o.home, major_game: o.major_game !== false, stage: o.stage || 'regular_season', stadium: p.stadium || o.stadium || '' }));
    };

    const save = async () => {
        setBusy(true); setError('');
        try {
            const res = await fetch('/api/admin/cpbl-schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ schedules: [{ ...form, game_no: Number(form.game_no), original_schedule_uuid: form.original_schedule_uuid || null }] }) });
            const data = await res.json();
            if (data.success) onSaved(`已新增 ${form.date} 的${form.is_makeup ? '補賽' : '賽事'}`); else setError(data.error || '新增失敗');
        } catch { setError('新增失敗，請稍後再試'); } finally { setBusy(false); }
    };

    return (
        <ModalShell isOpen onClose={onClose} title="新增賽事" subtitle={form.date} maxWidth="max-w-xl"
            footer={<div className="flex justify-end gap-2"><button onClick={onClose} className={MODAL_GHOST_BTN}>取消</button><button onClick={save} disabled={busy} data-testid="save-new-game" className={MODAL_PRIMARY_BTN}>{busy ? '處理中…' : '新增'}</button></div>}>
            <div data-testid="add-modal" className="space-y-4">
                <div className="space-y-2 rounded-xl border border-amber-300/60 bg-amber-50/60 p-3 dark:border-amber-500/30 dark:bg-amber-900/10">
                    <label className="flex items-center gap-2 text-sm font-bold text-amber-800 dark:text-amber-300">
                        <input type="checkbox" checked={form.is_makeup} onChange={(e) => toggleMakeup(e.target.checked)} data-testid="add-is-makeup" className="h-4 w-4" />
                        這是補賽（月曆上會標示 <span className="rounded bg-amber-500 px-1 text-[10px] text-slate-950">補</span>）
                    </label>
                    {form.is_makeup && (
                        <div className="space-y-1">
                            <Dropdown value={form.original_schedule_uuid} onChange={(e) => pickOriginal(e.target.value)} data-testid="add-original" className={INPUT}>
                                <option value="">不連結延賽，自己輸入場次與隊伍</option>
                                {openPostponed.map((o) => <option key={o.uuid} value={o.uuid}>{o.date.slice(5).replace('-', '/')} 延賽　#{o.game_no}　{o.away} @ {o.home}{o.major_game === false ? '（二軍）' : ''}</option>)}
                            </Dropdown>
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                {openPostponed.length === 0 ? `${year} 年目前沒有「還沒補賽的延賽」。` : `${year} 年還有 ${openPostponed.length} 場延賽沒補。`}
                                選一場延賽會自動帶入它的場次、隊伍、軍別與階段（不能改）；不連結的話，要自己填場次與隊伍。
                            </p>
                        </div>
                    )}
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <Field label="日期" className="col-span-2 sm:col-span-1"><input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} data-testid="add-date" className={INPUT} /></Field>
                    <Field label="時間"><input type="time" value={form.time} onChange={(e) => set('time', e.target.value)} className={INPUT} /></Field>
                    <Field label="場次"><input type="number" min="1" value={form.game_no} disabled={!!linked} onChange={(e) => set('game_no', e.target.value)} data-testid="add-game-no" className={`${INPUT} disabled:opacity-60`} /></Field>
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <Field label="客隊"><TeamSelect value={form.away} disabled={!!linked} onChange={(v) => set('away', v)} testid="add-away" /></Field>
                    <Field label="主隊"><TeamSelect value={form.home} disabled={!!linked} onChange={(v) => set('home', v)} testid="add-home" /></Field>
                </div>
                <Field label="球場"><input type="text" value={form.stadium} onChange={(e) => set('stadium', e.target.value)} placeholder="例如：台北大巨蛋" className={INPUT} /></Field>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <label className="flex items-center gap-2 text-sm font-bold text-cyan-700 dark:text-cyan-300"><input type="checkbox" checked={form.major_game} disabled={!!linked} onChange={(e) => set('major_game', e.target.checked)} className="h-4 w-4" />一軍</label>
                    <Dropdown value={form.stage} disabled={!!linked} onChange={(e) => set('stage', e.target.value)} className={`${INPUT} !w-auto !py-1.5 disabled:opacity-60`}>
                        <option value="regular_season">例行賽</option>
                        <option value="spring_training">春訓</option>
                    </Dropdown>
                </div>
                {error && <p data-testid="modal-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">{error}</p>}
            </div>
        </ModalShell>
    );
}

// ── 批次新增系列賽 ───────────────────────────────────────────
function BatchPanel({ onDone, onError }) {
    const [config, setConfig] = useState({ startDate: '', startGameNo: '', step: 3, count: 3, time: '18:35', homeTeam: '', awayTeam: '', stadium: '', majorGame: true, stage: 'regular_season' });
    const [games, setGames] = useState([]);
    const [usedNos, setUsedNos] = useState(() => new Set());
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState('');
    const setC = (k, v) => setConfig((p) => ({ ...p, [k]: v }));

    // 開始日期、軍別、階段改變時，帶入下一個場次編號
    useEffect(() => {
        const year = config.startDate.slice(0, 4);
        if (!/^\d{4}$/.test(year)) return;
        let cancelled = false;
        fetch(`/api/admin/cpbl-schedule?next_no=1&year=${year}&major=${config.majorGame}&stage=${config.stage}`).then((r) => r.json())
            .then((d) => { if (!cancelled && d.success) { setC('startGameNo', d.next_no); setUsedNos(new Set(d.used || [])); } }).catch(() => { });
        return () => { cancelled = true; };
    }, [config.startDate.slice(0, 4), config.majorGame, config.stage]);

    const generate = (e) => {
        e.preventDefault();
        setMsg('');
        if (!config.startDate || !config.startGameNo || !config.count || !config.homeTeam || !config.awayTeam) { setMsg('請填寫所有必填的欄位'); return; }
        if (config.homeTeam === config.awayTeam) { setMsg('主隊與客隊不能是同一隊'); return; }
        const start = Date.UTC(Number(config.startDate.slice(0, 4)), Number(config.startDate.slice(5, 7)) - 1, Number(config.startDate.slice(8, 10)));
        const st = Math.max(1, Number(config.step) || 1);
        let no = Number(config.startGameNo);
        const nos = Array.from({ length: Number(config.count) }, (_, i) => { if (i > 0) { no += st; while (usedNos.has(no)) no += st; } return no; });
        setGames(Array.from({ length: Number(config.count) }, (_, i) => ({
            date: new Date(start + i * 86400000).toISOString().slice(0, 10),
            game_no: nos[i], time: config.time, home: config.homeTeam, away: config.awayTeam,
            stadium: config.stadium, major_game: config.majorGame, stage: config.stage,
        })));
    };
    const setGame = (i, k, v) => setGames((prev) => prev.map((g, idx) => (idx === i ? { ...g, [k]: v } : g)));

    const submit = async () => {
        setBusy(true); setMsg('');
        try {
            const res = await fetch('/api/admin/cpbl-schedule', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ schedules: games }) });
            const data = await res.json();
            if (data.success) { const first = games[0]?.date; setGames([]); onDone(first, data.count); }
            else { setMsg(data.error || '新增失敗'); onError?.(data.error || '新增失敗'); }
        } catch { setMsg('新增失敗，請稍後再試'); } finally { setBusy(false); }
    };

    return (
        <div data-testid="batch-panel" className="mb-5 rounded-2xl border border-slate-200 bg-white/90 p-4 dark:border-slate-700 dark:bg-slate-900/70">
            <h2 className="mb-3 text-lg font-bold text-slate-900 dark:text-white">批次新增系列賽</h2>
            {games.length === 0 ? (
                <form onSubmit={generate} className="space-y-3">
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                        <Field label="開始日期"><input type="date" value={config.startDate} onChange={(e) => setC('startDate', e.target.value)} className={INPUT} required /></Field>
                        <Field label="起始場次編號"><input type="number" min="1" value={config.startGameNo} onChange={(e) => setC('startGameNo', e.target.value)} className={INPUT} required /></Field>
                        <Field label="每場加幾（例如 +2）"><input type="number" min="1" value={config.step} onChange={(e) => setC('step', e.target.value)} className={INPUT} required /></Field>
                        <Field label="場次數量（天）"><input type="number" min="1" max="10" value={config.count} onChange={(e) => setC('count', e.target.value)} className={INPUT} required /></Field>
                        <Field label="預設時間"><input type="time" value={config.time} onChange={(e) => setC('time', e.target.value)} className={INPUT} required /></Field>
                    </div>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                        <Field label="客隊"><TeamSelect value={config.awayTeam} onChange={(v) => setC('awayTeam', v)} /></Field>
                        <Field label="主隊"><TeamSelect value={config.homeTeam} onChange={(v) => setC('homeTeam', v)} /></Field>
                        <Field label="球場"><input type="text" value={config.stadium} onChange={(e) => setC('stadium', e.target.value)} placeholder="例如：台北大巨蛋" className={INPUT} /></Field>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                        <label className="flex items-center gap-2 text-sm font-bold text-cyan-700 dark:text-cyan-300"><input type="checkbox" checked={config.majorGame} onChange={(e) => setC('majorGame', e.target.checked)} className="h-4 w-4" />一軍</label>
                        <Dropdown value={config.stage} onChange={(e) => setC('stage', e.target.value)} className={`${INPUT} !w-auto !py-1.5`}>
                            <option value="regular_season">例行賽</option>
                            <option value="spring_training">春訓</option>
                        </Dropdown>
                        <button type="submit" className={`${MODAL_PRIMARY_BTN} ml-auto`}>產生表單</button>
                    </div>
                </form>
            ) : (
                <div className="space-y-3">
                    {games.map((g, i) => (
                        <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700 md:grid-cols-6">
                            <Field label="日期"><input type="date" value={g.date} onChange={(e) => setGame(i, 'date', e.target.value)} className={INPUT} /></Field>
                            <Field label="場次"><input type="number" min="1" value={g.game_no} onChange={(e) => setGame(i, 'game_no', Number(e.target.value))} className={INPUT} /></Field>
                            <Field label="時間"><input type="time" value={g.time} onChange={(e) => setGame(i, 'time', e.target.value)} className={INPUT} /></Field>
                            <Field label="客"><TeamSelect value={g.away} onChange={(v) => setGame(i, 'away', v)} /></Field>
                            <Field label="主"><TeamSelect value={g.home} onChange={(v) => setGame(i, 'home', v)} /></Field>
                            <Field label="球場"><input type="text" value={g.stadium || ''} onChange={(e) => setGame(i, 'stadium', e.target.value)} className={INPUT} /></Field>
                        </div>
                    ))}
                    <div className="flex gap-3">
                        <button onClick={() => { setGames([]); setMsg(''); }} className={`${MODAL_GHOST_BTN} flex-1`}>取消</button>
                        <button onClick={submit} disabled={busy} data-testid="batch-submit" className={`${MODAL_PRIMARY_BTN} flex-1`}>{busy ? '新增中…' : `新增 ${games.length} 場`}</button>
                    </div>
                </div>
            )}
            {msg && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">{msg}</p>}
        </div>
    );
}
