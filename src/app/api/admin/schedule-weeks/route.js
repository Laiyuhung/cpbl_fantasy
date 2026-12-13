import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { requireSiteAdmin } from '@/lib/server/auth'
import { LEGACY_YEARS, tableForYear } from '@/lib/shared/cpblScheduleTables';
import { WEEK_KINDS, validateWeeks, delayFromWeek, planLeagueDelay } from '@/lib/shared/scheduleWeeks';
import { friendlyError } from '@/lib/shared/apiError'

// 後台週次管理（資料表 schedule_week，2027 起）。2026 賽季還在舊的 schedule_date / add_date，不從這裡改。
//   GET ?season=2027            → { matchup: [...], add: [...] }（依開始日排序）
//   GET ?season=2027&range=1    → 另外附上該賽季例行賽第一天與最後一天（產生初稿用）
//   PUT { season, kind, weeks } → 整組取代該賽季、該種類的週次（先全部驗證，過了才寫入）
const TABLE = 'schedule_week'
const COLS = 'season, kind, week_id, week_start, week_end, label, matchup_week_id'
const fail = (error, status = 400, extra = {}) => NextResponse.json({ success: false, error, ...extra }, { status });

function parseSeason(v) {
    const season = Number(v);
    if (!Number.isInteger(season) || season < 2000 || season > 2200) return { error: '賽季不正確' };
    if (LEGACY_YEARS.includes(season)) return { error: `${season} 賽季的週次還在舊的 schedule_date / add_date，不能從這裡修改` };
    return { season };
}

async function loadSeason(season) {
    const { data, error } = await supabaseAdmin.from(TABLE).select(COLS).eq('season', season).order('week_start', { ascending: true });
    if (error) throw new Error(error.message);
    return { matchup: (data || []).filter((r) => r.kind === 'matchup'), add: (data || []).filter((r) => r.kind === 'add') };
}

async function seasonRange(season) {
    const table = tableForYear(season);
    const base = () => supabaseAdmin.from(table).select('date').gte('date', `${season}-01-01`).lte('date', `${season}-12-31`).neq('major_game', false).eq('stage', 'regular_season').or('remark.is.null,remark.neq.SIM_SEASON');
    const [first, last, count] = await Promise.all([
        base().order('date', { ascending: true }).limit(1),
        base().order('date', { ascending: false }).limit(1),
        supabaseAdmin.from(table).select('uuid', { count: 'exact', head: true }).gte('date', `${season}-01-01`).lte('date', `${season}-12-31`).neq('major_game', false).eq('stage', 'regular_season').or('remark.is.null,remark.neq.SIM_SEASON'),
    ]);
    return { first: first.data?.[0]?.date || null, last: last.data?.[0]?.date || null, games: count.count || 0 };
}

export async function GET(request) {
    const { errorResponse: adminError } = await requireSiteAdmin()
    if (adminError) return adminError
    try {
        const { searchParams } = new URL(request.url);
        const { season, error } = parseSeason(searchParams.get('season'));
        if (error) return fail(error);
        const data = await loadSeason(season);
        const range = searchParams.get('range') ? await seasonRange(season) : undefined;
        return NextResponse.json({ success: true, season, ...data, range });
    } catch (e) {
        console.error('[Schedule Weeks API] GET error:', e);
        return fail(`讀取失敗：${friendlyError(e, undefined, true)}（資料表 schedule_week 建好了嗎？）`, 500);
    }
}

