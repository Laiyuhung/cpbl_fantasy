'use client';

// 週次管理（後台）：2027 起的「對戰週」與「異動週」，資料放在 schedule_week（2026 還在舊的 schedule_date / add_date）。
//   · 兩種週次放在同一頁，上面對戰週、下面異動週，各自編輯、各自儲存。
//   · 每一列可以改編號、起訖日、類型、名稱，異動週還能指定所屬對戰週。
//   · 「從賽程產生初稿」：對戰週依該賽季例行賽的第一天／最後一天切成週一到週日；異動週依對戰週每 7 天切一段。
//   · 產生初稿與編輯都只改畫面上的草稿，按「儲存」才會寫入資料庫。
import Dropdown from '@/components/Dropdown'
import useConfirm from '@/lib/client/useConfirm';
import { useState, useEffect, useMemo, useCallback } from 'react';
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell';
import { errMsg } from '@/lib/client/clientError'
import {
    WEEK_KIND_LABEL, ADD_RESET_DAYS,
    validateWeeks, suggestMatchupWeeks, suggestAddWeeks, addDays, daysBetween, isRealDate, delayFromWeek, defaultConsumeWeekId,
    scheduleWeekSeasons,
} from '@/lib/shared/scheduleWeeks';
import { CURRENT_SEASON } from '@/lib/shared/season';

// 可選賽季與預設賽季都跟著 season.js 的 CURRENT_SEASON（換季不用改這頁）
const SEASONS = scheduleWeekSeasons();
const CELL = 'w-full rounded-lg border bg-white px-2 py-1.5 text-sm text-slate-900 outline-none focus:ring-2 focus:ring-cyan-500/60 dark:bg-slate-800/60 dark:text-white';
const border = (bad) => (bad ? 'border-red-400 dark:border-red-500' : 'border-slate-200 dark:border-slate-700');

let keySeq = 0;
const withKey = (w) => ({ ...w, _k: `k${++keySeq}`, label: w.label || '', matchup_week_id: w.matchup_week_id ?? '' });
const plain = (w) => ({ week_id: Number(w.week_id), week_start: w.week_start, week_end: w.week_end, label: (w.label || '').trim(), matchup_week_id: w.matchup_week_id === '' || w.matchup_week_id == null ? null : Number(w.matchup_week_id) });
const sig = (rows) => JSON.stringify(rows.map(plain));
const WD = ['日', '一', '二', '三', '四', '五', '六'];
const wd = (d) => (isRealDate(d) ? WD[new Date(`${d}T00:00:00Z`).getUTCDay()] : '');
const byStart = (a, b) => (a.week_start || '').localeCompare(b.week_start || '');

