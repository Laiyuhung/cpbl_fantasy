import { requireSelf, requireLeagueRole, isSiteAdmin, requireLeagueReadable, requireSiteAdmin } from '@/lib/server/auth'
import supabase from '@/lib/server/supabaseAdmin';
import { NextResponse } from 'next/server';
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots';
import { consumeQuota, attachQuotaToLeague, refundQuota } from '@/lib/server/leagueQuota';
import { validateDraftTime, draftSlotDbError } from '@/lib/shared/draftSlots';
import { validateSeasonDates } from '@/lib/shared/startScoringOptions';
import { TRADE_DEADLINE_OPTIONS, NO_TRADE_DEADLINE, isAllowedTradeDeadline } from '@/lib/shared/tradeDeadline';
import { MAX_STAT_CATEGORIES, statCategoriesError } from '@/lib/shared/statCategories';
import { loadReservedIds } from '@/lib/server/leagueJoin';
import { isLeagueAdminOf, checkRenewable, isMissingSchema, RENEW_SQL_HINT } from '@/lib/server/leagueRenew';
import { taiwanDateTimeToUtc } from '@/lib/shared/taiwanDate'
import { checkCreateLeagueOpen } from '@/lib/server/createLeagueGate'

// 依固定順序排列 Roster Positions，並把舊鍵 'Minor' 統一成 'NA'（讀寫都經過這裡）
const sortRosterPositions = normalizeRosterPositions;

// 前端送來的設定物件裡，這個選項的鍵（對應資料庫欄位 allow_injured_to_injury_slot）
const ALLOW_DIRECT_TO_NA_KEY = 'Allow non-major players from waivers or free agents to be added directly to the NA slot';

