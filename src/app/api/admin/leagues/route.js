import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getSessionUserId } from '@/lib/auth'

const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY
);

const ALLOWED_STATUSES = [
    'pre-draft',
    'post-draft & pre-season',
    'drafting now',
    'in season',
    'playoffs',
    'finished',
];

async function requireAdmin() {
    const userId = await getSessionUserId()

    if (!userId) {
        return { ok: false, response: NextResponse.json({ error: '沒有權限或尚未登入' }, { status: 401 }) };
    }

    const { data: adminRecord, error: adminError } = await supabase
        .from('admin')
        .select('manager_id')
        .eq('manager_id', userId)
        .single();

    if (adminError || !adminRecord) {
        return { ok: false, response: NextResponse.json({ error: '沒有權限' }, { status: 403 }) };
    }

    return { ok: true, userId };
}

export async function GET(request) {
    try {
        // 1. Admin check
        const auth = await requireAdmin();
        if (!auth.ok) return auth.response;

        // 2. Fetch all league settings
        const { data: leagues, error: leaguesError } = await supabase
            .from('league_settings')
            .select('league_id, league_name, draft_type, scoring_type, max_teams, live_draft_time, start_scoring_on, playoffs, created_at')
            .order('created_at', { ascending: false });

        if (leaguesError) {
            return NextResponse.json({ error: '讀取聯盟列表失敗', details: leaguesError.message }, { status: 500 });
        }

        if (!leagues || leagues.length === 0) {
            return NextResponse.json({ success: true, leagues: [] });
        }

        const leagueIds = leagues.map(l => l.league_id);

        // 3. Fetch all statuses
        const { data: statuses } = await supabase
            .from('league_statuses')
            .select('league_id, status')
            .in('league_id', leagueIds);

        const statusMap = {};
        (statuses || []).forEach(s => { statusMap[s.league_id] = s.status; });

        // 4. Fetch all members (with role) in one query
        const { data: allMembers } = await supabase
            .from('league_members')
            .select('league_id, manager_id, nickname, role')
            .in('league_id', leagueIds);

        // 邀請中的人先占席位：待處理邀請（對象還不是成員）要算進「已滿」的判斷
        const { data: pendingInvites } = await supabase
            .from('league_invites')
            .select('league_id, manager_id')
            .in('league_id', leagueIds)
            .eq('status', 'pending');
        const memberSet = new Set((allMembers || []).map(m => `${m.league_id}:${m.manager_id}`));
        const pendingMap = {};
        const seenInvite = new Set();
        (pendingInvites || []).forEach(i => {
            const key = `${i.league_id}:${i.manager_id}`;
            if (memberSet.has(key) || seenInvite.has(key)) return;
            seenInvite.add(key);
            pendingMap[i.league_id] = (pendingMap[i.league_id] || 0) + 1;
        });

        const memberCountMap = {};
        const commissionerMap = {};
        (allMembers || []).forEach(m => {
            memberCountMap[m.league_id] = (memberCountMap[m.league_id] || 0) + 1;
            if (m.role === 'Commissioner') {
                commissionerMap[m.league_id] = m.nickname;
            }
        });

        // 5. Fetch finalized status
        const { data: finalizedList } = await supabase
            .from('league_finalized_status')
            .select('league_id')
            .in('league_id', leagueIds);

        const finalizedSet = new Set((finalizedList || []).map(f => f.league_id));

        // 6. Fetch schedules to compute current week
        const { data: allSchedules } = await supabase
            .from('league_schedule')
            .select('league_id, week_number, week_start, week_end')
            .in('league_id', leagueIds)
            .order('week_number', { ascending: true });

        // Group schedules by league
        const scheduleMap = {};
        (allSchedules || []).forEach(s => {
            if (!scheduleMap[s.league_id]) scheduleMap[s.league_id] = [];
            scheduleMap[s.league_id].push(s);
        });

        // Current time in Taiwan
        const now = new Date();
        const taiwanTime = new Date(now.getTime() + (8 * 60 * 60 * 1000));

        const getDateInTaiwan = (dateStr) => new Date(new Date(dateStr).getTime() + (8 * 60 * 60 * 1000));

        const { data: testRows } = await supabase.from('test_league').select('league_id');
        const testIds = new Set((testRows || []).map(r => r.league_id));

        // 7. Build response
        const enrichedLeagues = leagues.map(league => {
            const schedule = scheduleMap[league.league_id] || [];
            let currentWeek = null;

            if (schedule.length > 0) {
                const firstWeekStart = getDateInTaiwan(schedule[0].week_start);
                const lastWeekEnd = getDateInTaiwan(schedule[schedule.length - 1].week_end);

                if (taiwanTime < firstWeekStart) {
                    currentWeek = 0; // before season
                } else if (taiwanTime > lastWeekEnd) {
                    currentWeek = schedule[schedule.length - 1].week_number;
                } else {
                    const current = schedule.find(w => {
                        const start = getDateInTaiwan(w.week_start);
                        const end = getDateInTaiwan(w.week_end);
                        end.setUTCHours(23, 59, 59, 999);
                        return taiwanTime >= start && taiwanTime <= end;
                    });
                    currentWeek = current ? current.week_number : null;
                }
            }

            return {
                league_id: league.league_id,
                league_name: league.league_name,
                status: statusMap[league.league_id] || 'unknown',
                draft_type: league.draft_type,
                scoring_type: league.scoring_type,
                max_teams: league.max_teams,
                current_members: memberCountMap[league.league_id] || 0,
                pending_invites: pendingMap[league.league_id] || 0,
                is_test: testIds.has(league.league_id),
                commissioner: commissionerMap[league.league_id] || '-',
                live_draft_time: league.live_draft_time,
                start_scoring_on: league.start_scoring_on,
                playoffs: league.playoffs,
                is_finalized: finalizedSet.has(league.league_id),
                created_at: league.created_at,
                current_week: currentWeek,
            };
        });

        return NextResponse.json({ success: true, leagues: enrichedLeagues });
    } catch (error) {
        console.error('Admin leagues error:', error);
        return NextResponse.json({ error: '伺服器發生錯誤', details: error.message }, { status: 500 });
    }
}

export async function PATCH(request) {
    try {
        const auth = await requireAdmin();
        if (!auth.ok) return auth.response;

        const body = await request.json();
        const leagueId = String(body?.leagueId || '').trim();
        const status = String(body?.status || '').trim();

        if (!leagueId || !status) {
            return NextResponse.json({ error: '缺少 leagueId 或狀態' }, { status: 400 });
        }

        if (!ALLOWED_STATUSES.includes(status)) {
            return NextResponse.json({ error: '無效的狀態值' }, { status: 400 });
        }

        const { data: existingLeague, error: leagueErr } = await supabase
            .from('league_settings')
            .select('league_id')
            .eq('league_id', leagueId)
            .single();

        if (leagueErr || !existingLeague) {
            return NextResponse.json({ error: '找不到這個聯盟' }, { status: 404 });
        }

        const { error: upsertErr } = await supabase
            .from('league_statuses')
            .upsert({ league_id: leagueId, status }, { onConflict: 'league_id' });

        if (upsertErr) {
            return NextResponse.json({ error: '更新狀態失敗', details: upsertErr.message }, { status: 500 });
        }

        return NextResponse.json({ success: true, league_id: leagueId, status });
    } catch (error) {
        console.error('Admin league status patch error:', error);
        return NextResponse.json({ error: '伺服器發生錯誤', details: error.message }, { status: 500 });
    }
}
