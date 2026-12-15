import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { requireSiteAdmin } from '@/lib/server/auth'
import { CURRENT_TABLE, CPBL_TEAMS, STAGES, tableForDate, tableForYear, tablesForRange } from '@/lib/shared/cpblScheduleTables';
import { pagedQuery } from '@/lib/server/pagedQuery'
import { friendlyError } from '@/lib/shared/apiError'
import { taiwanDateTimeToUtc, taiwanDateOfMs } from '@/lib/shared/taiwanDate'
import { fail } from '@/lib/server/handler'

// 後台中職賽程（資料表 cpbl_schedule，所有賽季都在這張）。
// 輸入的日期時間都是台灣時間，資料庫存 UTC timestamp。
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}:\d{2}$/
const EDITABLE = ['game_no', 'date', 'time', 'away', 'home', 'stadium', 'major_game', 'stage', 'is_postponed', 'remark', 'away_team_score', 'home_team_score']

const toUtc = (date, time) => taiwanDateTimeToUtc(date, time).toISOString()
const twHHmm = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' })

async function findGame(uuid) {
    const { data } = await supabaseAdmin.from(CURRENT_TABLE).select('*').eq('uuid', uuid).maybeSingle();
    return data ? { table: CURRENT_TABLE, row: data } : null;
}

function validateGame(g, label = '') {
    const at = label ? `${label}：` : '';
    if (!DATE_RE.test(g.date || '')) return `${at}日期格式不正確`;
    if (!TIME_RE.test(g.time || '')) return `${at}時間格式不正確`;
    if (!CPBL_TEAMS.includes(g.home) || !CPBL_TEAMS.includes(g.away)) return `${at}請選擇主隊與客隊`;
    if (g.home === g.away) return `${at}主隊與客隊不能是同一隊`;
    if (!Number.isInteger(Number(g.game_no)) || Number(g.game_no) < 1) return `${at}場次編號必須是正整數`;
    if (g.stage && !STAGES.includes(g.stage)) return `${at}賽事階段不正確`;
    return null;
}

// 與 g 同一場的所有列（原賽事＋補賽）：同場次編號、同隊伍、同一軍／二軍、同階段
async function siblingsOf(table, g) {
    let q = supabaseAdmin.from(table).select('*').eq('game_no', g.game_no).eq('home', g.home).eq('away', g.away);
    q = g.major_game === false ? q.eq('major_game', false) : q.neq('major_game', false);
    q = g.stage === 'spring_training' ? q.eq('stage', 'spring_training') : q.neq('stage', 'spring_training');
    const { data } = await q.order('date', { ascending: true });
    return data || [];
}