// 將 datetime-local 字串視為台灣時間 (+08:00) 存成 ISO（UTC）
const toTaiwanIso = (dt) => {
  if (!dt) return null;
  const [datePart, timePart] = dt.split('T');
  if (!datePart || !timePart) return null;
  const d = taiwanDateTimeToUtc(datePart, timePart);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

// 計算聯盟周次 (Fallback fallback logic if frontend doesn't provide it)
const generateLeagueSchedule = (startScoringOn, playoffsStart, playoffsType) => {
  const schedule = [];
  const maxWeeks = 23; // 总共可用周次（week_id 1-23）
  const reservedWeek = 23; // 保留周（补赛周）
  const maxRegularAndPlayoff = 21; // 例行赛+季后赛不能超过21周（留1周给补赛）

  // 解析日期 (格式: YYYY.M.D)
  const parseDate = (dateStr) => {
    if (!dateStr) return null;
    const parts = dateStr.split('.');
    if (parts.length !== 3) return null;
    return new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
  };

  const startDate = parseDate(startScoringOn);
  if (!startDate) return { schedule: [], error: null };

  let weekNumber = 1;
  let currentDate = new Date(startDate);

  // 計算例行賽周次
  const playoffDate = parseDate(playoffsStart);
  const endDate = playoffDate || new Date(startDate.getFullYear(), 8, 30);

  while (currentDate < endDate && weekNumber < reservedWeek) {
    const weekStart = new Date(currentDate);
    const weekEnd = new Date(currentDate);
    weekEnd.setDate(weekEnd.getDate() + 6);

    if (playoffDate && weekEnd >= playoffDate) {
      weekEnd.setTime(playoffDate.getTime() - 86400000);
    }

    schedule.push({
      week_number: weekNumber,
      week_type: 'regular_season',
      week_label: `Week ${weekNumber}`,
      week_start: weekStart.toISOString().split('T')[0],
      week_end: weekEnd.toISOString().split('T')[0],
    });

    weekNumber++;
    currentDate.setDate(currentDate.getDate() + 7);

    if (playoffDate && currentDate >= playoffDate) {
      break;
    }
  }

  // 計算季後賽周次
  if (playoffsStart && playoffsType && playoffsType !== 'No playoffs') {
    const teamsMatch = playoffsType.match(/^(\d+) teams/);
    const weeksMatch = playoffsType.match(/(\d+) weeks?$/);
    const playoffTeams = teamsMatch ? parseInt(teamsMatch[1]) : 0;
    const playoffWeeks = weeksMatch ? parseInt(weeksMatch[1]) : 0;

    let playoffLabels = [];
    if (playoffTeams === 2) {
      playoffLabels = ['Final'];
    } else if (playoffTeams === 4) {
      playoffLabels = ['Semifinal', 'Final'];
    } else if (playoffTeams >= 5 && playoffTeams <= 8) {
      playoffLabels = ['Quarterfinal', 'Semifinal', 'Final'];
    }

    // 在季后赛前插入补赛周
    if (weekNumber < reservedWeek) {
      schedule.push({
        week_number: weekNumber,
        week_type: 'makeup',
        week_label: 'Makeup Week',
        week_start: playoffDate.toISOString().split('T')[0],
        week_end: new Date(playoffDate.getTime() + 6 * 86400000).toISOString().split('T')[0],
      });
      weekNumber++;
    }

    let playoffCurrentDate = new Date(playoffDate);
    playoffCurrentDate.setDate(playoffCurrentDate.getDate() + 7); // 跳过补赛周

    for (let i = 0; i < playoffWeeks; i++) {
      const weekStart = new Date(playoffCurrentDate);
      const weekEnd = new Date(playoffCurrentDate);
      weekEnd.setDate(weekEnd.getDate() + 6);

      schedule.push({
        week_number: weekNumber,
        week_type: 'playoffs',
        week_label: playoffLabels[i] || `Playoff Week ${i + 1}`,
        week_start: weekStart.toISOString().split('T')[0],
        week_end: weekEnd.toISOString().split('T')[0],
      });

      weekNumber++;
      playoffCurrentDate.setDate(playoffCurrentDate.getDate() + 7);
    }
  }

  return { schedule };
};

// 積分制的項目權重必須是 -10～10 的數字（前端有擋，但不能只靠前端）
function hasInvalidWeights(categoryWeights) {
  if (!categoryWeights || typeof categoryWeights !== 'object') return false;
  for (const group of [categoryWeights.batter, categoryWeights.pitcher]) {
    if (!group || typeof group !== 'object') continue;
    for (const w of Object.values(group)) {
      const n = parseFloat(w);
      if (!Number.isFinite(n) || n < -10 || n > 10) return true;
    }
  }
  return false;
}

export async function POST(request) {
  try {
    const body = await request.json();
    const { settings, manager_id, categoryWeights, schedule: bodySchedule } = body;
    // 續開聯盟：renew_from＝舊聯盟編號、invite_manager_ids＝要邀請的舊成員
    const renewFrom = typeof body.renew_from === 'string' && body.renew_from ? body.renew_from : null;
    const inviteIds = [...new Set(Array.isArray(body.invite_manager_ids) ? body.invite_manager_ids.filter((x) => typeof x === 'string') : [])];

    if (settings?.general?.['Scoring Type'] === 'Head-to-Head Fantasy Points' && hasInvalidWeights(categoryWeights)) {
      return NextResponse.json({ success: false, error: '項目權重必須在 -10 到 10 之間' }, { status: 400 });
    }
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    if (!manager_id) {
      return NextResponse.json(
        { success: false, error: '缺少玩家 ID' },
        { status: 400 }
      );
    }

    // 「停用建立聯盟」開關：要在伺服器端擋（只灰掉按鈕擋不住直接呼叫 API）。續開聯盟另有 renew_enabled。
    {
      const gate = await checkCreateLeagueOpen({ userId: manager_id, renewFrom });
      if (!gate.ok) return NextResponse.json({ success: false, error: gate.error }, { status: gate.status });
    }

    // 先找到管理員 email，後續用來檢查可用額度
    const { data: managerData, error: managerError } = await supabase
      .from('managers')
      .select('name, email_address')
      .eq('manager_id', manager_id)
      .single();

    if (managerError || !managerData) {
      console.error('Manager not found:', managerError);
      return NextResponse.json(
        { success: false, error: '找不到管理員資料' },
        { status: 404 }
      );
    }

    // 賽季日期：開始計分日必須在可選清單內（取自 schedule_week）、季後賽要晚於開始計分日。
    // 以下的檢查都要在扣額度之前做，被擋下才不會白扣。
    {
      const seasonCheck = await validateSeasonDates(supabase, settings);
      if (!seasonCheck.ok) return NextResponse.json({ success: false, error: seasonCheck.error }, { status: seasonCheck.status });
    }
    // 交易截止日：必須是允許的選項（不能只靠前端的下拉選單）
    if (!isAllowedTradeDeadline(settings?.acquisitions?.['Trade Deadline'])) {
      return NextResponse.json({ success: false, error: `交易截止日必須是可選的日期（${TRADE_DEADLINE_OPTIONS.map((o) => (o === NO_TRADE_DEADLINE ? '無交易截止日' : o)).join('、')}）` }, { status: 400 });
    }

    // 網路選秀的時間：只能整點／半點、距離現在至少 48 小時，同一時段最多 2 個聯盟。
    if (settings?.general?.['Draft Type'] === 'Live Draft') {
      const check = await validateDraftTime(supabase, toTaiwanIso(settings.general['Live Draft Time']));
      if (!check.ok) return NextResponse.json({ success: false, error: check.error, conflicts: check.conflicts }, { status: check.status });
    }

    // 數據項目：打者、投手各至少 1 項、都是合法項目、合計最多 MAX_STAT_CATEGORIES（30）項（畫面也會限制，這裡不能只靠畫面）
    {
      const catError = statCategoriesError(settings?.scoring?.['Batter Stat Categories'], settings?.scoring?.['Pitcher Stat Categories']);
      if (catError) return NextResponse.json({ success: false, error: catError }, { status: 400 });
    }

    // 續開：必須是舊聯盟的管理員／共同管理員（或網站管理員）、舊聯盟已結束、還沒被續開過；邀請的人必須是舊聯盟的成員。
    // 這些檢查都要在扣額度之前做，被擋下才不會白扣。
    if (renewFrom) {
      let allowed = await isLeagueAdminOf(renewFrom, manager_id);
      const siteAdmin = await isSiteAdmin(manager_id, { fresh: true }).catch(() => false);
      if (!allowed) allowed = siteAdmin;
      if (!allowed) return NextResponse.json({ success: false, error: '只有舊聯盟的管理員或共同管理員可以續開聯盟' }, { status: 403 });
      const check = await checkRenewable(renewFrom, { isSiteAdmin: siteAdmin });
      if (!check.ok) return NextResponse.json({ success: false, error: check.error, reason: check.reason, renewed_to: check.renewed_to || null }, { status: check.status });
      if (inviteIds.length > 0) {
        const { data: oldMembers } = await supabase.from('league_members').select('manager_id').eq('league_id', renewFrom);
        const oldSet = new Set((oldMembers || []).map((m) => m.manager_id));
        if (inviteIds.some((id) => !oldSet.has(id) || id === manager_id)) {
          return NextResponse.json({ success: false, error: '只能邀請舊聯盟的其他成員' }, { status: 400 });
        }
        const maxTeamsForInvite = parseInt(settings?.general?.['Max Teams']);
        if (Number.isFinite(maxTeamsForInvite) && inviteIds.length + 1 > maxTeamsForInvite) {
          return NextResponse.json({ success: false, error: `邀請的人數（加上你）超過隊伍數上限 ${maxTeamsForInvite}` }, { status: 400 });
        }
      }
    }

    // 從額度帳本扣一點（原子操作；餘額不足會回 null）。後面建立失敗時會退回。續開聯盟不扣額度。
    const { ledgerId, error: quotaError } = renewFrom ? { ledgerId: null, error: null } : await consumeQuota(manager_id);
    if (quotaError) {
      console.error('Failed to consume quota:', quotaError);
      return NextResponse.json(
        { success: false, error: '查詢額度失敗' },
        { status: 500 }
      );
    }
    if (!renewFrom && !ledgerId) {
      return NextResponse.json(
        { success: false, error: '您的新增聯盟額度不足' },
        { status: 403 }
      );
    }

    // 準備數據
    const draftType = settings.general['Draft Type'];
    const leagueData = {
      // General
      league_name: settings.general['League Name'],
      draft_type: draftType,
      live_draft_pick_time: draftType === 'Live Draft' ? settings.general['Live Draft Pick Time'] : null,
      live_draft_time: draftType === 'Live Draft' ? toTaiwanIso(settings.general['Live Draft Time']) : null,
      max_teams: parseInt(settings.general['Max Teams']),
      scoring_type: settings.general['Scoring Type'],

      // Acquisitions
      trade_end_date: settings.acquisitions['Trade Deadline'],
      max_acquisitions_per_week: settings.acquisitions['Max Acquisitions per Week'],

      // Waivers
      waiver_players_unfreeze_time: settings.waivers['Waiver Players Time'],
      allow_injured_to_injury_slot: settings.waivers[ALLOW_DIRECT_TO_NA_KEY],
      post_draft_players_unfreeze_time: settings.waivers['Post Draft Waiver Time'],

      // Trading
      trade_review: settings.trading['Trade Review'],
      trade_reject_time: settings.trading['Trade Review'] === 'No review' ? null : settings.trading['Trade Reject Time'],
      trade_reject_percentage: settings.trading['Trade Review'] === 'No review' ? null : settings.trading['Trade Reject percentage needed'],

      // Roster
      min_innings_pitched_per_week: settings.roster['Min Innings pitched per team per week'],
      // 按預定義順序排列 roster_positions
      roster_positions: sortRosterPositions(settings.roster['Roster Positions']),

      // Foreigner Limits
      foreigner_on_team_limit: settings.roster['Foreigner On Team Limit'] === 'No limit' ? null : parseInt(settings.roster['Foreigner On Team Limit']),
      foreigner_active_limit: settings.roster['Foreigner Active Limit'] === 'No limit' ? null : parseInt(settings.roster['Foreigner Active Limit']),

      // Scoring
      start_scoring_on: settings.scoring['Start Scoring On'],
      // 直接塞入前端传来的数组，保持顺序
      batter_stat_categories: Array.isArray(settings.scoring['Batter Stat Categories'])
        ? JSON.parse(JSON.stringify(settings.scoring['Batter Stat Categories']))
        : [],
      pitcher_stat_categories: Array.isArray(settings.scoring['Pitcher Stat Categories'])
        ? JSON.parse(JSON.stringify(settings.scoring['Pitcher Stat Categories']))
        : [],

      // Playoffs
      playoffs: settings.playoffs['Playoffs'],
      playoffs_start: settings.playoffs['Playoffs'] === 'No playoffs' ? null : settings.playoffs['Playoffs start'],
      playoff_tie_breaker: settings.playoffs['Playoff/ranking Tie-Breaker'],
      playoff_reseeding: settings.playoffs['Playoffs'] === 'No playoffs' ? null : settings.playoffs['Playoff Reseeding'],
      lock_eliminated_teams: settings.playoffs['Playoffs'] === 'No playoffs' ? null : settings.playoffs['Lock Eliminated Teams'],

      // League
      make_league_publicly_viewable: settings.league['Make League Publicly Viewable'],
      invite_permissions: settings.league['Invite Permissions'],
      public_join_requires_approval: settings.league['Public Join Approval'] === 'Yes' ? 'Yes' : 'No',
      ...(renewFrom ? { renewed_from: renewFrom } : {}),
    };

    // 插入到資料庫
    const { data, error } = await supabase
      .from('league_settings')
      .insert([leagueData])
      .select();

    if (error) {
      console.error('Supabase error:', error);
      if (ledgerId) await refundQuota(ledgerId, '建立聯盟失敗（寫入聯盟設定時出錯），退回額度');
      // 資料庫在寫入當下擋下的選秀時段（兩人同時搶同一個空位）
      const slotError = draftSlotDbError(error);
      if (slotError) return NextResponse.json({ success: false, error: slotError.error }, { status: slotError.status });
      if (renewFrom && isMissingSchema(error)) return NextResponse.json({ success: false, error: RENEW_SQL_HINT }, { status: 503 });
      // 兩個人同時按續開：唯一索引會擋下第二個
      if (renewFrom && error.code === '23505') return NextResponse.json({ success: false, error: '這個聯盟已經續開過了', reason: 'renewed' }, { status: 409 });
      return NextResponse.json(
        { success: false, error: '保存失敗' },
        { status: 500 }
      );
    }

    // 建立預設狀態為 pre-draft
    const leagueId = data[0].league_id;
    if (ledgerId) await attachQuotaToLeague(ledgerId, leagueId);
    const { error: statusError } = await supabase
      .from('league_statuses')
      .insert([{ league_id: leagueId, status: 'pre-draft' }]);

    if (statusError) {
      console.error('Supabase status error:', statusError);
      return NextResponse.json(
        { success: false, error: '建立聯盟狀態失敗' },
        { status: 500 }
      );
    }

    // 將創建者加入 league_members 並設為 Commissioner（重用前面已查到的 managerData）
    const { error: memberError } = await supabase
      .from('league_members')
      .insert([{
        league_id: leagueId,
        manager_id: manager_id,
        nickname: managerData.name,
        role: 'Commissioner'
      }]);

    if (memberError) {
      console.error('Failed to add creator as Commissioner:', memberError);
      return NextResponse.json(
        { success: false, error: '加入聯盟成員失敗' },
        { status: 500 }
      );
    }

    // 生成並插入周次數據
    let scheduleData;
    if (bodySchedule && Array.isArray(bodySchedule) && bodySchedule.length > 0) {
      scheduleData = bodySchedule;
    } else {
      const { schedule: generated } = generateLeagueSchedule(
        settings.scoring['Start Scoring On'],
        settings.playoffs['Playoffs start'],
        settings.playoffs['Playoffs']
      );
      scheduleData = generated;
    }

    if (scheduleData && scheduleData.length > 0) {
      const scheduleRecords = scheduleData.map(week => ({
        league_id: leagueId,
        week_number: week.week_number,
        week_type: week.week_type,
        week_start: week.week_start,
        week_end: week.week_end,
        week_label: week.week_label
      }));

      const { error: scheduleInsertError } = await supabase
        .from('league_schedule')
        .insert(scheduleRecords);

      if (scheduleInsertError) {
        console.error('Supabase schedule error:', scheduleInsertError);
        console.warn('Failed to create league schedule:', scheduleInsertError.message);
      }
    }

    // 如果是 Head-to-Head Fantasy Points 模式，處理權重
    if (settings.general['Scoring Type'] === 'Head-to-Head Fantasy Points' && categoryWeights) {
      // 準備權重記錄
      const weightsToInsert = [];

      // 處理 batter 權重
      if (categoryWeights.batter && typeof categoryWeights.batter === 'object') {
        Object.entries(categoryWeights.batter).forEach(([categoryName, weight]) => {
          weightsToInsert.push({
            league_id: leagueId,
            category_type: 'batter',
            category_name: categoryName,
            weight: parseFloat(weight) || 1.0,
          });
        });
      }

      // 處理 pitcher 權重
      if (categoryWeights.pitcher && typeof categoryWeights.pitcher === 'object') {
        Object.entries(categoryWeights.pitcher).forEach(([categoryName, weight]) => {
          weightsToInsert.push({
            league_id: leagueId,
            category_type: 'pitcher',
            category_name: categoryName,
            weight: parseFloat(weight) || 1.0,
          });
        });
      }

      // 插入權重
      if (weightsToInsert.length > 0) {
        const { error: weightError } = await supabase
          .from('league_stat_category_weights')
          .insert(weightsToInsert);

        if (weightError) {
          console.error('Error inserting weights:', weightError);
          console.warn('Failed to save category weights:', weightError.message);
        }
      }
    }

    // 續開：把要邀請的人寫進邀請表（資料庫觸發器會自動通知對方）
    let invited = 0;
    let inviteError = null;
    if (renewFrom && inviteIds.length > 0) {
      const { error: invErr } = await supabase
        .from('league_invites')
        .insert(inviteIds.map((id) => ({ league_id: leagueId, manager_id: id, invited_by: manager_id })));
      if (invErr) {
        console.error('Failed to insert renew invites:', invErr);
        inviteError = isMissingSchema(invErr) ? RENEW_SQL_HINT : '聯盟已建立，但邀請寄送失敗，請到聯盟頁重新邀請';
      } else {
        invited = inviteIds.length;
      }
    }

    return NextResponse.json({
      success: true,
      message: renewFrom ? '聯盟續開成功！' : '聯盟建立成功！',
      league_id: leagueId,
      data: data[0],
      invited,
      inviteError,
    });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤，請稍後再試' },
      { status: 500 }
    );
  }
}