export async function PUT(request) {
    const { errorResponse: adminError } = await requireSiteAdmin()
    if (adminError) return adminError
    try {
        const body = await request.json();
        const { season, error: seasonError } = parseSeason(body.season);
        if (seasonError) return fail(seasonError);
        const kind = body.kind;
        if (!WEEK_KINDS.includes(kind)) return fail('種類不正確');
        const weeks = (Array.isArray(body.weeks) ? body.weeks : []).map((w) => ({
            week_id: Number(w.week_id),
            week_start: w.week_start,
            week_end: w.week_end,
            label: (w.label || '').trim() || null,
            matchup_week_id: kind === 'add' && w.matchup_week_id !== null && w.matchup_week_id !== undefined && w.matchup_week_id !== '' ? Number(w.matchup_week_id) : null,
        }));

        const current = await loadSeason(season);
        const check = validateWeeks(weeks, { kind, matchupWeeks: current.matchup });
        if (check.errors.length > 0) return fail(check.errors[0], 400, { rowErrors: check.rowErrors });

        // 拿掉的對戰週，不能還有異動週指向它
        if (kind === 'matchup') {
            const keep = new Set(weeks.map((w) => w.week_id));
            const dropped = new Set(current.matchup.map((m) => m.week_id).filter((id) => !keep.has(id)));
            const orphans = current.add.filter((a) => a.matchup_week_id !== null && dropped.has(a.matchup_week_id));
            if (orphans.length > 0) return fail(`對戰週 ${[...new Set(orphans.map((a) => a.matchup_week_id))].join('、')} 還有異動週指向它，請先到「異動週」改掉所屬對戰週再刪除`, 409);
        }

        // 先寫入（新增／更新），再刪掉不在清單裡的；這樣中途失敗最多是多留舊資料，不會變空
        const now = new Date().toISOString();
        const { error: upsertError } = await supabaseAdmin.from(TABLE).upsert(weeks.map((w) => ({ season, kind, ...w, updated_at: now })), { onConflict: 'season,kind,week_id' });
        if (upsertError) return fail(`儲存失敗：${friendlyError(upsertError, undefined, true)}`, 500);
        const keepIds = weeks.map((w) => w.week_id);
        const { error: delError } = await supabaseAdmin.from(TABLE).delete().eq('season', season).eq('kind', kind).not('week_id', 'in', `(${keepIds.join(',')})`);
        if (delError) return fail(`新的週次已儲存，但刪除多餘的週次失敗：${friendlyError(delError, undefined, true)}`, 500);

        const data = await loadSeason(season);
        return NextResponse.json({ success: true, season, ...data, warnings: check.warnings });
    } catch (e) {
        console.error('[Schedule Weeks API] PUT error:', e);
        return fail('伺服器發生錯誤', 500);
    }
}

// 已建立、還沒結束的聯盟（賽程落在該賽季）逐一算出這次順延會怎麼改自己的賽程；算不出來的列出原因。
// 每個聯盟的補賽（預備）週不一樣，所以各自用自己的補賽週；已經有結果或已開打的週不碰。
async function planLeagues(season, origFrom) {
    const { data: sched, error } = await supabaseAdmin.from('league_schedule')
        .select('league_id, week_number, week_type, week_start, week_end, week_label')
        .gte('week_start', `${season}-01-01`).lte('week_start', `${season}-12-31`).limit(20000);
    if (error) throw new Error(error.message);
    const ids = [...new Set((sched || []).map((r) => r.league_id))];
    if (ids.length === 0) return [];
    const [{ data: leagues }, { data: statuses }, { data: matchups }] = await Promise.all([
        supabaseAdmin.from('league_settings').select('league_id, league_name').in('league_id', ids),
        supabaseAdmin.from('league_statuses').select('league_id, status').in('league_id', ids),
        supabaseAdmin.from('league_matchups').select('league_id, week_number, winner_manager_id, is_tie').in('league_id', ids).limit(50000),
    ]);
    const nameOf = new Map((leagues || []).map((l) => [l.league_id, l.league_name]));
    const statusOf = new Map((statuses || []).map((s) => [s.league_id, s.status]));
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date());
    return ids.map((id) => {
        const weeks = (sched || []).filter((r) => r.league_id === id).sort((a, b) => a.week_number - b.week_number);
        const base = { league_id: id, name: nameOf.get(id) || id, status: statusOf.get(id) || null };
        if (base.status === 'finished') return { ...base, skip: '聯盟已結束' };
        const plan = planLeagueDelay(weeks, origFrom);
        if (plan.skip) return { ...base, skip: plan.skip };
        const mine = (matchups || []).filter((m) => m.league_id === id);
        if (mine.some((m) => m.week_number === plan.consumeWeek)) return { ...base, skip: `補賽週（第 ${plan.consumeWeek} 週）已經有對戰資料` };
        // 要延長的那一週可以已經開打（只是把結束日往後延）；但它不能已出結果，後面被往後推的週也不能已經開始
        if (mine.some((m) => m.week_number === plan.fromWeek && (m.winner_manager_id || m.is_tie))) return { ...base, skip: `第 ${plan.fromWeek} 週已經出結果` };
        const started = weeks.find((w) => w.week_number > plan.fromWeek && w.week_number <= plan.consumeWeek && w.week_start <= today);
        if (started) return { ...base, skip: `第 ${started.week_number} 週已經開始（${started.week_start}），不能往後推` };
        const decided = mine.find((m) => m.week_number > plan.fromWeek && m.week_number <= plan.consumeWeek && (m.winner_manager_id || m.is_tie));
        if (decided) return { ...base, skip: `第 ${decided.week_number} 週已經出結果` };
        return { ...base, from_week: plan.fromWeek, consume_week: plan.consumeWeek, changes: plan.changes, renumbered: plan.renumbered, map: plan.map };
    });
}