export async function POST(request) {
    // 只有網站管理員能呼叫（資料庫已鎖起來，API 是唯一入口，必須自己檢查身分）
    const { errorResponse: adminError } = await requireSiteAdmin()
    if (adminError) return adminError
    try {
        const { schedules } = await request.json();
        if (!Array.isArray(schedules) || schedules.length === 0) return fail(400, '沒有要新增的賽事');

        const rows = [];
        for (let i = 0; i < schedules.length; i++) {
            const g = schedules[i];
            const err = validateGame(g, `第 ${i + 1} 筆`);
            if (err) return fail(400, err);
            rows.push({
                game_no: Number(g.game_no),
                date: g.date,
                time: toUtc(g.date, g.time),
                away: g.away,
                home: g.home,
                stadium: g.stadium || null,
                major_game: g.major_game !== false,
                stage: g.stage || 'regular_season',
                is_postponed: false,
                // 獨立新增的補賽：備註固定記「補賽」（月曆靠它標示【補】）；有指定原延賽就連結過去
                ...(g.is_makeup ? { remark: '補賽', original_schedule_uuid: g.original_schedule_uuid || null } : {}),
            });
        }

        // 連結原延賽的補賽：原賽事必須是同一場的延賽、同一張表、還沒有補賽
        const linked = rows.filter((r) => r.original_schedule_uuid);
        if (new Set(linked.map((r) => r.original_schedule_uuid)).size !== linked.length) return fail(400, '同一場延賽不能同時新增兩場補賽');
        for (const r of linked) {
            const orig = await findGame(r.original_schedule_uuid);
            const at = `${r.date} #${r.game_no}（${r.away} @ ${r.home}）`;
            if (!orig) return fail(404, `${at}：找不到要補的那場延賽，請重新整理後再試`);
            if (String(orig.row.date).slice(0, 4) !== String(r.date).slice(0, 4)) return fail(400, `${at}：補賽日期和原延賽不在同一個年度，不能連結`);
            if (!orig.row.is_postponed) return fail(400, `${at}：原賽事不是延賽狀態`);
            if (Number(orig.row.game_no) !== Number(r.game_no) || orig.row.home !== r.home || orig.row.away !== r.away
                || (orig.row.major_game !== false) !== (r.major_game !== false) || (orig.row.stage === 'spring_training') !== (r.stage === 'spring_training')) {
                return fail(400, `${at}：和原延賽的場次、隊伍、軍別或階段不一致`);
            }
            const sibs = await siblingsOf(orig.table, orig.row);
            const active = sibs.find((s) => !s.is_postponed);
            if (active) return fail(409, `${at}：這場延賽已經有補賽（${active.date}），請到月曆點那場補賽去編輯`);
        }

        // 依年度分到對應的資料表，並擋掉「同一天同場次同隊伍」的重複
        const byTable = new Map();
        for (const r of rows) {
            const t = tableForDate(r.date);
            if (!byTable.has(t)) byTable.set(t, []);
            byTable.get(t).push(r);
        }
        const keyOf = (r) => [r.date, r.game_no, r.home, r.away, r.major_game !== false, r.stage === 'spring_training'].join('|');
        for (const [table, list] of byTable) {
            const dates = [...new Set(list.map(r => r.date))];
            const { data: existing, error: exErr } = await supabaseAdmin.from(table).select('date, game_no, home, away, major_game, stage, is_postponed').in('date', dates);
            if (exErr) return fail(500, friendlyError(exErr, undefined, true));
            const have = new Set((existing || []).filter(e => !e.is_postponed).map(keyOf));
            const dup = list.find(r => have.has(keyOf(r)));
            if (dup) return fail(409, `${dup.date} 的 #${dup.game_no}（${dup.away} @ ${dup.home}）已經存在，沒有新增任何賽事`);
        }

        let count = 0;
        for (const [table, list] of byTable) {
            const { data, error } = await supabaseAdmin.from(table).insert(list).select('uuid');
            if (error) return fail(500, friendlyError(error, '資料庫發生未知錯誤', true));
            count += data.length;
        }
        return NextResponse.json({ success: true, count });
    } catch (error) {
        console.error('[CPBL Schedule API] POST error:', error);
        return fail(500, '伺服器發生錯誤');
    }
}

