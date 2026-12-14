import supabase from '@/lib/server/supabaseAdmin';
import { requireSelf } from '@/lib/server/auth'
import { NextResponse } from 'next/server';
import { SLOT_MINUTES, MIN_LEAD_HOURS, MAX_LEAGUES_PER_SLOT, loadDraftSchedule, leaguesInSlot, isDraftSlotMs } from '@/lib/shared/draftSlots';

const TIMELINE_DAYS = 7;

// 選秀時段規則見 src/lib/shared/draftSlots.js：只能整點／半點，同一時段最多 2 個聯盟，沒有間隔限制。
export async function GET(request) {
  try {
    // 建立聯盟時看選秀時程用：要先登入（不涉及特定聯盟的私有資料）
    const { errorResponse: authError } = await requireSelf();
    if (authError) return authError;
    const url = new URL(request.url);
    const proposedDraftTime = url.searchParams.get('proposedTime');
    const excludeLeagueId = url.searchParams.get('excludeLeagueId');

    let schedule;
    try {
      schedule = await loadDraftSchedule(supabase);
    } catch (e) {
      return NextResponse.json({ success: false, error: '讀取選秀時程失敗' }, { status: 500 });
    }

    // 這個時段已經有 2 個（其他）聯盟 → 衝突；時間不是整點／半點也算不合規
    let conflicts = [];
    let invalidSlot = false;
    if (proposedDraftTime) {
      const proposedMs = new Date(proposedDraftTime).getTime();
      if (Number.isFinite(proposedMs)) {
        if (!isDraftSlotMs(proposedMs)) invalidSlot = true;
        const taken = leaguesInSlot(schedule, proposedMs, excludeLeagueId);
        if (taken.length >= MAX_LEAGUES_PER_SLOT) {
          conflicts = taken.map((l) => ({ league_id: l.league_id, league_name: l.league_name }));
        }
      }
    }

    // 接下來 48 小時內還有空位（不到 2 個聯盟）的整點／半點
    const now = Date.now();
    const slotMs = SLOT_MINUTES * 60 * 1000;
    const availableSlots = [];
    // 最早是 48 小時後（見 draftSlots.js 的 MIN_LEAD_HOURS）
    for (let t = Math.ceil((now + MIN_LEAD_HOURS * 3600 * 1000) / slotMs) * slotMs, i = 0; i <= 96; t += slotMs, i++) {
      if (leaguesInSlot(schedule, t, excludeLeagueId).length < MAX_LEAGUES_PER_SLOT) {
        const d = new Date(t);
        availableSlots.push({ time: d.toISOString(), displayTime: d.toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }), hourOffset: MIN_LEAD_HOURS + i / 2 });
      }
    }

    // 時間線：同一個時段的第 1 個放 A 線、第 2 個放 B 線
    const lineA = [];
    const lineB = [];
    const seen = new Map();
    // 只回傳「現在起未來 7 天內」的選秀（已過去或太遠的不需要畫在時間線上；衝突檢查上面仍用完整排程）
    const windowEnd = now + TIMELINE_DAYS * 24 * 3600 * 1000;
    const upcoming = schedule.filter((l) => l.draft_ms >= now && l.draft_ms <= windowEnd);
    for (const l of upcoming) {
      const entry = { league_id: l.league_id, league_name: l.league_name, draft_time: l.draft_time, draft_start_ms: l.draft_ms, queue_number: l.queue_number };
      const n = seen.get(l.draft_ms) || 0;
      seen.set(l.draft_ms, n + 1);
      (n === 0 ? lineA : lineB).push(entry);
    }

    return NextResponse.json({
      success: true,
      slotMinutes: SLOT_MINUTES,
      maxLeaguesPerSlot: MAX_LEAGUES_PER_SLOT,
      timeline: { lineA, lineB },
      conflicts,
      invalidSlot,
      availableSlots: availableSlots.slice(0, 15),
      timelineDays: TIMELINE_DAYS,
      allLeaguesCount: upcoming.length,
      scheduledLeaguesCount: upcoming.length,
    });
  } catch (error) {
    console.error('Draft timeline GET error:', error);
    return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
  }
}
