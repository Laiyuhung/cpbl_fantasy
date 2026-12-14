import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { requireSiteAdmin } from '@/lib/server/auth'
import { CURRENT_TABLE, CPBL_TEAMS } from '@/lib/shared/cpblScheduleTables';
import { friendlyError } from '@/lib/shared/apiError'
import { taiwanDateTimeToUtc } from '@/lib/shared/taiwanDate'

// 後台中職賽程：批次修改／批次刪除（先全部檢查，沒問題才動資料；任何一場不合規就整批不動）。
//   POST { action: 'update', uuids: [...], updates: { away, home, swap, time, stadium, clear_stadium } }
//   POST { action: 'delete', uuids: [...] }
// update 裡沒給的欄位＝不變更。time 為 HH:mm（台灣時間，每場保留自己的日期）。
const TIME_RE = /^\d{2}:\d{2}$/
const MAX = 300
const toUtc = (date, time) => taiwanDateTimeToUtc(date, time).toISOString()
const fail = (error, status = 400, extra = {}) => NextResponse.json({ success: false, error, ...extra }, { status });
const label = (g) => `${g.date} #${g.game_no}（${g.away} @ ${g.home}）`

async function loadGames(uuids) {
    const found = new Map();
    const { data, error } = await supabaseAdmin.from(CURRENT_TABLE).select('*').in('uuid', uuids);
    if (error) throw new Error(error.message);
    (data || []).forEach((row) => found.set(row.uuid, { table: CURRENT_TABLE, row }));
    return found;
}

// 有登錄紀錄的賽事：不能改對戰、不能刪（登錄紀錄會連動刪除）
async function loggedUuids(found) {
    const all = [...found.values()].map((f) => f.row.uuid);
    if (all.length === 0) return new Set();
    const { data } = await supabaseAdmin.from('stats_entry_log').select('game_uuid').in('game_uuid', all);
    return new Set((data || []).map((r) => r.game_uuid));
}

const hasScore = (g) => g.away_team_score !== null || g.home_team_score !== null;
const keyOf = (g, away, home) => [g.date, g.game_no, home, away, g.major_game !== false, g.stage === 'spring_training'].join('|');