export default function ScheduleWeeksAdmin() {
    const { askConfirm, dialog } = useConfirm();
    const [season, setSeason] = useState(SEASONS.includes(CURRENT_SEASON) ? CURRENT_SEASON : SEASONS[0]);
    const [saved, setSaved] = useState({ matchup: [], add: [] });
    const [range, setRange] = useState(null);
    const [version, setVersion] = useState(0); // 每次重新讀取就加一，讓下面兩區重設草稿
    const [loading, setLoading] = useState(false);
    const [toast, setToast] = useState(null);
    const [dirty, setDirty] = useState({ matchup: false, add: false });

    const notify = useCallback((text, tone = 'ok') => { setToast({ text, tone }); if (tone === 'ok') setTimeout(() => setToast(null), 5000); }, []);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/admin/schedule-weeks?season=${season}&range=1`, { cache: 'no-store' });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || '讀取失敗');
            setSaved({ matchup: json.matchup, add: json.add });
            setRange(json.range || null);
            setVersion((v) => v + 1);
        } catch (e) {
            notify(errMsg(e), 'err');
        } finally {
            setLoading(false);
        }
    }, [season, notify]);
    useEffect(() => { load(); }, [load]);

    const setKindDirty = useCallback((kind, v) => setDirty((d) => (d[kind] === v ? d : { ...d, [kind]: v })), []);
    const switchSeason = async (s) => {
        if ((dirty.matchup || dirty.add) && !(await askConfirm({ title: '切換賽季', message: '有還沒儲存的修改，切換賽季會放棄它們。要切換嗎？', confirmText: '切換', tone: 'danger' }))) return;
        setSeason(s);
    };

    return (
        <div className="p-4 md:p-8">
            {dialog}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-3xl font-bold text-cyan-600 dark:text-cyan-400">週次管理</h1>
                <div className="flex items-center gap-2">
                    <label className="text-sm font-bold text-slate-500 dark:text-slate-400" htmlFor="season">賽季</label>
                    <Dropdown id="season" data-testid="season-select" value={season} onChange={(e) => switchSeason(Number(e.target.value))} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white">
                        {SEASONS.map((s) => <option key={s} value={s}>{s}</option>)}
                    </Dropdown>
                </div>
            </div>

            <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">
                2027 起的週次放在新的 <code>schedule_week</code> 表（2026 賽季還在舊的 <code>schedule_date</code>／<code>add_date</code>，不會被動到）。
                <b>對戰週</b>是 Fantasy 對戰的一週（可以長達 14 天）；<b>異動週</b>是 Add 次數重設的週期，一個對戰週可以拆成多個異動週。
                聯盟建立之後再改週次，可能影響已經排好的對戰表，請小心。
            </p>

            {toast && (
                <div data-testid="toast" className={`mb-4 rounded-lg border px-4 py-2.5 text-sm font-medium ${toast.tone === 'err'
                    ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-500/40 dark:bg-red-900/30 dark:text-red-300'
                    : 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-900/30 dark:text-emerald-300'}`}>
                    {toast.text}
                    {toast.tone === 'err' && <button onClick={() => setToast(null)} className="ml-3 underline">關閉</button>}
                </div>
            )}

            <WeekSection kind="matchup" season={season} saved={saved.matchup} matchupSaved={saved.matchup} range={range} version={version} loading={loading}
                onDirty={setKindDirty} notify={notify} anyDirty={dirty.matchup || dirty.add} reload={load} onSaved={(json) => { setSaved({ matchup: json.matchup, add: json.add }); }} />
            <div className="h-8" />
            <WeekSection kind="add" season={season} saved={saved.add} matchupSaved={saved.matchup} range={range} version={version} loading={loading}
                onDirty={setKindDirty} notify={notify} onSaved={(json) => { setSaved({ matchup: json.matchup, add: json.add }); }} />
        </div>
    );
}

function leagueSummary(results) {
    if (!results || results.length === 0) return '沒有一併改任何已建立的聯盟。';
    const ok = results.filter((r) => r.ok);
    const bad = results.filter((r) => !r.ok);
    return `聯盟賽程：${ok.length} 個已順延${bad.length ? `；${bad.length} 個失敗（${bad.map((b) => `${b.name}：${b.error}`).join('；')}）` : ''}。`;
}