// POST { season, week_id, consume_week_id } → 第 week_id 週借下一週的結束日，到 consume_week_id 之前的週全部順延（W11 用 W12 的日期…），
//   全站週次表只是日曆：預設用掉最後一週（consume_week_id 省略時），日期往前補、最後一列刪除。補賽（預備）週每個聯盟不同，由 planLeagues 各自用自己的。
//   異動週的日期不動，只把「所屬對戰週」改成現在涵蓋它的那一週。已建立的聯盟的賽程另外處理（見下）。
//   已建立的聯盟：回傳 leagues（每個聯盟自己的補賽週當被用掉的那一週，不能改的附原因）；POST 帶 league_ids 就一併改這些聯盟自己的賽程與對戰（league_schedule / league_matchups）。
//   POST { ..., dry: true } 只回傳會怎麼改，不寫入。
export async function POST(request) {
    const { errorResponse: adminError } = await requireSiteAdmin()
    if (adminError) return adminError
    try {
        const body = await request.json();
        const { season, error: seasonError } = parseSeason(body.season);
        if (seasonError) return fail(seasonError);
        const current = await loadSeason(season);
        // 全站週次表只是日曆：沒指定就用掉最後一週（日期往前補、最後一列刪除）；補賽週是各聯盟自己的事（見 planLeagues）
        const lastWeek = [...current.matchup].sort((a, b) => a.week_start.localeCompare(b.week_start)).pop();
        const result = delayFromWeek(current.matchup, body.week_id, { consumeWeekId: body.consume_week_id ?? lastWeek?.week_id });
        if (result.error) return fail(result.error);

        const newMatchup = result.weeks.map((w) => ({ week_id: Number(w.week_id), week_start: w.week_start, week_end: w.week_end, label: w.label || null, matchup_week_id: null }));
        const check = validateWeeks(newMatchup, { kind: 'matchup' });
        if (check.errors.length > 0) return fail(check.errors[0], 400, { rowErrors: check.rowErrors });

        // 異動週的日期完全不動（Add 次數的重設週期是實際日曆週）；只把「所屬對戰週」改成現在涵蓋它的那一週，
        // 一週跨在兩個對戰週中間（或不在任何對戰週內）就先不指定所屬對戰週。
        const owner = (a) => {
            const m = newMatchup.find((w) => a.week_start >= w.week_start && a.week_end <= w.week_end);
            return m ? m.week_id : null;
        };
        const reassigned = current.add
            .map((a) => ({ ...a, new_owner: owner(a) }))
            .filter((a) => (a.matchup_week_id === null || a.matchup_week_id === undefined ? null : Number(a.matchup_week_id)) !== a.new_owner);
        const response = {
            success: true, season, changes: result.changes, removed: result.removed, renumbered: result.renumbered,
            add_reassigned: reassigned.length, add_unassigned: reassigned.filter((a) => a.new_owner === null).length, warnings: check.warnings,
        };
        // 已建立的聯盟：用「順延前」全站那一週的日期去各聯盟的賽程裡找對應的那一週
        const origFromWeek = current.matchup.find((w) => Number(w.week_id) === Number(body.week_id));
        const leaguePlans = await planLeagues(season, { start: origFromWeek.week_start, end: origFromWeek.week_end });
        const leagueView = leaguePlans.map(({ map, ...rest }) => rest);
        if (body.dry) return NextResponse.json({ success: true, ...response, dry: true, leagues: leagueView });

        // 異動週先改成不指向對戰週（對戰週會重新編號，避免中間狀態指到錯的週），對戰週寫好之後再指定新的所屬
        const now = new Date().toISOString();
        const addRows = (rows) => rows.map((a) => ({ season, kind: 'add', week_id: a.week_id, week_start: a.week_start, week_end: a.week_end, label: a.label, matchup_week_id: a.matchup_week_id, updated_at: now }));
        if (current.add.length > 0) {
            const { error: e0 } = await supabaseAdmin.from(TABLE).upsert(addRows(current.add.map((a) => ({ ...a, matchup_week_id: null }))), { onConflict: 'season,kind,week_id' });
            if (e0) return fail(`儲存失敗：${friendlyError(e0, undefined, true)}`, 500);
        }
        const { error: mErr } = await supabaseAdmin.from(TABLE).upsert(newMatchup.map((w) => ({ season, kind: 'matchup', ...w, updated_at: now })), { onConflict: 'season,kind,week_id' });
        if (mErr) return fail(`儲存失敗：${friendlyError(mErr, undefined, true)}（異動週的所屬對戰週暫時被清空，請重新操作或到異動週重新指定）`, 500);
        const keepIds = newMatchup.map((w) => w.week_id);
        const { error: delErr } = await supabaseAdmin.from(TABLE).delete().eq('season', season).eq('kind', 'matchup').not('week_id', 'in', `(${keepIds.join(',')})`);
        if (delErr) return fail(`對戰週已順延，但移除用掉的準備週失敗：${friendlyError(delErr, undefined, true)}`, 500);
        if (current.add.length > 0) {
            const finalAdd = current.add.map((a) => ({ ...a, matchup_week_id: owner(a) }));
            const { error: aErr } = await supabaseAdmin.from(TABLE).upsert(addRows(finalAdd), { onConflict: 'season,kind,week_id' });
            if (aErr) return fail(`對戰週已順延，但更新異動週的所屬對戰週失敗：${friendlyError(aErr, undefined, true)}`, 500);
        }
        // 勾選的聯盟各自改自己的賽程（每個聯盟在資料庫裡是一個交易，失敗的只影響那一個）
        const chosen = new Set(Array.isArray(body.league_ids) ? body.league_ids : []);
        const leagueResults = [];
        for (const lp of leaguePlans) {
            if (!chosen.has(lp.league_id)) continue;
            if (lp.skip) { leagueResults.push({ league_id: lp.league_id, name: lp.name, ok: false, error: lp.skip }); continue; }
            const { error: rpcErr } = await supabaseAdmin.rpc('apply_league_schedule_delay', { p_league: lp.league_id, p_consume: lp.consume_week, p_map: lp.map });
            leagueResults.push(rpcErr
                ? { league_id: lp.league_id, name: lp.name, ok: false, error: /apply_league_schedule_delay/.test(rpcErr.message || '') && /find|exist|schema cache/i.test(rpcErr.message || '') ? '資料庫函式還沒建立，請先執行 20270110_league_schedule_delay.sql' : friendlyError(rpcErr, undefined, true) }
                : { league_id: lp.league_id, name: lp.name, ok: true });
        }
        const data = await loadSeason(season);
        return NextResponse.json({ success: true, ...response, ...data, leagues: leagueView, league_results: leagueResults });
    } catch (e) {
        console.error('[Schedule Weeks API] POST error:', e);
        return fail('伺服器發生錯誤', 500);
    }
}