export async function POST(request) {
    const { errorResponse: adminError } = await requireSiteAdmin()
    if (adminError) return adminError
    try {
        const { action, uuids, updates = {} } = await request.json();
        if (!['update', 'delete'].includes(action)) return fail('不支援的動作');
        if (!Array.isArray(uuids) || uuids.length === 0) return fail('沒有選取任何賽事');
        const ids = [...new Set(uuids.map(String))];
        if (ids.length > MAX) return fail(`一次最多處理 ${MAX} 場`);

        const found = await loadGames(ids);
        const missing = ids.filter((id) => !found.has(id));
        if (missing.length > 0) return fail(`有 ${missing.length} 場賽事找不到（可能已被刪除），請重新整理後再選`, 404);
        const logged = await loggedUuids(found);

        // ── 批次刪除 ──
        if (action === 'delete') {
            const blocked = [];
            for (const { row } of found.values()) {
                if (hasScore(row)) blocked.push(`${label(row)}：已經有比分`);
                else if (logged.has(row.uuid)) blocked.push(`${label(row)}：已經登錄過數據`);
            }
            if (blocked.length > 0) return fail(`有 ${blocked.length} 場不能刪除，整批都沒有刪除。請取消選取這些賽事再試一次`, 409, { blocked });
            const byTable = { [CURRENT_TABLE]: [] };
            for (const { table, row } of found.values()) byTable[table].push(row.uuid);
            for (const [table, list] of Object.entries(byTable)) {
                if (list.length === 0) continue;
                const { error } = await supabaseAdmin.from(table).delete().in('uuid', list);
                if (error) return fail(`刪除失敗：${friendlyError(error, undefined, true)}`, 500);
            }
            return NextResponse.json({ success: true, count: ids.length });
        }

        // ── 批次修改 ──
        const { away, home, swap, time, stadium, clear_stadium: clearStadium } = updates;
        if (swap && (away || home)) return fail('「主客互換」不能和指定客隊、主隊同時使用');
        if (away && !CPBL_TEAMS.includes(away)) return fail('客隊不正確');
        if (home && !CPBL_TEAMS.includes(home)) return fail('主隊不正確');
        if (time && !TIME_RE.test(time)) return fail('開賽時間格式不正確');
        if (stadium && clearStadium) return fail('不能同時填球場又清空球場');
        if (!away && !home && !swap && !time && !stadium && !clearStadium) return fail('沒有要修改的內容');

        const plan = [];
        const errors = [];
        for (const { table, row } of found.values()) {
            const newAway = swap ? row.home : (away || row.away);
            const newHome = swap ? row.away : (home || row.home);
            const patch = {};
            const matchupChanged = newAway !== row.away || newHome !== row.home;
            if (matchupChanged) {
                if (newAway === newHome) { errors.push(`${label(row)}：改完主隊與客隊會是同一隊`); continue; }
                if (hasScore(row)) { errors.push(`${label(row)}：已經有比分，不能改對戰`); continue; }
                if (logged.has(row.uuid)) { errors.push(`${label(row)}：已經登錄過數據，不能改對戰`); continue; }
                patch.away = newAway;
                patch.home = newHome;
            }
            if (time) {
                const iso = toUtc(row.date, time);
                if (iso !== new Date(row.time).toISOString()) patch.time = iso;
            }
            if (clearStadium && row.stadium) patch.stadium = null;
            if (stadium && stadium !== row.stadium) patch.stadium = stadium;
            if (Object.keys(patch).length > 0) plan.push({ table, row, patch, newAway, newHome, matchupChanged });
        }
        if (errors.length > 0) return fail(`有 ${errors.length} 場不能修改，整批都沒有變動。請取消選取這些賽事再試一次`, 409, { blocked: errors });
        if (plan.length === 0) return NextResponse.json({ success: true, count: 0, message: '選取的賽事本來就是這些內容，沒有需要變更的' });

        // 改對戰後不能和既有賽事（或這批裡的其他場）撞到「同日同場次同隊伍」
        const changed = plan.filter((p) => p.matchupChanged);
        if (changed.length > 0) {
            const finalKeys = new Map();
            for (const { row, newAway, newHome } of changed) {
                const k = keyOf(row, newAway, newHome);
                if (finalKeys.has(k)) errors.push(`${label(row)}：和這批裡另一場改完後會重複`);
                finalKeys.set(k, row.uuid);
            }
            const batch = new Set(ids);
            for (const table of [CURRENT_TABLE]) {
                const dates = [...new Set(changed.filter((p) => p.table === table).map((p) => p.row.date))];
                if (dates.length === 0) continue;
                const { data: existing } = await supabaseAdmin.from(table).select('uuid, date, game_no, home, away, major_game, stage, is_postponed').in('date', dates);
                for (const e of existing || []) {
                    if (e.is_postponed || batch.has(e.uuid)) continue;
                    const owner = finalKeys.get(keyOf(e, e.away, e.home));
                    if (owner) {
                        const row = found.get(owner).row;
                        errors.push(`${label(row)}：改完會和既有的賽事重複（${e.date} #${e.game_no}）`);
                    }
                }
            }
            if (errors.length > 0) return fail(`有 ${errors.length} 場改完會重複，整批都沒有變動`, 409, { blocked: errors });
        }

        let done = 0;
        for (const { table, row, patch } of plan) {
            const { error } = await supabaseAdmin.from(table).update(patch).eq('uuid', row.uuid);
            if (error) return fail(`修改到一半失敗（已改 ${done} 場，停在 ${label(row)}）：${friendlyError(error, undefined, true)}`, 500, { applied: done });
            done++;
        }
        return NextResponse.json({ success: true, count: done });
    } catch (error) {
        console.error('[CPBL Schedule Bulk API] error:', error);
        return fail('伺服器發生錯誤', 500);
    }
}