export async function PUT(request) {
  try {
    const body = await request.json();
    const { league_id, settings, categoryWeights, schedule: bodySchedule } = body;

    if (settings?.general?.['Scoring Type'] === 'Head-to-Head Fantasy Points' && hasInvalidWeights(categoryWeights)) {
      return NextResponse.json({ success: false, error: '項目權重必須在 -10 到 10 之間' }, { status: 400 });
    }

    if (!league_id) {
      return NextResponse.json(
        { success: false, error: '缺少聯盟 ID' },
        { status: 400 }
      );
    }

    // 只有該聯盟的主委／副主委可以修改設定
    const { errorResponse: roleError } = await requireLeagueRole(league_id);
    if (roleError) return roleError;

    // 賽季進行中（或已結束）的聯盟只允許修改名稱：其他欄位一律不動，也不重建賽程
    // （前端雖然會鎖欄位，但不能只靠前端，直接呼叫 API 一樣要擋）
    const { data: statusRow } = await supabase
      .from('league_statuses')
      .select('status')
      .eq('league_id', league_id)
      .maybeSingle();
    if (['in season', 'in-season', 'playoffs', 'post-season', 'finished'].includes(statusRow?.status)) {
      const newName = settings?.general?.['League Name'];
      if (typeof newName === 'string' && newName.trim()) {
        const { error: nameError } = await supabase
          .from('league_settings')
          .update({ league_name: newName.trim() })
          .eq('league_id', league_id);
        if (nameError) {
          return NextResponse.json({ success: false, error: '更新失敗' }, { status: 500 });
        }
      }
      return NextResponse.json({ success: true, league_id, onlyNameUpdated: true });
    }

    // Check if Max Teams is valid (not less than current member count)
    const newMaxTeams = parseInt(settings.general['Max Teams']);
    const { count, error: memberCountError } = await supabase
      .from('league_members')
      .select('*', { count: 'exact', head: true })
      .eq('league_id', league_id);

    if (!memberCountError && count !== null && newMaxTeams < count) {
      return NextResponse.json(
        { success: false, error: `聯盟隊伍數上限不能少於目前的成員人數（目前有 ${count} 位成員）` },
        { status: 400 }
      );
    }
    // 邀請中的人也占席位：上限不能少於 成員 + 邀請中
    if (!memberCountError && count !== null) {
      const reserved = (await loadReservedIds(league_id)).length;
      if (reserved > 0 && newMaxTeams < count + reserved) {
        return NextResponse.json(
          { success: false, error: `聯盟隊伍數上限不能少於 成員 + 邀請中 的人數（目前 ${count} 位成員 + ${reserved} 位邀請中）。請先取消邀請再調低` },
          { status: 400 }
        );
      }
    }

    // 檢查 Scoring Type 是否改變
    const { data: currentSettings } = await supabase
      .from('league_settings')
      .select('scoring_type, live_draft_time, start_scoring_on, playoffs_start, playoffs, trade_end_date, batter_stat_categories, pitcher_stat_categories')
      .eq('league_id', league_id)
      .single();

    // 賽季日期：開始計分日必須在可選清單內、季後賽要晚於開始計分日；兩個日期都沒改動就不檢查
    {
      const seasonCheck = await validateSeasonDates(supabase, settings, currentSettings);
      if (!seasonCheck.ok) return NextResponse.json({ success: false, error: seasonCheck.error }, { status: seasonCheck.status });
    }
    // 交易截止日：必須是允許的選項；沒有改動的舊值（例如 2026 的日期）不檢查
    {
      const newDeadline = settings?.acquisitions?.['Trade Deadline'];
      if (newDeadline !== currentSettings?.trade_end_date && !isAllowedTradeDeadline(newDeadline)) {
        return NextResponse.json({ success: false, error: `交易截止日必須是可選的日期（${TRADE_DEADLINE_OPTIONS.map((o) => (o === NO_TRADE_DEADLINE ? '無交易截止日' : o)).join('、')}）` }, { status: 400 });
      }
    }

    // 數據項目：項目有改動才檢查（打者、投手各至少 1 項、都是合法項目、合計最多 MAX_STAT_CATEGORIES（30）項）；沒改動的舊聯盟（例如當初選了 60 項）不重新檢查
    {
      const newB = settings?.scoring?.['Batter Stat Categories'], newP = settings?.scoring?.['Pitcher Stat Categories'];
      const unchanged = JSON.stringify(newB) === JSON.stringify(currentSettings?.batter_stat_categories) && JSON.stringify(newP) === JSON.stringify(currentSettings?.pitcher_stat_categories);
      if (!unchanged) {
        const catError = statCategoriesError(newB, newP);
        if (catError) return NextResponse.json({ success: false, error: catError }, { status: 400 });
      }
    }

    // 網路選秀的時間：只能整點／半點，同一時段最多 2 個聯盟（排除自己）。
    // 時間沒有改動就不重新檢查，這樣舊資料（例如舊規則排的 10:15）改其他設定時不會被卡住。
    if (settings?.general?.['Draft Type'] === 'Live Draft') {
      const newIso = toTaiwanIso(settings.general['Live Draft Time']);
      const unchanged = newIso && currentSettings?.live_draft_time && new Date(currentSettings.live_draft_time).getTime() === new Date(newIso).getTime();
      if (!unchanged) {
        const check = await validateDraftTime(supabase, newIso, league_id);
        if (!check.ok) return NextResponse.json({ success: false, error: check.error, conflicts: check.conflicts }, { status: check.status });
      }
    }

    const oldScoringType = currentSettings?.scoring_type;
    const newScoringType = settings.general['Scoring Type'];

    // 如果 Scoring Type 改變且舊的是 Head-to-Head Fantasy Points，刪除權重
    if (oldScoringType === 'Head-to-Head Fantasy Points' && newScoringType !== 'Head-to-Head Fantasy Points') {
      await supabase
        .from('league_stat_category_weights')
        .delete()
        .eq('league_id', league_id);
    }

    const draftType = settings.general['Draft Type'];
    const leagueData = {
      league_name: settings.general['League Name'],
      draft_type: draftType,
      live_draft_pick_time: draftType === 'Live Draft' ? settings.general['Live Draft Pick Time'] : null,
      live_draft_time: draftType === 'Live Draft' ? toTaiwanIso(settings.general['Live Draft Time']) : null,
      max_teams: parseInt(settings.general['Max Teams']),
      scoring_type: settings.general['Scoring Type'],

      trade_end_date: settings.acquisitions['Trade Deadline'],
      max_acquisitions_per_week: settings.acquisitions['Max Acquisitions per Week'],

      waiver_players_unfreeze_time: settings.waivers['Waiver Players Time'],
      allow_injured_to_injury_slot: settings.waivers[ALLOW_DIRECT_TO_NA_KEY],
      post_draft_players_unfreeze_time: settings.waivers['Post Draft Waiver Time'],

      trade_review: settings.trading['Trade Review'],
      trade_reject_time: settings.trading['Trade Review'] === 'No review' ? null : settings.trading['Trade Reject Time'],
      trade_reject_percentage: settings.trading['Trade Review'] === 'No review' ? null : settings.trading['Trade Reject percentage needed'],

      min_innings_pitched_per_week: settings.roster['Min Innings pitched per team per week'],
      // 按預定義順序排列 roster_positions
      roster_positions: sortRosterPositions(settings.roster['Roster Positions']),

      // Foreigner Limits
      foreigner_on_team_limit: settings.roster['Foreigner On Team Limit'] === 'No limit' ? null : parseInt(settings.roster['Foreigner On Team Limit']),
      foreigner_active_limit: settings.roster['Foreigner Active Limit'] === 'No limit' ? null : parseInt(settings.roster['Foreigner Active Limit']),

      start_scoring_on: settings.scoring['Start Scoring On'],
      // 完全覆盖，无视原有数据，保持前端传来的顺序
      batter_stat_categories: Array.isArray(settings.scoring['Batter Stat Categories'])
        ? JSON.parse(JSON.stringify(settings.scoring['Batter Stat Categories']))
        : [],
      pitcher_stat_categories: Array.isArray(settings.scoring['Pitcher Stat Categories'])
        ? JSON.parse(JSON.stringify(settings.scoring['Pitcher Stat Categories']))
        : [],

      playoffs: settings.playoffs['Playoffs'],
      playoffs_start: settings.playoffs['Playoffs'] === 'No playoffs' ? null : settings.playoffs['Playoffs start'],
      playoff_tie_breaker: settings.playoffs['Playoff/ranking Tie-Breaker'],
      playoff_reseeding: settings.playoffs['Playoffs'] === 'No playoffs' ? null : settings.playoffs['Playoff Reseeding'],
      lock_eliminated_teams: settings.playoffs['Playoffs'] === 'No playoffs' ? null : settings.playoffs['Lock Eliminated Teams'],

      make_league_publicly_viewable: settings.league['Make League Publicly Viewable'],
      invite_permissions: settings.league['Invite Permissions'],
      public_join_requires_approval: settings.league['Public Join Approval'] === 'Yes' ? 'Yes' : 'No',
    };

    const { data, error } = await supabase
      .from('league_settings')
      .update(leagueData)
      .eq('league_id', league_id)
      .select()
      .single();

    if (error) {
      console.error('Supabase error:', error);
      // 資料庫在寫入當下擋下的選秀時段（兩人同時搶同一個空位）
      const slotError = draftSlotDbError(error);
      if (slotError) return NextResponse.json({ success: false, error: slotError.error }, { status: slotError.status });
      return NextResponse.json(
        { success: false, error: '更新失敗' },
        { status: 500 }
      );
    }

    // 刪除舊的周次數據
    await supabase
      .from('league_schedule')
      .delete()
      .eq('league_id', league_id);

    // 重新生成並插入周次數據
    let scheduleData;
    if (bodySchedule && Array.isArray(bodySchedule) && bodySchedule.length > 0) {
      scheduleData = bodySchedule;
    } else {
      const { schedule: generated } = generateLeagueSchedule(
        settings.scoring['Start Scoring On'],
        settings.playoffs['Playoffs start'],
        settings.playoffs['Playoffs']
      );
      scheduleData = generated;
    }

    if (scheduleData && scheduleData.length > 0) {
      const scheduleRecords = scheduleData.map(week => ({
        league_id: league_id,
        week_number: week.week_number,
        week_type: week.week_type,
        week_start: week.week_start,
        week_end: week.week_end,
        week_label: week.week_label
      }));

      const { error: scheduleInsertError } = await supabase
        .from('league_schedule')
        .insert(scheduleRecords);

      if (scheduleInsertError) {
        console.error('Supabase schedule error:', scheduleInsertError);
        console.warn('Failed to update league schedule:', scheduleInsertError.message);
      }
    }

    // 如果是 Head-to-Head Fantasy Points 模式，處理權重
    if (newScoringType === 'Head-to-Head Fantasy Points' && categoryWeights) {
      // 先刪除舊的權重
      await supabase
        .from('league_stat_category_weights')
        .delete()
        .eq('league_id', league_id);

      // 準備新的權重記錄
      const weightsToInsert = [];

      // 處理 batter 權重
      if (categoryWeights.batter && typeof categoryWeights.batter === 'object') {
        Object.entries(categoryWeights.batter).forEach(([categoryName, weight]) => {
          weightsToInsert.push({
            league_id: league_id,
            category_type: 'batter',
            category_name: categoryName,
            weight: parseFloat(weight) || 1.0,
          });
        });
      }

      // 處理 pitcher 權重
      if (categoryWeights.pitcher && typeof categoryWeights.pitcher === 'object') {
        Object.entries(categoryWeights.pitcher).forEach(([categoryName, weight]) => {
          weightsToInsert.push({
            league_id: league_id,
            category_type: 'pitcher',
            category_name: categoryName,
            weight: parseFloat(weight) || 1.0,
          });
        });
      }

      // 插入新的權重
      if (weightsToInsert.length > 0) {
        const { error: weightError } = await supabase
          .from('league_stat_category_weights')
          .insert(weightsToInsert);

        if (weightError) {
          console.error('Error inserting weights:', weightError);
          console.warn('Failed to save category weights:', weightError.message);
        }
      }
    }

    return NextResponse.json({
      success: true,
      message: '聯盟設定已更新！',
      league_id,
      data,
    });
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤，請稍後再試' },
      { status: 500 }
    );
  }
}

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const leagueId = searchParams.get('league_id');

    if (leagueId) {
      // 成員、網站管理員、公開聯盟、被邀請的人才能讀（#69）
      const { errorResponse: readError } = await requireLeagueReadable(leagueId, { allowInvited: true });
      if (readError) return readError;
      // 取得特定聯盟的設定
      const { data, error } = await supabase
        .from('league_settings')
        .select('*')
        .eq('league_id', leagueId)
        .single();

      if (error) {
        return NextResponse.json(
          { success: false, error: '找不到聯盟設定' },
          { status: 404 }
        );
      }

      // 重新排序 roster_positions（因为 PostgreSQL jsonb 会按字典序存储）
      if (data.roster_positions) {
        data.roster_positions = sortRosterPositions(data.roster_positions);
      }

      // 取得狀態（若沒有就回傳 null）
      const { data: statusData, error: statusError } = await supabase
        .from('league_statuses')
        .select('status')
        .eq('league_id', leagueId)
        .single();

      const status = statusError ? null : statusData?.status ?? null;

      return NextResponse.json({ success: true, data, status });
    } else {
      // 列出所有聯盟：只有網站管理員（#69）
      const { errorResponse: adminError } = await requireSiteAdmin();
      if (adminError) return adminError;
      const { data, error } = await supabase
        .from('league_settings')
        .select('league_id, league_name, created_at, updated_at')
        .order('created_at', { ascending: false });

      if (error) {
        return NextResponse.json(
          { success: false, error: '取得資料失敗' },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true, data });
    }
  } catch (error) {
    console.error('Server error:', error);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤，請稍後再試' },
      { status: 500 }
    );
  }
}