export async function GET(request) {
    const { errorResponse: adminError } = await requireSiteAdmin()
    if (adminError) return adminError
    try {
        const { searchParams } = new URL(request.url);

        // 場次編號：?next_no=1&year=2027&major=true&stage=regular_season
        // 回傳「最小的還沒用過的編號」（從 1 開始找，中間有空號就先補空號），以及該年度該軍別該階段已用過的編號。
        if (searchParams.get('next_no')) {
            const year = Number(searchParams.get('year'));
            if (!Number.isInteger(year)) return fail(400, '年度不正確');
            const table = tableForYear(year);
            const { data, error } = await pagedQuery(() => {
                let q = supabaseAdmin.from(table).select('uuid, game_no').gte('date', `${year}-01-01`).lte('date', `${year}-12-31`);
                q = searchParams.get('major') === 'false' ? q.eq('major_game', false) : q.neq('major_game', false);
                q = searchParams.get('stage') === 'spring_training' ? q.eq('stage', 'spring_training') : q.neq('stage', 'spring_training');
                return q.order('uuid', { ascending: true });
            });
            if (error) return fail(500, friendlyError(error, undefined, true));
            const used = [...new Set((data || []).map((r) => Number(r.game_no)))].sort((a, b) => a - b);
            const usedSet = new Set(used);
            let next = 1;
            while (usedSet.has(next)) next++;
            return NextResponse.json({ success: true, next_no: next, used });
        }

        // 還沒有補賽的延賽（獨立新增補賽時選擇要補哪一場）：?open_postponed=1&year=2027
        if (searchParams.get('open_postponed')) {
            const year = Number(searchParams.get('year'));
            if (!Number.isInteger(year)) return fail(400, '年度不正確');
            const { data, error } = await pagedQuery(() => supabaseAdmin.from(tableForYear(year)).select('uuid, date, game_no, home, away, stadium, major_game, stage, is_postponed')
                .gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).order('uuid', { ascending: true }));
            if (error) return fail(500, friendlyError(error, undefined, true));
            const keyOf = (g) => [g.game_no, g.home, g.away, g.major_game !== false, g.stage === 'spring_training'].join('|');
            const hasActive = new Set((data || []).filter((g) => !g.is_postponed).map(keyOf));
            const open = (data || []).filter((g) => g.is_postponed && !hasActive.has(keyOf(g))).sort((a, b) => a.date.localeCompare(b.date) || a.game_no - b.game_no);
            return NextResponse.json({ success: true, data: open });
        }

        // 同一場的所有列（原賽事＋補賽）：?related=<uuid>
        if (searchParams.get('related')) {
            const found = await findGame(searchParams.get('related'));
            if (!found) return fail(404, '找不到這場賽事');
            return NextResponse.json({ success: true, data: await siblingsOf(found.table, found.row) });
        }

        const dateParam = searchParams.get('date');
        let from = searchParams.get('from');
        let to = searchParams.get('to');
        if (dateParam) { from = dateParam; to = dateParam; }
        if (!from || !to) {
            const d = (n) => taiwanDateOfMs(Date.now() + n * 86400000);
            from = d(-30); to = d(30);
        }
        if (!DATE_RE.test(from) || !DATE_RE.test(to)) return fail(400, '日期格式不正確');

        const out = [];
        for (const table of tablesForRange(from, to)) {
            const { data, error } = await supabaseAdmin.from(table).select('*').gte('date', from).lte('date', to).order('date', { ascending: true }).order('time', { ascending: true });
            if (error) return fail(500, friendlyError(error, undefined, true));
            out.push(...(data || []));
        }
        return NextResponse.json({ success: true, data: out });
    } catch (error) {
        console.error('[CPBL Schedule API] GET error:', error);
        return fail(500, '伺服器發生錯誤');
    }
}