function WeekSection({ kind, season, saved, matchupSaved, range, version, loading, onDirty, notify, onSaved, anyDirty = false, reload = () => {} }) {
    const { askConfirm, dialog } = useConfirm();
    const [rows, setRowsRaw] = useState([]);
    const [saving, setSaving] = useState(false);
    const [serverRowErrors, setServerRowErrors] = useState({});
    const [delayPlan, setDelayPlan] = useState(null); // { week_id, changes, add_regenerated, add_removed }
    const [delayBusy, setDelayBusy] = useState(false);
    const [leaguePreview, setLeaguePreview] = useState({ loading: false, leagues: null, error: '' }); // 已建立聯盟的預覽（同一次 dry run）
    const [pickedLeagues, setPickedLeagues] = useState([]);

    // 重新讀取後（或儲存成功後）把草稿重設成資料庫的內容
    useEffect(() => { setRowsRaw(saved.map(withKey)); setServerRowErrors({}); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

    const setRows = (fn) => { setServerRowErrors({}); setRowsRaw((rs) => (typeof fn === 'function' ? fn(rs) : fn)); };
    const patchRow = (k, patch) => setRows((rs) => rs.map((r) => (r._k === k ? { ...r, ...patch } : r)));

    const dirty = sig(rows) !== sig(saved.map(withKey));
    useEffect(() => { onDirty(kind, dirty); }, [dirty, kind, onDirty]);

    const check = useMemo(() => validateWeeks(rows.map(plain), { kind, matchupWeeks: matchupSaved }), [rows, kind, matchupSaved]);
    const rowErrors = { ...check.rowErrors, ...serverRowErrors };

    const addRow = () => setRows((rs) => {
        const last = [...rs].sort((a, b) => (a.week_end || '').localeCompare(b.week_end || '')).pop();
        const start = last && isRealDate(last.week_end) ? addDays(last.week_end, 1) : `${season}-03-01`;
        const id = rs.reduce((m, r) => Math.max(m, Number(r.week_id) || 0), 0) + 1;
        return [...rs, withKey({ week_id: id, week_start: start, week_end: addDays(start, 6), label: '', matchup_week_id: null })];
    });

    const generate = async () => {
        if (kind === 'matchup') {
            if (!range?.first || !range?.last) { notify(`${season} 賽季的 cpbl_schedule 裡還沒有例行賽，無法產生初稿`, 'err'); return; }
            if (rows.length > 0 && !(await askConfirm({ title: '產生初稿', message: '這會用初稿取代目前畫面上的對戰週（還沒儲存，可以按「放棄修改」回復）。要繼續嗎？', confirmText: '繼續' }))) return;
            setRows(suggestMatchupWeeks(range.first, range.last).map(withKey));
        } else {
            if (matchupSaved.length === 0) { notify('請先在上面的「對戰週」建立並儲存，才能依對戰週產生異動週', 'err'); return; }
            if (rows.length > 0 && !(await askConfirm({ title: '產生初稿', message: '這會用初稿取代目前畫面上的異動週（還沒儲存，可以按「放棄修改」回復）。要繼續嗎？', confirmText: '繼續' }))) return;
            setRows(suggestAddWeeks(matchupSaved).map(withKey));
        }
    };

    const sortByDate = () => setRows((rs) => [...rs].sort(byStart));
    const renumber = () => setRows((rs) => [...rs].sort(byStart).map((r, i) => ({ ...r, week_id: i + 1 })));
    const discard = () => { setServerRowErrors({}); setRowsRaw(saved.map(withKey)); };

    const save = async () => {
        if (check.errors.length > 0) { notify(check.errors[0], 'err'); return; }
        setSaving(true);
        try {
            const res = await fetch('/api/admin/schedule-weeks', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ season, kind, weeks: rows.map(plain) }) });
            const json = await res.json();
            if (!res.ok || !json.success) { setServerRowErrors(json.rowErrors || {}); throw new Error(json.error || '儲存失敗'); }
            onSaved(json);
            setRowsRaw(json[kind].map(withKey));
            notify(`已儲存 ${season} 賽季的${WEEK_KIND_LABEL[kind]}（${json[kind].length} 週）${json.warnings?.length ? `。提醒：${json.warnings.join('；')}` : ''}`);
        } catch (e) {
            notify(errMsg(e), 'err');
        } finally {
            setSaving(false);
        }
    };

    // 順延：第 N 週借下一週的結束日，後面全部往後推（W11 用 W12 的日期…）。先預覽，確認後才寫入資料庫。
    const md = (d) => d.slice(5).replace('-', '/');
    const weekText = (w) => `第 ${w.week_id} 週　${md(w.week_start)}～${md(w.week_end)}`;
    const sortedSaved = [...saved].sort(byStart);
    // 開窗：from 是按下去的那一週；全站週次表只是日曆，被用掉的永遠是最後一週（日期往前補、最後一列刪掉）。
    // 每個聯盟自己的補賽週不同，由下方「已建立的聯盟」各自處理。
    const lastWeekId = sortedSaved.length > 0 ? sortedSaved[sortedSaved.length - 1].week_id : '';
    const openDelay = (weekId) => setDelayPlan({ from: weekId, consume: lastWeekId });
    const delayResult = delayPlan ? delayFromWeek(saved, delayPlan.from, { consumeWeekId: delayPlan.consume }) : null;
    // 全站日期選好後，向伺服器試算每個已建立聯盟（各用自己的補賽週）會怎麼改
    const dFrom = delayPlan?.from;
    const dConsume = delayPlan?.consume;
    useEffect(() => {
        if (dFrom === undefined || !dConsume) { setLeaguePreview({ loading: false, leagues: null, error: '' }); return undefined; }
        let alive = true;
        setLeaguePreview({ loading: true, leagues: null, error: '' });
        fetch('/api/admin/schedule-weeks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ season, week_id: dFrom, consume_week_id: dConsume, dry: true }) })
            .then((r) => r.json().then((j) => ({ ok: r.ok && j.success, j })))
            .then(({ ok, j }) => {
                if (!alive) return;
                if (!ok) { setLeaguePreview({ loading: false, leagues: null, error: j.error || '試算失敗' }); return; }
                setLeaguePreview({ loading: false, leagues: j.leagues || [], error: '' });
                setPickedLeagues((j.leagues || []).filter((l) => !l.skip).map((l) => l.league_id));
            })
            .catch((e) => alive && setLeaguePreview({ loading: false, leagues: null, error: errMsg(e) }));
        return () => { alive = false; };
    }, [dFrom, dConsume, season]);
    const applyDelay = async () => {
        setDelayBusy(true);
        try {
            const res = await fetch('/api/admin/schedule-weeks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ season, week_id: delayPlan.from, consume_week_id: delayPlan.consume, league_ids: pickedLeagues }) });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || '順延失敗');
            setDelayPlan(null);
            await reload();
            notify(`已順延：第 ${delayPlan.from} 週起共調整 ${json.changes.length} 週，用掉原第 ${json.removed.week_id} 週，區間之後的日期不動；異動週日期不變（${json.add_reassigned} 段改了所屬對戰週）。${leagueSummary(json.league_results)}`, (json.league_results || []).some((r) => !r.ok) ? 'err' : undefined);
        } catch (e) {
            notify(errMsg(e), 'err');
        } finally {
            setDelayBusy(false);
        }
    };

    const label = WEEK_KIND_LABEL[kind];
    const genLabel = kind === 'matchup' ? '從賽程產生初稿' : '從對戰週產生初稿';
    const totalDays = rows.reduce((n, r) => n + (isRealDate(r.week_start) && isRealDate(r.week_end) && r.week_end >= r.week_start ? daysBetween(r.week_start, r.week_end) : 0), 0);
    const cols = kind === 'add' ? 7 : 6;

    return (
        <section data-testid={`section-${kind}`}>
            {dialog}
            <div className="mb-2 flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-bold text-slate-800 dark:text-slate-100">{label}<span className="ml-2 text-sm font-medium text-slate-400">{rows.length} 週{dirty && <span className="ml-1 text-amber-500" title="有還沒儲存的修改">● 未儲存</span>}</span></h2>
            </div>

            <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-300">
                {kind === 'matchup'
                    ? <>例行賽 {range?.games ? `${range.games} 場，${range.first} ～ ${range.last}` : '尚無賽程'}。初稿規則：開幕日起算，開幕週延長到下一個週日；之後每週一到週日，最後一週到賽程結束那週的週日。</>
                    : <>初稿規則：每個對戰週從第一天起每 {ADD_RESET_DAYS} 天切一段（14 天 → 7 + 7；9 天 → 7 + 2）。不想切的週（例如 10 天不要切成 7 + 3），把結束日改長、刪掉多的那列即可。依「已儲存」的對戰週產生。</>}
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
                <button onClick={generate} disabled={loading} data-testid={`generate-${kind}`} className={MODAL_GHOST_BTN}>{genLabel}</button>
                <button onClick={addRow} data-testid={`add-row-${kind}`} className={MODAL_GHOST_BTN}>＋ 新增一週</button>
                <button onClick={sortByDate} className={MODAL_GHOST_BTN}>依日期排序</button>
                <button onClick={renumber} data-testid={`renumber-${kind}`} className={MODAL_GHOST_BTN} title="依日期順序把週次編號重排成 1、2、3…">重排編號</button>
                <span className="flex-1" />
                {dirty && <button onClick={discard} className={MODAL_GHOST_BTN}>放棄修改</button>}
                <button onClick={save} disabled={saving || loading || !dirty || check.errors.length > 0} data-testid={`save-${kind}`} className={MODAL_PRIMARY_BTN}>{saving ? '儲存中…' : dirty ? `儲存${label}` : '沒有修改'}</button>
            </div>

            {check.errors.length > 0 && rows.length > 0 && <p data-testid={`errors-${kind}`} className="mb-2 text-sm font-medium text-red-600 dark:text-red-400">⚠ {check.errors[0]}，請看紅色的列。</p>}
            {check.warnings.length > 0 && (
                <ul data-testid={`warnings-${kind}`} className="mb-2 list-disc pl-5 text-sm text-amber-600 dark:text-amber-400">
                    {check.warnings.map((w) => <li key={w}>{w}</li>)}
                </ul>
            )}

            <ModalShell
                isOpen={Boolean(delayPlan)}
                onClose={() => !delayBusy && setDelayPlan(null)}
                title="順延賽程"
                subtitle="選擇從哪一週開始延長；後面的日期往前補，最後一週刪除"
                maxWidth="max-w-2xl"
                footer={delayPlan && (
                    <div className="flex justify-end gap-2">
                        <button onClick={() => setDelayPlan(null)} disabled={delayBusy} className={MODAL_GHOST_BTN}>取消</button>
                        <button onClick={applyDelay} disabled={delayBusy || !delayResult || Boolean(delayResult.error)} data-testid="delay-apply" className={MODAL_PRIMARY_BTN}>{delayBusy ? '套用中…' : '確認順延'}</button>
                    </div>
                )}
            >
                {delayPlan && (
                    <div data-testid="delay-plan" className="space-y-4 text-sm">
                        <div className="grid gap-3">
                            <label className="block">
                                <span className="mb-1 block text-xs font-bold text-slate-500 dark:text-slate-400">從哪一週開始延長（借下一週的結束日）</span>
                                <Dropdown data-testid="delay-from" value={delayPlan.from} onChange={(e) => setDelayPlan((p) => ({ ...p, from: Number(e.target.value) }))} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-800">
                                    {sortedSaved.slice(0, -1).map((w) => <option key={w.week_id} value={w.week_id}>{weekText(w)}</option>)}
                                </Dropdown>
                            </label>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">全站週次表只是日曆：這一週借下一週的結束日，後面每週改用下一週的日期，最後一週（{sortedSaved.length > 0 ? weekText(sortedSaved[sortedSaved.length - 1]) : ''}）被用掉、整列刪除。補賽（預備）週每個聯盟不同，下方已建立的聯盟會各自用自己的補賽週。</p>
                        {delayResult?.error ? (
                            <p data-testid="delay-error" className="font-medium text-red-600 dark:text-red-400">⚠ {delayResult.error}</p>
                        ) : delayResult && (
                            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/40 dark:bg-amber-500/10">
                                <div className="mb-2 font-bold text-amber-900 dark:text-amber-200">預覽：共 {delayResult.changes.length} 週的日期會改</div>
                                <ul className="space-y-0.5 font-mono text-xs text-slate-700 dark:text-slate-200">
                                    {delayResult.changes.map((c) => (
                                        <li key={c.week_id}>第 {c.week_id} 週：{c.from[0]}～{c.from[1]}　→　<b>{c.to[0]}～{c.to[1]}</b></li>
                                    ))}
                                </ul>
                                <p className="mt-2 text-xs text-slate-700 dark:text-slate-200">用掉：原第 {delayResult.removed.week_id} 週（{delayResult.removed.start}～{delayResult.removed.end}）。{delayResult.renumbered.length > 0 && <>之後的週次編號往前補：{delayResult.renumbered.map((x) => `第 ${x.from} 週→第 ${x.to} 週`).join('、')}（日期不變）。</>}</p>
                            </div>
                        )}
                        <div data-testid="delay-leagues" className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                            <div className="mb-1 font-bold text-slate-800 dark:text-slate-100">一併順延已建立的聯盟</div>
                            <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">每個聯盟的補賽（預備）週不同，各自用自己的補賽週當被用掉的那一週；已經出結果或已開始的週不會被動。沒勾的聯盟不會改。</p>
                            {leaguePreview.loading && <p className="text-xs text-slate-500">試算中…</p>}
                            {leaguePreview.error && <p className="text-xs text-red-600 dark:text-red-400">⚠ {leaguePreview.error}</p>}
                            {leaguePreview.leagues && leaguePreview.leagues.length === 0 && <p className="text-xs text-slate-500">這個賽季目前沒有已建立的聯盟。</p>}
                            <ul className="space-y-1">
                                {(leaguePreview.leagues || []).map((l) => (
                                    <li key={l.league_id} data-testid="delay-league-row" className={`flex items-start gap-2 text-xs ${l.skip ? 'text-slate-400' : 'text-slate-700 dark:text-slate-200'}`}>
                                        <input type="checkbox" className="mt-0.5" disabled={Boolean(l.skip)} checked={pickedLeagues.includes(l.league_id)} onChange={(e) => setPickedLeagues((ids) => (e.target.checked ? [...ids, l.league_id] : ids.filter((x) => x !== l.league_id)))} />
                                        <span><b>{l.name}</b>{l.status ? `（${l.status}）` : ''}：{l.skip ? `不能改，${l.skip}` : `第 ${l.from_week} 週起延長，用掉第 ${l.consume_week} 週（補賽週），共 ${l.changes.length} 週日期會改`}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">異動週的日期不會動（只會把所屬對戰週改成現在涵蓋它的那一週）。</p>
                    </div>
                )}
            </ModalShell>

            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                <table data-testid={`table-${kind}`} className="w-full min-w-[700px] text-sm">
                    <thead className="bg-slate-100 text-left text-xs font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                        <tr>
                            <th className="w-20 px-2 py-2">週次</th>
                            <th className="px-2 py-2">開始日</th>
                            <th className="px-2 py-2">結束日</th>
                            <th className="w-16 px-2 py-2">天數</th>
                            <th className="px-2 py-2">名稱（選填）</th>
                            {kind === 'add' && <th className="w-28 px-2 py-2">所屬對戰週</th>}
                            <th className="w-28 px-2 py-2" />
                        </tr>
                    </thead>
                    <tbody>
                        {loading && <tr><td colSpan={cols} className="px-3 py-6 text-center text-slate-400">讀取中…</td></tr>}
                        {!loading && rows.length === 0 && <tr><td colSpan={cols} className="px-3 py-6 text-center text-slate-400">{season} 賽季還沒有{label}。按「{genLabel}」或「新增一週」開始。</td></tr>}
                        {!loading && rows.map((r, i) => {
                            const bad = rowErrors[i];
                            const days = isRealDate(r.week_start) && isRealDate(r.week_end) && r.week_end >= r.week_start ? daysBetween(r.week_start, r.week_end) : null;
                            return (
                                <tr key={r._k} data-testid="week-row" data-week-id={r.week_id} className={`border-t border-slate-100 dark:border-slate-800 ${bad ? 'bg-red-50/60 dark:bg-red-900/10' : ''}`}>
                                    <td className="px-2 py-1.5 align-top">
                                        <input type="number" min="1" value={r.week_id} onChange={(e) => patchRow(r._k, { week_id: e.target.value })} data-testid="week-id" className={`${CELL} ${border(bad)} font-mono`} />
                                    </td>
                                    <td className="px-2 py-1.5 align-top">
                                        <input type="date" value={r.week_start} onChange={(e) => patchRow(r._k, { week_start: e.target.value })} data-testid="week-start" className={`${CELL} ${border(bad)}`} />
                                        <span className="text-[11px] text-slate-400">週{wd(r.week_start)}</span>
                                    </td>
                                    <td className="px-2 py-1.5 align-top">
                                        <input type="date" value={r.week_end} onChange={(e) => patchRow(r._k, { week_end: e.target.value })} data-testid="week-end" className={`${CELL} ${border(bad)}`} />
                                        <span className="text-[11px] text-slate-400">週{wd(r.week_end)}</span>
                                    </td>
                                    <td className="px-2 py-1.5 align-top">
                                        <span data-testid="week-days" className={`inline-block rounded px-1.5 py-1 font-mono text-xs font-bold ${days && days !== 7 ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300' : 'text-slate-500 dark:text-slate-400'}`}>{days ?? '—'}</span>
                                    </td>
                                    <td className="px-2 py-1.5 align-top">
                                        <input type="text" maxLength={30} value={r.label} onChange={(e) => patchRow(r._k, { label: e.target.value })} className={`${CELL} ${border(bad)}`} />
                                        {bad && <p data-testid="row-error" className="mt-1 text-xs text-red-600 dark:text-red-400">{bad}</p>}
                                    </td>
                                    {kind === 'add' && (
                                        <td className="px-2 py-1.5 align-top">
                                            <Dropdown value={r.matchup_week_id} onChange={(e) => patchRow(r._k, { matchup_week_id: e.target.value })} data-testid="week-matchup" className={`${CELL} ${border(bad)}`}>
                                                <option value="">（不指定）</option>
                                                {matchupSaved.map((m) => <option key={m.week_id} value={m.week_id}>對戰週 {m.week_id}</option>)}
                                            </Dropdown>
                                        </td>
                                    )}
                                    <td className="whitespace-nowrap px-2 py-1.5 text-right align-top">
                                        {kind === 'matchup' && (
                                            <button onClick={() => openDelay(r.week_id)} disabled={anyDirty || !saved.some((x) => Number(x.week_id) === Number(r.week_id))} data-testid="week-delay" title={anyDirty ? '請先儲存或放棄目前的修改' : '這一週借下一週的結束日，後面全部往後推'} className="mr-1 rounded-lg px-2 py-1.5 text-xs font-bold text-amber-700 hover:bg-amber-50 disabled:opacity-40 dark:text-amber-300 dark:hover:bg-amber-500/10">順延</button>
                                        )}
                                        <button onClick={() => setRows((rs) => rs.filter((x) => x._k !== r._k))} data-testid="week-delete" className="rounded-lg px-2 py-1.5 text-xs font-bold text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20">刪除</button>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <p className="mt-2 text-xs text-slate-400">
                共 {rows.length} 週、{totalDays} 天。天數不是 7 的週會用橘色標示。週次編號不能重複；日期不能重疊，中間空幾天只會提醒、不會擋。
            </p>
        </section>
    );
}
