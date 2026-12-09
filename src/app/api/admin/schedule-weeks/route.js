import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/supabaseAdmin';
import { requireSiteAdmin } from '@/lib/auth'
import { LEGACY_YEARS, tableForYear } from '@/lib/cpblScheduleTables';
import { WEEK_KINDS, validateWeeks } from '@/lib/scheduleWeeks';
import { friendlyError } from '@/lib/apiError'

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