export async function PUT(request) {
    const { errorResponse: adminError } = await requireSiteAdmin()
    if (adminError) return adminError
    try {
        const { uuid, updates = {}, reschedule } = await request.json();
        if (!uuid) return fail(400, '缺少賽事 uuid');

        const found = await findGame(uuid);
        if (!found) return fail(404, '找不到這場賽事');
        const { table, row } = found;

        // 只允許改這些欄位（前端若多送了別的欄位，例如改期用的暫存欄位，一律忽略）
        const patch = {};
        for (const k of EDITABLE) if (k in updates) patch[k] = updates[k];
        if ('stadium' in patch && !patch.stadium) patch.stadium = null;
        if ('remark' in patch && !patch.remark) patch.remark = null;

        // 日期／時間：HH:mm 要配上日期（沒給日期就用原本的）；只改日期時，時間跟著搬到新日期
        const newDate = patch.date || row.date;
        if (patch.date && !DATE_RE.test(patch.date)) return fail(400, '日期格式不正確');
        if (patch.date && String(patch.date).slice(0, 4) !== String(row.date).slice(0, 4)) return fail(400, '賽事不能改到不同年度；請在新年度重新新增，並刪除這一場');
        if (patch.time !== undefined) {
            if (TIME_RE.test(patch.time)) patch.time = toUtc(newDate, patch.time);
            else if (!/^\d{4}-\d{2}-\d{2}T/.test(patch.time)) return fail(400, '時間格式不正確');
        } else if (patch.date && patch.date !== row.date && row.time) {
            patch.time = toUtc(patch.date, twHHmm(row.time));
        }
        if ('home' in patch || 'away' in patch) {
            const h = patch.home ?? row.home, a = patch.away ?? row.away;
            if (!CPBL_TEAMS.includes(h) || !CPBL_TEAMS.includes(a) || h === a) return fail(400, '主隊與客隊必須是不同的兩支球隊');
        }
        if ('game_no' in patch) {
            if (!Number.isInteger(Number(patch.game_no)) || Number(patch.game_no) < 1) return fail(400, '場次編號必須是正整數');
            patch.game_no = Number(patch.game_no);
        }

        // 改期：先確認能新增補賽，再把原賽事標成延賽
        let makeup = null;
        let makeupTable = null;
        if (reschedule) {
            if (!DATE_RE.test(reschedule.date || '') || !TIME_RE.test(reschedule.time || '')) return fail(400, '補賽的日期與時間格式不正確');
            makeupTable = tableForDate(reschedule.date);
            const merged = { ...row, ...patch };
            const sibs = (await siblingsOf(makeupTable, merged)).filter(s => s.uuid !== uuid && !s.is_postponed);
            if (sibs.length > 0) {
                return fail(409, `這場已經有補賽（${sibs[0].date}），請先編輯或刪除它，再新增新的補賽`);
            }
            const payload = {
                game_no: merged.game_no,
                home: merged.home,
                away: merged.away,
                stadium: reschedule.stadium || merged.stadium || null,
                date: reschedule.date,
                time: toUtc(reschedule.date, reschedule.time),
                is_postponed: false,
                major_game: merged.major_game !== false,
                stage: merged.stage || 'regular_season',
                original_schedule_uuid: uuid,
                remark: '補賽',
            };
            patch.is_postponed = true;
            const { data: inserted, error: insErr } = await supabaseAdmin.from(makeupTable).insert([payload]).select().single();
            if (insErr) return fail(500, `補賽新增失敗，原賽事沒有變動：${friendlyError(insErr, undefined, true)}`);
            makeup = inserted;
        }

        let updated = row;
        if (Object.keys(patch).length > 0) {
            const { data, error } = await supabaseAdmin.from(table).update(patch).eq('uuid', uuid).select().single();
            if (error) {
                if (makeup) await supabaseAdmin.from(makeupTable).delete().eq('uuid', makeup.uuid); // 原賽事沒改成，補賽也拿掉
                return fail(500, `更新失敗：${friendlyError(error, undefined, true)}`);
            }
            updated = data;
        }

        // 取消延賽時，若還留著補賽，提醒使用者處理
        let warning;
        if (row.is_postponed && patch.is_postponed === false) {
            const sibs = (await siblingsOf(table, updated)).filter(s => s.uuid !== uuid && !s.is_postponed);
            if (sibs.length > 0) warning = `已取消延賽，但還有補賽場次（${sibs.map(s => s.date).join('、')}），請確認是否要刪除`;
        }
        return NextResponse.json({ success: true, data: updated, newGame: makeup, warning });
    } catch (error) {
        console.error('[CPBL Schedule API] PUT error:', error);
        return fail(500, '伺服器發生錯誤');
    }
}

export async function DELETE(request) {
    const { errorResponse: adminError } = await requireSiteAdmin()
    if (adminError) return adminError
    try {
        const uuid = new URL(request.url).searchParams.get('uuid');
        if (!uuid) return fail(400, '缺少賽事 uuid');
        const found = await findGame(uuid);
        if (!found) return fail(404, '找不到這場賽事');
        const { table, row } = found;

        // 已登錄過數據或已有比分的賽事不能刪（登錄狀態是從數據推算的；已有數據的比賽資料庫也不允許刪除）
        if (row.away_team_score !== null || row.home_team_score !== null) return fail(409, '這場賽事已經有比分，不能刪除');
        {
            const { data: logs } = await supabaseAdmin.from('stats_entry_log').select('game_uuid').eq('game_uuid', uuid).limit(1);
            if (logs && logs.length > 0) return fail(409, '這場賽事已經登錄過數據，不能刪除');
        }
        const { error } = await supabaseAdmin.from(table).delete().eq('uuid', uuid);
        if (error) return fail(500, friendlyError(error, undefined, true));
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('[CPBL Schedule API] DELETE error:', error);
        return fail(500, '伺服器發生錯誤');
    }
}
