'use client';
import { isYes } from '@/lib/shared/leagueSettings';
import { DRAFT_RESET_STATUS } from '@/lib/shared/draftReset';
import TradeProposalDialog from '@/components/TradeProposalDialog';
import PageLoader from '@/components/PageLoader';

import { useEffect, useState, useRef, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import CpblScheduleWidget from '@/components/CpblScheduleWidget';
import LeagueDailyRoster from './LeagueDailyRoster';
import PlayerDetailModal from '@/components/PlayerDetailModal';
import { isLeagueAdminRole } from '@/lib/shared/roles';
import { isDraftLocalTime, minDraftTimeLocal } from '@/lib/shared/draftSlots';
import { SectionHeading, GHOST_BUTTON, translateWeekLabel } from '@/components/overview/shared';
import LeagueHero from '@/components/overview/LeagueHero';
import MatchupSection from '@/components/overview/MatchupSection';
import StandingsSection from '@/components/overview/StandingsSection';
import ActivityFeed from '@/components/overview/ActivityFeed';
import FinalStandingsCard from '@/components/overview/FinalStandingsCard';
import HistoryLinkBanner from '@/components/history/HistoryLinkBanner';
import DraftPanel from '@/components/overview/DraftPanel';
import PlayoffBracket from '@/components/overview/PlayoffBracket';
import DraftResetPanel from '@/components/overview/DraftResetPanel';
import JoinRequestsPanel from '@/components/overview/JoinRequestsPanel';
import InvitesPanel from '@/components/overview/InvitesPanel';
import RenewBanner from '@/components/overview/RenewBanner';
import MemberGrid from '@/components/overview/MemberGrid';
import ScheduleTable from '@/components/overview/ScheduleTable';
import FinalizeReminderModal from '@/components/overview/FinalizeReminderModal';
import { getLeagueOverview } from '@/lib/client/leagueOverviewClient';
import { isTradeDeadlinePassed as isDeadlinePassed } from '@/lib/shared/tradeDeadline';
import { notify } from '@/lib/client/notice';
import usePlayerTransactions from '@/hooks/usePlayerTransactions';
import { shiftToTaiwan } from '@/lib/shared/taiwanDate'
import { isForeigner } from '@/lib/shared/playerStatus'

// Playoff Bracket Cards Component
const PlayoffTreeDiagram = ({ playoffType, playoffReseeding, currentWeekLabel, participantCount, realMatchups, members, brackets = [], playoffSeeds = [], eliminated = [] }) => {
  const groupedBracketRows = useMemo(() => {
    if (!Array.isArray(brackets) || brackets.length === 0) return [];

    const groups = new Map();
    brackets.forEach((row) => {
      // 過濾掉 bye 類型的記錄
      if (String(row.bracket_type || '').toLowerCase() === 'bye') return;

      const roundNumber = Number(row.round_number) || 0;
      if (!groups.has(roundNumber)) groups.set(roundNumber, []);
      groups.get(roundNumber).push(row);
    });

    return Array.from(groups.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([roundNumber, rows]) => ({
        roundNumber,
        rows: rows.slice().sort((left, right) => {
          const labelLeft = String(left.bracket_label || '');
          const labelRight = String(right.bracket_label || '');
          if (labelLeft !== labelRight) return labelLeft.localeCompare(labelRight);

          const seedLeft = Number(left.manager_a_seed ?? Number.MAX_SAFE_INTEGER);
          const seedRight = Number(right.manager_a_seed ?? Number.MAX_SAFE_INTEGER);
          if (seedLeft !== seedRight) return seedLeft - seedRight;

          return String(left.matchup_id || '').localeCompare(String(right.matchup_id || ''));
        }),
      }));
  }, [brackets]);

  const matchupById = useMemo(() => {
    const map = new Map();
    (Array.isArray(realMatchups) ? realMatchups : []).forEach((row) => {
      if (row?.id) {
        map.set(String(row.id), row);
      }
    });
    return map;
  }, [realMatchups]);

  const getManagerById = (managerId) => members?.find((member) => String(member.manager_id) === String(managerId)) || null;

  const getManagerName = (managerId) => {
    const member = getManagerById(managerId);
    return member?.nickname || member?.manager_name || member?.managers?.name || managerId || 'TBD';
  };

  const getSeedByManagerId = (managerId) => {
    const seedRecord = playoffSeeds?.find(s => String(s.manager_id) === String(managerId));
    return seedRecord?.seed ?? null;
  };

  const isEliminated = (managerId) => {
    return eliminated?.some(e => String(e.manager_id) === String(managerId));
  };

  const formatScore = (value) => {
    if (value === null || value === undefined || value === '') return '-';
    const numberValue = Number(value);
    return Number.isFinite(numberValue) ? numberValue.toFixed(1) : String(value);
  };

  const renderParticipant = (label, seed, matchupRow, side, isByeMatchup) => {
    const isBye = isByeMatchup && side === 'b';
    const managerId = side === 'a' ? matchupRow?.manager_id_a : matchupRow?.manager_id_b;
    const score = side === 'a' ? matchupRow?.score_a : matchupRow?.score_b;
    const customSeed = getSeedByManagerId(managerId);

    if (isBye) {
      return (
        <div className="rounded-2xl border px-3 py-3 border-beige-300 bg-white dark:border-white/10 dark:bg-slate-950/40">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                <span className="inline-flex items-center rounded-full border border-red-500/40 bg-red-500/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.18em] text-red-700 dark:border-red-400/30 dark:text-red-200">
                  輪空
                </span>
              </div>
              <div className="truncate text-sm font-black text-slate-900 dark:text-white">
                -
              </div>
            </div>
            <div className="shrink-0 text-right">
              <div className="mt-2 text-lg font-black text-slate-400 tabular-nums">
                —
              </div>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="rounded-2xl border px-3 py-3 border-beige-300 bg-white dark:border-white/10 dark:bg-slate-950/40">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="inline-flex items-center rounded-full border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-black tracking-[0.18em] text-cyan-800 dark:border-cyan-400/30 dark:text-cyan-200">
                第 {customSeed ?? '-'} 種子
              </span>
            </div>
            <div className="truncate text-sm font-black text-slate-900 dark:text-white">
              {getManagerName(managerId)}
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="mt-2 text-lg font-black text-cyan-700 dark:text-cyan-300 tabular-nums">
              {formatScore(score)}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="mt-10 rounded-[2rem] border border-beige-300 bg-beige-100 p-4 sm:p-6 shadow-sm dark:border-white/10 dark:bg-gradient-to-br dark:from-slate-950 dark:via-slate-900 dark:to-slate-950 dark:shadow-xl">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between mb-6">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500 to-sky-600 shadow-lg shadow-cyan-500/25">
            <svg className="h-6 w-6 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tracking-[0.16em]">季後賽對戰圖</h2>
              <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.18em] ${playoffReseeding === 'Yes' ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-800 dark:border-cyan-400/30 dark:text-cyan-200' : 'border-sky-500/40 bg-sky-500/10 text-sky-800 dark:border-sky-400/30 dark:text-sky-200'}`}>
                {playoffReseeding === 'Yes' ? '重新排種' : '固定種子'}
              </span>
            </div>
            <p className="mt-1 text-xs font-semibold uppercase tracking-[0.22em] text-slate-500 dark:text-white/40">
              {currentWeekLabel || '對戰圖總覽'}
            </p>
          </div>
        </div>
      </div>

      {groupedBracketRows.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-beige-300 bg-white px-6 py-12 text-center text-sm text-slate-500 dark:border-white/10 dark:bg-white/5 dark:text-white/45">
          尚無季後賽對戰資料。
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-2 2xl:grid-cols-3">
          {groupedBracketRows.map((group) => {
            const activeStage = String(currentWeekLabel || '').trim().toLowerCase();

            return (
              <Card key={group.roundNumber} className="overflow-hidden border-beige-300 bg-white text-slate-900 shadow-sm dark:border-white/10 dark:bg-white/5 dark:text-white dark:shadow-[0_18px_50px_rgba(0,0,0,0.28)] dark:backdrop-blur-md">
                <CardHeader className="border-b border-beige-300 bg-beige-200/60 pb-4 dark:border-white/10 dark:bg-gradient-to-r dark:from-white/5 dark:to-transparent">
                  <CardTitle className="text-lg font-black text-cyan-700 dark:text-cyan-200 uppercase tracking-[0.18em]">
                    {translateWeekLabel(group.rows.find(row => String(row.bracket_type || '').toLowerCase() !== 'bye')?.bracket_label) || `第 ${group.roundNumber} 輪`}
                  </CardTitle>
                </CardHeader>

                <CardContent className="space-y-4 p-4 sm:p-5">
                  {group.rows.map((row) => {
                    const isBye = String(row.bracket_type || '').toLowerCase() === 'bye';
                    const matchupRow = row.matchup_id ? matchupById.get(String(row.matchup_id)) || null : null;

                    return (
                      <div key={row.id || row.matchup_id} className={`rounded-3xl border p-4 ${isBye ? 'border-amber-400/30 bg-amber-500/10 dark:border-amber-400/20 dark:bg-amber-500/5' : 'border-beige-300 bg-beige-100 dark:border-white/10 dark:bg-slate-950/50'}`}>
                        <div className="flex items-start justify-between gap-3 mb-4">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center rounded-full border border-beige-300 bg-white px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-slate-600 dark:border-white/10 dark:bg-white/5 dark:text-white/70">
                                {translateWeekLabel(row.bracket_label) || `第 ${group.roundNumber} 輪`}
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="space-y-3">
                          {renderParticipant('A 隊', row.manager_a_seed, matchupRow || {}, 'a', isBye)}
                          {renderParticipant('B 隊', row.manager_b_seed, matchupRow || {}, 'b', isBye)}
                        </div>

                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default function LeaguePage() {
  const params = useParams();
  const router = useRouter();
  const leagueId = params.leagueId;

  const [leagueSettings, setLeagueSettings] = useState(null);
  const [scheduleData, setScheduleData] = useState([]);
  const [members, setMembers] = useState([]);
  const [playoffBrackets, setPlayoffBrackets] = useState([]);
  const [playoffMatchups, setPlayoffMatchups] = useState([]);
  const [playoffSeeds, setPlayoffSeeds] = useState([]);
  const [playoffPlan, setPlayoffPlan] = useState(null);
  const [eliminated, setEliminated] = useState([]);
  const [lockEliminatedTeams, setLockEliminatedTeams] = useState('No');
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [error, setError] = useState('');
  const [leagueStatus, setLeagueStatus] = useState('');
  const [currentUserRole, setCurrentUserRole] = useState('');
  const [myManagerId, setMyManagerId] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [maxTeams, setMaxTeams] = useState(0);
  const [invitePermissions, setInvitePermissions] = useState('');
  const [showCopied, setShowCopied] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const [draftTimeStatus, setDraftTimeStatus] = useState('loading'); // loading, upcoming, passed
  const [weekDropdownOpen, setWeekDropdownOpen] = useState(false);
  const weekDropdownRef = useRef(null);

  // Draft reset state
  const [draftResetNeeded, setDraftResetNeeded] = useState(false);
  const [draftResetReason, setDraftResetReason] = useState('');
  const [newDraftTime, setNewDraftTime] = useState('');
  const [draftResetError, setDraftResetError] = useState('');
  const [draftResetConflicts, setDraftResetConflicts] = useState([]);
  const [draftResetSaving, setDraftResetSaving] = useState(false);
  const [draftResetSuccess, setDraftResetSuccess] = useState(false);
  const [showFinalizeReminder, setShowFinalizeReminder] = useState(false);
  const [bootstrapHasStandings, setBootstrapHasStandings] = useState(false);
  const [bootstrapHasTransactions, setBootstrapHasTransactions] = useState(false);
  const [bootstrapHasWatched, setBootstrapHasWatched] = useState(false);
  const [bootstrapReady, setBootstrapReady] = useState(false);
  const [todayDate, setTodayDate] = useState('');
  const [todayScheduleGames, setTodayScheduleGames] = useState([]);
  const [dailyRosterOwnerships, setDailyRosterOwnerships] = useState([]);
  const [dailyRosterStartingStatus, setDailyRosterStartingStatus] = useState(null);

  // Elimination check function
  const isCurrentUserEliminated = () => {
    const lockEnabled = isYes(lockEliminatedTeams);
    const userIsEliminated = eliminated?.some(e => String(e.manager_id) === String(myManagerId));
    return lockEnabled && userIsEliminated;
  };

  // Fetch draft reset status
  useEffect(() => {
    // 被重置的選秀：聯盟狀態是 pre-draft、選秀時間被清空（由 API 依資料判斷，見 lib/shared/draftReset.js，#219）
    if (!leagueId || leagueStatus !== DRAFT_RESET_STATUS) {
      setDraftResetNeeded(false);
      return;
    }

    const checkDraftReset = async () => {
      try {
        const res = await fetch(`/api/league/${leagueId}/draft-reset`);
        const data = await res.json();
        if (data.success && data.needsReset) {
          setDraftResetNeeded(true);
          setDraftResetReason(data.resetRecord?.reset_reason || '');
        }
      } catch (e) {
        console.error('Failed to check draft reset:', e);
      }
    };
    checkDraftReset();
  }, [leagueId, leagueStatus]);

  useEffect(() => {
    const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
    const userId = cookie?.split('=')[1];
    if (userId) setMyManagerId(userId);
  }, []);

  useEffect(() => {
    if (!loading && leagueStatus === 'pre-draft' && !leagueSettings?.is_finalized) {
      setShowFinalizeReminder(true);
    }
  }, [loading, leagueStatus, leagueSettings?.is_finalized]);

  const [currentWeek, setCurrentWeek] = useState(1);
  const [matchups, setMatchups] = useState([]);
  const [matchupsLoading, setMatchupsLoading] = useState(true);
  const [standings, setStandings] = useState([]);
  const [standingsLoading, setStandingsLoading] = useState(true);
  const [liveMode, setLiveMode] = useState(false);
  const [liveStandings, setLiveStandings] = useState([]);
  const [finalStandings, setFinalStandings] = useState([]);
  const [finalStandingsLoading, setFinalStandingsLoading] = useState(true);
  const [liveStandingsLoading, setLiveStandingsLoading] = useState(false);
  const [weeklyAddMap, setWeeklyAddMap] = useState({});
  const [transactions, setTransactions] = useState([]);
  const [waiverResults, setWaiverResults] = useState([]);
  const [transLoading, setTransLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('transactions'); // 'transactions' | 'waivers'
  const [viewAll, setViewAll] = useState(false);
  const [showTieBreakRules, setShowTieBreakRules] = useState(false);
  const [showWeekRule, setShowWeekRule] = useState(false);
  const [selectedPlayerModal, setSelectedPlayerModal] = useState(null);
  const [seasonYear, setSeasonYear] = useState(new Date().getFullYear());
  const [tradeEndDate, setTradeEndDate] = useState(null);
  const [showTradeModal, setShowTradeModal] = useState(false);
  const [tradeTargetManagerId, setTradeTargetManagerId] = useState(null);
  const [selectedMyPlayers, setSelectedMyPlayers] = useState([]);
  const [selectedTheirPlayers, setSelectedTheirPlayers] = useState([]);
  const [tradeLoading, setTradeLoading] = useState(false);
  const [isFetchingTradeData, setIsFetchingTradeData] = useState(false);
  const [tradeMyRoster, setTradeMyRoster] = useState([]);
  const [tradeTheirRoster, setTradeTheirRoster] = useState([]);
  const [showTradeSuccessNotification, setShowTradeSuccessNotification] = useState(false);
  const [showTradeErrorNotification, setShowTradeErrorNotification] = useState(false);
  const [tradeSuccessMessage, setTradeSuccessMessage] = useState({ title: '', description: '' });
  const [tradeErrorMessage, setTradeErrorMessage] = useState({ title: '', description: '' });

  // Watch state
  const [watchedPlayerIds, setWatchedPlayerIds] = useState(new Set());

  // Fetch watched players
  useEffect(() => {
    if (!bootstrapReady || !leagueId || !myManagerId || bootstrapHasWatched) return;
    const fetchWatched = async () => {
      try {
        const res = await fetch(`/api/watched?league_id=${leagueId}&manager_id=${myManagerId}`);
        const data = await res.json();
        if (data.success && data.watchedIds) {
          setWatchedPlayerIds(new Set(data.watchedIds));
        }
      } catch (e) {
        console.error('Failed to fetch watched players:', e);
      }
    };
    fetchWatched();
  }, [bootstrapReady, leagueId, myManagerId, bootstrapHasWatched]);

  // Toggle watch handler (optimistic update)
  const handleToggleWatch = async (player, isCurrentlyWatched) => {
    if (!myManagerId || !player?.player_id) return;

    // Optimistic update - update UI immediately
    if (isCurrentlyWatched) {
      setWatchedPlayerIds(prev => {
        const next = new Set(prev);
        next.delete(player.player_id);
        return next;
      });
    } else {
      setWatchedPlayerIds(prev => new Set(prev).add(player.player_id));
    }

    try {
      const res = await fetch('/api/watched', {
        method: isCurrentlyWatched ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ league_id: leagueId, manager_id: myManagerId, player_id: player.player_id })
      });
      const data = await res.json();
      if (!data.success) {
        // Rollback on failure
        if (isCurrentlyWatched) {
          setWatchedPlayerIds(prev => new Set(prev).add(player.player_id));
        } else {
          setWatchedPlayerIds(prev => {
            const next = new Set(prev);
            next.delete(player.player_id);
            return next;
          });
        }
      }
    } catch (e) {
      console.error('Failed to toggle watch:', e);
      // Rollback on error
      if (isCurrentlyWatched) {
        setWatchedPlayerIds(prev => new Set(prev).add(player.player_id));
      } else {
        setWatchedPlayerIds(prev => {
          const next = new Set(prev);
          next.delete(player.player_id);
          return next;
        });
      }
    }
  };

  const formatWeeklyAdds = (managerId) => {
    const data = weeklyAddMap?.[managerId];
    if (!data) return '-';

    const usage = Number.isFinite(Number(data.usage)) ? Number(data.usage) : 0;
    const rawLimit = data.limit;
    const limit = rawLimit === 'No Maximum' ? '∞' : rawLimit;
    return `${usage}/${limit}`;
  };

  const parseWinsLosses = (team) => {
    if (!team) return null;

    const directWins = Number(team.wins ?? team.w ?? team.win ?? team.total_wins);
    const directLosses = Number(team.losses ?? team.l ?? team.loss ?? team.total_losses);
    if (Number.isFinite(directWins) && Number.isFinite(directLosses)) {
      return { wins: directWins, losses: directLosses };
    }

    const record = String(team.record_display || '').trim();
    const match = record.match(/^(\d+)\s*-\s*(\d+)/);
    if (!match) return null;

    return {
      wins: Number(match[1]),
      losses: Number(match[2]),
    };
  };

  const displayedStandings = liveMode ? liveStandings : standings;

  const leaderRecord = useMemo(() => {
    if (!Array.isArray(displayedStandings) || displayedStandings.length === 0) return null;

    const top = displayedStandings.find((s) => Number(s.rank) === 1) || displayedStandings[0];
    return parseWinsLosses(top);
  }, [displayedStandings]);

  const getGamesBehindValue = (team) => {
    if (!leaderRecord) return '-';

    const parsed = parseWinsLosses(team);
    if (!parsed) return '-';

    const gb = ((leaderRecord.wins - parsed.wins) + (parsed.losses - leaderRecord.losses)) / 2;
    if (!Number.isFinite(gb)) return '-';
    if (Math.abs(gb) < 0.000001) return 'LEADER';
    return gb.toFixed(1);
  };

  useEffect(() => {
    if (!leagueId) return;

    const silent = reloadTick > 0; // 核准加入申請後的重新載入：不閃整頁載入畫面
    const fetchLeagueData = async () => {
      if (!silent) {
        setLoading(true);
        setError('');
        setBootstrapReady(false);
        setBootstrapHasStandings(false);
        setBootstrapHasTransactions(false);
        setBootstrapHasWatched(false);
      }

      try {
        const result = await getLeagueOverview(leagueId, { forceRefresh: silent }); // 核准申請後要略過快取，才會看到新成員
        setIsAdmin(Boolean(result.user?.is_admin ?? result.user?.isAdmin ?? false));

        if (result.success) {
          setLeagueSettings(result.league);
          setScheduleData(result.schedule || []);
          setMembers(result.members || []);
          setPlayoffBrackets(Array.isArray(result.brackets) ? result.brackets : []);
          setPlayoffSeeds(Array.isArray(result.playoffSeeds) ? result.playoffSeeds : []);
          setEliminated(Array.isArray(result.eliminated) ? result.eliminated : []);
          setLockEliminatedTeams(result.lockEliminatedTeams || 'No');
          setTodayDate(result.todayDate || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' }));
          setTodayScheduleGames(Array.isArray(result.todayScheduleGames) ? result.todayScheduleGames : []);
          setDailyRosterOwnerships(Array.isArray(result.ownerships) ? result.ownerships : []);
          setDailyRosterStartingStatus(result.startingStatus || null);
          setTradeEndDate(result.league?.trade_end_date || null);
          if (result.league?.start_scoring_on) {
            const parts = String(result.league.start_scoring_on).split('.');
            if (parts.length > 0) {
              const year = parseInt(parts[0], 10);
              if (!Number.isNaN(year)) setSeasonYear(year);
            }
          }
          const status = result.status || 'unknown';
          setLeagueStatus(status);
          setMaxTeams(result.maxTeams || 0);
          setInvitePermissions(result.invitePermissions || 'commissioner only');

          // Initialize Current Week logic
          if (status === 'post-draft & pre-season' || status === 'in season' || status === 'playoffs' || status === 'finished') {
            let week = 1;
            
            // For finished status, default to last week
            if (status === 'finished' && result.schedule && result.schedule.length > 0) {
              week = result.schedule[result.schedule.length - 1].week_number;
            } else {
              // Get current date in Taiwan timezone (UTC+8)
              const now = new Date();
              // Convert to Taiwan time by adding 8 hours to UTC
              const taiwanTime = shiftToTaiwan(now);

              // Find grid week based on Taiwan time
              if (result.schedule && result.schedule.length > 0) {
                const schedule = result.schedule;

                // Parse dates and convert to Taiwan timezone for comparison
                const getDateInTaiwan = (dateStr) => {
                  return shiftToTaiwan(dateStr);
                };

                const firstWeekStart = getDateInTaiwan(schedule[0].week_start);
                const lastWeekEnd = getDateInTaiwan(schedule[schedule.length - 1].week_end);

                // If before first week, use week 1
                if (taiwanTime < firstWeekStart) {
                  week = 1;
                }
                // If after last week, use last week
                else if (taiwanTime > lastWeekEnd) {
                  week = schedule[schedule.length - 1].week_number;
                }
                // Find current week
                else {
                  const current = schedule.find(w => {
                    const weekStart = getDateInTaiwan(w.week_start);
                    const weekEnd = getDateInTaiwan(w.week_end);
                    // Set end of day for week_end comparison
                    weekEnd.setUTCHours(23, 59, 59, 999);
                    return taiwanTime >= weekStart && taiwanTime <= weekEnd;
                  });

                  if (current) {
                    week = current.week_number;
                  }
                }
              }
            }
            if (typeof result.currentWeek === 'number') {
              week = result.currentWeek;
            }

            setCurrentWeek(week);

            if (Array.isArray(result.matchups)) {
              setMatchups(result.matchups);
              setMatchupsLoading(false);
            } else {
              // Fetch matchups for this default week will be triggered by another effect or called here
              fetchMatchups(week);
            }
          }

          if (Array.isArray(result.standings)) {
            setStandings(result.standings);
            setStandingsLoading(false);
            setBootstrapHasStandings(true);
          }

          // Initialize liveStandings from bootstrap
          if (Array.isArray(result.liveStandings)) {
            setLiveStandings(result.liveStandings);
          }

          if (Array.isArray(result.transactions) || Array.isArray(result.waivers)) {
            setTransactions(result.transactions || []);
            setWaiverResults(result.waivers || []);
            setTransLoading(false);
            setBootstrapHasTransactions(true);
          }

          if (Array.isArray(result.watchedIds)) {
            setWatchedPlayerIds(new Set(result.watchedIds));
            setBootstrapHasWatched(true);
          }


          // 获取当前用户的权限
          const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
          const currentUserId = cookie?.split('=')[1];
          if (currentUserId) {
            const currentMember = result.members?.find(m => m.manager_id === currentUserId);
            setCurrentUserRole(currentMember?.role || 'member');
          }
        } else {
          setError('讀取聯盟資料失敗');
        }
      } catch (err) {
        console.error('Unexpected error:', err);
        setError('發生未預期的錯誤');
      } finally {
        setLoading(false);
        setBootstrapReady(true);
      }
    };

    fetchLeagueData();
  }, [leagueId, reloadTick]);

  useEffect(() => {
    if (!leagueId || !Array.isArray(playoffBrackets) || playoffBrackets.length === 0) {
      setPlayoffMatchups([]);
      return;
    }

    let isCancelled = false;

    const fetchPlayoffMatchups = async () => {
      const matchupIds = [...new Set(playoffBrackets.map((row) => row.matchup_id).filter(Boolean))];
      if (matchupIds.length === 0) {
        setPlayoffMatchups([]);
        return;
      }

      let data = null;
      let error = null;
      try {
        const res = await fetch(`/api/league/${leagueId}/playoff-matchups?ids=${encodeURIComponent(matchupIds.join(','))}`);
        const json = await res.json();
        if (res.ok && json.success) data = json.matchups;
        else error = json.error || 'failed';
      } catch (e) {
        error = e;
      }

      if (isCancelled) return;

      if (error) {
        console.error('Failed to fetch playoff matchups:', error);
        setPlayoffMatchups([]);
        return;
      }

      setPlayoffMatchups(data || []);
    };

    fetchPlayoffMatchups();

    return () => {
      isCancelled = true;
    };
  }, [leagueId, playoffBrackets]);

  // 季後賽＋排名賽對戰圖（資料庫函式 playoff_plan：就算還沒開打也有完整賽程；函式還沒建立或失敗就退回舊版對戰圖）
  const hasPlayoffs = !!leagueSettings?.playoffs && leagueSettings.playoffs !== 'No playoffs';
  useEffect(() => {
    if (!leagueId || !hasPlayoffs) { setPlayoffPlan(null); return; }
    let cancelled = false;
    fetch(`/api/league/${leagueId}/playoff-plan`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => { if (!cancelled) setPlayoffPlan(json?.success ? json.plan : null); })
      .catch(() => { if (!cancelled) setPlayoffPlan(null); });
    return () => { cancelled = true; };
  }, [leagueId, hasPlayoffs, leagueStatus, currentWeek]);

  useEffect(() => {
    if (!bootstrapReady || !leagueId || standings.length === 0) return;

    const fetchWeeklyAddsForStandings = async () => {
      try {
        const managerIds = [...new Set(standings.map((s) => s.manager_id).filter(Boolean))];
        if (managerIds.length === 0) {
          setWeeklyAddMap({});
          return;
        }

        const res = await fetch(`/api/league/${leagueId}/acquisitions/bulk`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ manager_ids: managerIds }),
        });
        const data = await res.json();

        if (data?.success && data.acquisitionsByManager) {
          setWeeklyAddMap(data.acquisitionsByManager);
          return;
        }

        setWeeklyAddMap({});
      } catch (e) {
        console.error('Error fetching standings weekly adds:', e);
        setWeeklyAddMap({});
      }
    };

    fetchWeeklyAddsForStandings();
  }, [bootstrapReady, leagueId, standings]);

  const fetchMatchups = async (week) => {
    setMatchupsLoading(true);
    try {
      const res = await fetch(`/api/league/${leagueId}/matchups?week=${week}`);
      const data = await res.json();
      if (data.success) {
        setMatchups(data.matchups);
      }
    } catch (e) {
      console.error("Error fetching matchups", e);
    } finally {
      setMatchupsLoading(false);
    }
  };

  const fetchFinalStandings = async () => {
    setFinalStandingsLoading(true);
    try {
      const res = await fetch(`/api/league/${leagueId}/final-standings`);
      const data = await res.json();
      if (data.success) {
        setFinalStandings(data.finalStandings || []);
      }
    } catch (e) {
      console.error("Error fetching final standings", e);
    } finally {
      setFinalStandingsLoading(false);
    }
  };

  // Fetch standings
  useEffect(() => {
    if (!leagueId) return;
    if (!bootstrapReady) return;
    if (bootstrapHasStandings && bootstrapHasTransactions) return;

    const fetchStandings = async () => {
      if (!bootstrapHasStandings) {
        setStandingsLoading(true);
      }
      try {
        const response = await fetch(`/api/league/${leagueId}/standings`);
        const result = await response.json();

        if (response.ok && result.success) {
          setStandings(result.standings || []);
        } else {
          console.error('Failed to fetch standings:', result.error);
          setStandings([]);
        }
      } catch (error) {
        console.error('Error fetching standings:', error);
        setStandings([]);
      } finally {
        if (!bootstrapHasStandings) {
          setStandingsLoading(false);
        }
      }
    };

    if (!bootstrapHasStandings) {
      fetchStandings();
    }

    const fetchTransactions = async () => {
      if (!bootstrapHasTransactions) {
        setTransLoading(true);
      }
      try {
        const response = await fetch(`/api/league/${leagueId}/transactions`);
        const result = await response.json();
        if (result.success) {
          setTransactions(result.transactions || []);
          setWaiverResults(result.waivers || []);
        }
      } catch (error) {
        console.error('Error fetching transactions:', error);
      } finally {
        if (!bootstrapHasTransactions) {
          setTransLoading(false);
        }
      }
    };

    if (!bootstrapHasTransactions) {
      fetchTransactions();
    }
  }, [leagueId, bootstrapHasStandings, bootstrapHasTransactions, bootstrapReady]);

  // Fetch final standings when league is finished
  useEffect(() => {
    if (leagueStatus === 'finished' && leagueId) {
      fetchFinalStandings();
    }
  }, [leagueId, leagueStatus]);

  // No separate fetch needed - liveStandings loaded from bootstrap
  useEffect(() => {
    if (!liveMode) {
      setLiveStandingsLoading(false);
      return;
    }

    // liveStandings already populated from bootstrap
    setLiveStandingsLoading(false);
  }, [liveMode]);

  const groupedTransactions = useMemo(() => {
    const groups = [];
    const processedIds = new Set();

    transactions.forEach((t) => {
      if (processedIds.has(t.transaction_id)) return;

      if (t.trade_group_id) {
        const group = transactions.filter(item => item.trade_group_id === t.trade_group_id);
        group.forEach(item => processedIds.add(item.transaction_id));
        groups.push({
          id: t.trade_group_id,
          manager: t.manager,
          time: t.transaction_time,
          items: group.sort((a, b) => {
            const typeA = (a.transaction_type || '').toUpperCase();
            const typeB = (b.transaction_type || '').toUpperCase();
            if (typeA.includes('ADD') && typeB.includes('DROP')) return -1;
            if (typeA.includes('DROP') && typeB.includes('ADD')) return 1;
            return 0;
          })
        });
      } else {
        const sameGroup = transactions.filter(item =>
          !item.trade_group_id &&
          item.manager_id === t.manager_id &&
          item.transaction_time === t.transaction_time
        );
        sameGroup.forEach(item => processedIds.add(item.transaction_id));
        groups.push({
          id: t.transaction_id,
          manager: t.manager,
          time: t.transaction_time,
          items: sameGroup.sort((a, b) => {
            const typeA = (a.transaction_type || '').toUpperCase();
            const typeB = (b.transaction_type || '').toUpperCase();
            if (typeA.includes('ADD') && typeB.includes('DROP')) return -1;
            if (typeA.includes('DROP') && typeB.includes('ADD')) return 1;
            return 0;
          })
        });
      }
    });

    return groups;
  }, [transactions]);

  const refreshOwnerships = async () => {
    try {
      const res = await fetch(`/api/league/${leagueId}/ownership`);
      const data = await res.json();
      if (data.success) {
        setDailyRosterOwnerships(data.ownerships || []);
      }
    } catch (error) {
      console.error('Failed to refresh ownerships:', error);
    }
  };

  // 截止日當天還可以交易，過了當天就不行；用台灣日期判斷（和伺服器、資料庫一致）
  const isTradeDeadlinePassed = () => isDeadlinePassed(tradeEndDate);

  const getPlayerOwnership = (player) => {
    if (!player?.player_id) return null;
    return dailyRosterOwnerships.find((item) => String(item.player_id) === String(player.player_id)) || null;
  };

  const openOverviewPlayerModal = (player) => {
    const ownership = getPlayerOwnership(player);
    console.log('[LeagueOverview] open player modal', {
      playerId: player?.player_id,
      name: player?.name,
      ownershipStatus: ownership?.status || null,
      ownershipManagerId: ownership?.manager_id || null,
      isOwned: Boolean(ownership),
      hasAdd: typeof handleAddPlayer === 'function',
      hasDrop: typeof handleDropPlayer === 'function',
      hasTrade: typeof handleOpenTrade === 'function',
    });
    setSelectedPlayerModal(player);
    // 聯盟動態裡的球員物件只有名字、球隊等少數欄位（沒有今日賽事、持有率、守位），開啟後向伺服器補齊
    if (player?.player_id && leagueId) {
      fetch(`/api/league/${leagueId}/player-basic?player_id=${player.player_id}`)
        .then((r) => r.json())
        .then((d) => {
          if (!d?.success) return;
          setSelectedPlayerModal((cur) => (cur && String(cur.player_id) === String(player.player_id) ? { ...cur, ...d.player } : cur));
        })
        .catch(() => {});
    }
  };

  // 加入／Waiver／放棄：和球員頁共用同一套流程（上限檢查、確認視窗、時間差衝突處理都一樣）
  const [rosterRefreshKey, setRosterRefreshKey] = useState(0);
  const tx = usePlayerTransactions({
    leagueId,
    myManagerId,
    getOwnership: getPlayerOwnership,
    onChanged: async () => {
      await refreshOwnerships();
      setRosterRefreshKey((k) => k + 1);
    },
  });
  const handleAddPlayer = tx.handleAddPlayer;
  const handleDropPlayer = tx.handleDropPlayer;

  const validateTradeRoster = (currentRoster, losingPlayerIds, gainingPlayerIds, settings, gainingRoster) => {
    if (!settings || !settings.roster_positions) return [];

    const losingSet = new Set(losingPlayerIds.map(String));
    const futureRoster = currentRoster.filter((player) => !losingSet.has(String(player.player_id)));
    const gainingPlayers = Array.isArray(gainingRoster) ? gainingRoster.filter((player) => gainingPlayerIds.includes(player.player_id)) : [];
    const futureRosterWithIncoming = [
      ...futureRoster,
      ...gainingPlayers.map((player) => ({ ...player, position: 'BN', identity: player.identity || 'local' })),
    ];

    const rosterConfig = settings.roster_positions || {};
    const totalLimit = Object.values(rosterConfig).reduce((sum, count) => sum + count, 0);

    const foreigners = futureRosterWithIncoming.filter((player) => isForeigner(player));
    const foreignerCount = foreigners.length;
    const foreignerLimit = parseInt(settings.foreigner_on_team_limit) || 999;

    const activePlayers = futureRosterWithIncoming.filter((player) => {
      const pos = String(player.position || '').toUpperCase();
      return !['NA', 'MINOR', 'MN', 'DL', 'IL'].includes(pos);
    });
    const activeCount = activePlayers.length;

    const activeLimit = Object.entries(rosterConfig)
      .filter(([key]) => {
        const normalized = key.toUpperCase();
        return !['MINOR', 'NA', 'MN', 'DL', 'IL'].includes(normalized);
      })
      .reduce((sum, [, count]) => sum + count, 0);

    const activeForeigners = activePlayers.filter((player) => isForeigner(player));
    const activeForeignerCount = activeForeigners.length;
    const activeForeignerLimit = parseInt(settings.foreigner_active_limit) || 999;

    const violations = [];
    if (futureRosterWithIncoming.length > totalLimit) violations.push(`Total Players: ${futureRosterWithIncoming.length}/${totalLimit}`);
    if (activeCount > activeLimit) violations.push(`Active Players: ${activeCount}/${activeLimit}`);
    if (foreignerCount > foreignerLimit) violations.push(`Foreign Players: ${foreignerCount}/${foreignerLimit}`);
    if (activeForeignerCount > activeForeignerLimit) violations.push(`Active Foreigners: ${activeForeignerCount}/${activeForeignerLimit}`);

    return violations;
  };

  const handleOpenTrade = (player, ownerManagerId) => {
    setTradeTargetManagerId(ownerManagerId);
    setSelectedMyPlayers([]);
    setSelectedTheirPlayers([player.player_id]);
    setShowTradeModal(true);
  };

  useEffect(() => {
    if (!showTradeModal || !myManagerId || !tradeTargetManagerId) return;

    const fetchTradeRosters = async () => {
      setIsFetchingTradeData(true);
      try {
        const [myRes, theirRes] = await Promise.all([
          fetch(`/api/league/${leagueId}/roster?manager_id=${myManagerId}`),
          fetch(`/api/league/${leagueId}/roster?manager_id=${tradeTargetManagerId}`),
        ]);
        const myData = await myRes.json();
        const theirData = await theirRes.json();
        if (myData.success) setTradeMyRoster(myData.roster || []);
        if (theirData.success) setTradeTheirRoster(theirData.roster || []);
      } catch (error) {
        console.error('Failed to fetch trade rosters:', error);
      } finally {
        setIsFetchingTradeData(false);
      }
    };

    fetchTradeRosters();
  }, [showTradeModal, myManagerId, tradeTargetManagerId, leagueId]);

  const handleSubmitTrade = async () => {
    setTradeLoading(true);

    if (!selectedMyPlayers.length || !selectedTheirPlayers.length) {
      setTradeErrorMessage({ title: 'Validation Error', description: 'Both sides must select at least one player to trade.' });
      setShowTradeErrorNotification(true);
      setTimeout(() => setShowTradeErrorNotification(false), 4000);
      setTradeLoading(false);
      return;
    }

    const myViolations = validateTradeRoster(tradeMyRoster, selectedMyPlayers, selectedTheirPlayers, leagueSettings, tradeTheirRoster);
    const theirViolations = validateTradeRoster(tradeTheirRoster, selectedTheirPlayers, selectedMyPlayers, leagueSettings, tradeMyRoster);
    if (myViolations.length > 0 || theirViolations.length > 0) {
      const allViolations = [...myViolations.map((value) => `You: ${value}`), ...theirViolations.map((value) => `Opponent: ${value}`)];
      setTradeErrorMessage({ title: 'Roster Violation', description: allViolations.join('; ') });
      setShowTradeErrorNotification(true);
      setTimeout(() => setShowTradeErrorNotification(false), 4000);
      setTradeLoading(false);
      return;
    }

    try {
      const res = await fetch('/api/trade/pending', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          league_id: leagueId,
          initiator_manager_id: myManagerId,
          recipient_manager_id: tradeTargetManagerId,
          initiator_player_ids: selectedMyPlayers,
          recipient_player_ids: selectedTheirPlayers,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setTradeSuccessMessage({ title: 'Trade Proposal Sent!', description: 'Your trade request has been submitted.' });
        setShowTradeSuccessNotification(true);
        setShowTradeModal(false);
        setTimeout(() => setShowTradeSuccessNotification(false), 4000);
      } else {
        setTradeErrorMessage({ title: 'Trade Failed', description: data.error || 'Failed to submit trade.' });
        setShowTradeErrorNotification(true);
        setTimeout(() => setShowTradeErrorNotification(false), 4000);
      }
    } catch (error) {
      setTradeErrorMessage({ title: 'Trade Failed', description: 'Please try again later' });
      setShowTradeErrorNotification(true);
      setTimeout(() => setShowTradeErrorNotification(false), 4000);
    } finally {
      setTradeLoading(false);
    }
  };

  const renderTradeModal = () => {
    if (!showTradeModal) return null;

    const myPlayers = tradeMyRoster.filter((player) => !['IL', 'NA', 'MN'].includes(String(player.position || '').toUpperCase()));
    const theirPlayers = tradeTheirRoster.filter((player) => !['IL', 'NA', 'MN'].includes(String(player.position || '').toUpperCase()));
    const myNick = members.find((member) => member.manager_id === myManagerId)?.nickname || 'You';
    const theirNick = members.find((member) => member.manager_id === tradeTargetManagerId)?.nickname || '對手';

    const myViolations = validateTradeRoster(tradeMyRoster, selectedMyPlayers, selectedTheirPlayers, leagueSettings, tradeTheirRoster);
    const theirViolations = validateTradeRoster(tradeTheirRoster, selectedTheirPlayers, selectedMyPlayers, leagueSettings, tradeMyRoster);
    const isValid = myViolations.length === 0 && theirViolations.length === 0 && selectedMyPlayers.length > 0 && selectedTheirPlayers.length > 0;

    return (
      <TradeProposalDialog
        leagueId={leagueId}
        isOpen
        onClose={() => setShowTradeModal(false)}
        loadingRosters={isFetchingTradeData}
        myNick={myNick}
        theirNick={theirNick}
        myPlayers={myPlayers}
        theirPlayers={theirPlayers}
        selectedMyIds={selectedMyPlayers}
        selectedTheirIds={selectedTheirPlayers}
        onToggleMy={(id, checked) => setSelectedMyPlayers((val) => checked ? [...val, id] : val.filter((x) => x !== id))}
        onToggleTheir={(id, checked) => setSelectedTheirPlayers((val) => checked ? [...val, id] : val.filter((x) => x !== id))}
        myViolations={myViolations}
        theirViolations={theirViolations}
        isValid={isValid}
        submitting={tradeLoading}
        onSubmit={handleSubmitTrade}
      />
    );
  };

  const handleWeekChange = (direction) => {
    const maxWeek = scheduleData.length > 0 ? scheduleData[scheduleData.length - 1].week_number : 1;
    let newWeek = currentWeek + direction;
    if (newWeek < 1) newWeek = 1;
    if (newWeek > maxWeek) newWeek = maxWeek;

    if (newWeek !== currentWeek) {
      setCurrentWeek(newWeek);
      fetchMatchups(newWeek);
      setWeekDropdownOpen(false);
    }
  };

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (weekDropdownRef.current && !weekDropdownRef.current.contains(event.target)) {
        setWeekDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Countdown timer for draft time
  useEffect(() => {
    if (!leagueSettings?.live_draft_time || leagueSettings?.draft_type !== 'Live Draft') {
      setDraftTimeStatus('loading');
      return;
    }

    const updateCountdown = () => {
      const now = new Date();
      const draftTime = new Date(leagueSettings.live_draft_time);
      const diff = draftTime - now;

      if (diff <= 0) {
        setDraftTimeStatus('passed');
        setCountdown(null);
        return;
      }

      setDraftTimeStatus('upcoming');

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      setCountdown({ days, hours, minutes, seconds });
    };

    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);

    return () => clearInterval(interval);
  }, [leagueSettings]);

  // Validate and submit new draft time
  const handleDraftResetSubmit = async () => {
    setDraftResetError('');
    if (!newDraftTime) {
      setDraftResetError('請選擇日期與時間');
      return;
    }

    const draftDateTime = new Date(newDraftTime);
    if (isNaN(draftDateTime.getTime())) {
      setDraftResetError('日期時間格式錯誤');
      return;
    }

    // 只能整點或半點、且距離現在至少 48 小時（伺服器也會再檢查一次）
    if (!isDraftLocalTime(newDraftTime)) {
      setDraftResetError('選秀時間只能選整點或半點（:00 或 :30）');
      return;
    }
    if (newDraftTime < minDraftTimeLocal()) {
      setDraftResetError('選秀時間必須距離現在至少 48 小時');
      return;
    }

    // Must be at least 2 days before start_scoring_on
    if (leagueSettings?.start_scoring_on) {
      const parts = leagueSettings.start_scoring_on.split('.');
      if (parts.length === 3) {
        const scoringDate = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
        scoringDate.setHours(0, 0, 0, 0);
        const latestDraftDate = new Date(scoringDate);
        latestDraftDate.setDate(latestDraftDate.getDate() - 2);
        latestDraftDate.setHours(23, 59, 59, 999);
        if (draftDateTime > latestDraftDate) {
          setDraftResetError('選秀時間必須至少在球季開打的 2 天前');
          return;
        }
      }
    }

    setDraftResetSaving(true);
    try {
      const res = await fetch(`/api/league/${leagueId}/draft-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newDraftTime }),
      });
      const data = await res.json();
      if (data.success) {
        setDraftResetSuccess(true);
        setDraftResetNeeded(false);
        setTimeout(() => window.location.reload(), 1500);
      } else {
        setDraftResetError(data.error || '更新選秀時間失敗');
      }
    } catch (e) {
      setDraftResetError('網路連線發生問題，請稍後再試');
    } finally {
      setDraftResetSaving(false);
    }
  };

  if (loading) {
    return (
      <PageLoader text="載入聯盟資料中…" />
    );
  }

  if (error) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-8">
        <div className="max-w-md w-full rounded-2xl border border-red-300 bg-red-50 dark:border-red-500/30 dark:bg-red-500/10 p-8 text-center">
          <p className="text-lg font-bold text-red-700 dark:text-red-300">{error}</p>
        </div>
      </div>
    );
  }

  if (!leagueSettings) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-8">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/70 p-8 text-center">
          <p className="text-lg font-bold text-slate-700 dark:text-slate-200">找不到這個聯盟</p>
        </div>
      </div>
    );
  }

  const canShowInviteLink = () => {
    // 已鎖定隊伍、聯盟已滿、或已經不在選秀前：沒有人能再加入，連管理員都不顯示邀請連結
    if (members.length >= maxTeams || leagueStatus !== 'pre-draft' || leagueSettings?.is_finalized) {
      return false;
    }
    if (isAdmin) return true;

    // commissioner only: 只有 Commissioner 或 Co-Commissioner 可以看到
    if (invitePermissions?.toLowerCase() === 'commissioner only') {
      return currentUserRole === 'Commissioner' || currentUserRole === 'Co-Commissioner';
    }

    // Managers can invite: 所有人都可以看到
    return true;
  };

  const copyInviteLink = async () => {
    try {
      const res = await fetch(`/api/league/${leagueId}/invite`);
      const data = await res.json();
      if (!res.ok || !data.path) { alert(data.error || '取得邀請連結失敗'); return; }
      await navigator.clipboard.writeText(`${window.location.origin}${data.path}`);
      setShowCopied(true);
      setTimeout(() => setShowCopied(false), 2000);
    } catch {
      alert('取得邀請連結失敗，請稍後再試');
    }
  };

  const getWeekTypeLabel = (weekType) => {
    switch (weekType) {
      case 'regular_season':
        return 'Regular Season';
      case 'playoffs':
        return 'Playoffs';
      case 'makeup':
        return 'Makeup Week';
      default:
        return weekType;
    }
  };

  const getWeekTypeColor = (weekType) => {
    switch (weekType) {
      case 'regular_season':
        return 'bg-blue-500/80 text-blue-100 shadow-blue-500/50';
      case 'playoffs':
        return 'bg-purple-500/80 text-purple-100 shadow-purple-500/50';
      case 'makeup':
        return 'bg-yellow-500/80 text-yellow-100 shadow-yellow-500/50';
      default:
        return 'bg-gray-500/80 text-gray-100 shadow-gray-500/50';
    }
  };

  // Helper to get manager details
  const getManagerDetails = (managerId) => {
    return members.find(m => m.manager_id === managerId);
  };

  // Helper to get week details
  const getCurrentWeekDetails = () => {
    return scheduleData.find(w => w.week_number === currentWeek);
  };

  const showMatchups = leagueStatus === 'post-draft & pre-season' || leagueStatus === 'in season' || leagueStatus === 'playoffs' || leagueStatus === 'finished';
  const weekDetails = getCurrentWeekDetails();

  const isLeagueAdmin = isAdmin || isLeagueAdminRole(currentUserRole);

  // 頁面底部的格線（與首頁一致）
  const gridBackground = (
    <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,#b39f7425_1px,transparent_1px),linear-gradient(to_bottom,#b39f7425_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,#1e293b40_1px,transparent_1px),linear-gradient(to_bottom,#1e293b40_1px,transparent_1px)] bg-[size:40px_40px]"></div>
  );

  const inviteIcon = (
    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.684 13.342C8.886 12.938 9 12.482 9 12c0-.482-.114-.938-.316-1.342m0 2.684a3 3 0 110-2.684m0 2.684l6.632 3.316m-6.632-6l6.632-3.316m0 0a3 3 0 105.367-2.684 3 3 0 00-5.367 2.684zm0 9.316a3 3 0 105.368 2.684 3 3 0 00-5.368-2.684z" />
    </svg>
  );
  const showInvite = canShowInviteLink();
  // 主視覺是深色面板，邀請鈕用半透明白；成員區在淺色頁面上，用一般的外框按鈕
  const heroInviteButton = showInvite ? (
    <button onClick={copyInviteLink} className="flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold bg-beige-200 hover:bg-beige-300 text-slate-800 border border-beige-300 dark:bg-white/10 dark:hover:bg-white/15 dark:text-white dark:border-white/15 transition-all">
      {inviteIcon}
      {showCopied ? '已複製連結！' : '複製邀請連結'}
    </button>
  ) : null;
  const memberInviteButton = showInvite ? (
    <button onClick={copyInviteLink} className={`${GHOST_BUTTON} flex items-center gap-2 px-4 py-1.5 rounded-xl text-sm`}>
      {inviteIcon}
      {showCopied ? '已複製連結！' : '複製邀請連結'}
    </button>
  ) : null;

  if (showMatchups) {
    const myStanding = standings.find((s) => String(s.manager_id) === String(myManagerId)) || null;
    const myMatchupRow = matchups.find((m) => [m.manager_id_a, m.manager_id_b].some((id) => id && String(id) === String(myManagerId)));
    let myMatchup = null;
    if (myMatchupRow) {
      const iAmA = String(myMatchupRow.manager_id_a) === String(myManagerId);
      const toNumber = (value) => (value !== null && value !== undefined ? parseFloat(value) : 0);
      const opponentId = iAmA ? myMatchupRow.manager_id_b : myMatchupRow.manager_id_a;
      myMatchup = {
        label: `第 ${currentWeek} 週對戰`,
        myScore: toNumber(iAmA ? myMatchupRow.score_a : myMatchupRow.score_b),
        opponentScore: toNumber(iAmA ? myMatchupRow.score_b : myMatchupRow.score_a),
        opponentName: opponentId ? getManagerDetails(opponentId)?.nickname : null,
      };
    }
    // 手動排過季後賽（legacy）的聯盟：賽季中也用新版（引擎會依對戰配對疊上實際結果）；已結束的舊聯盟維持舊版對戰圖
    const newBracket = !!playoffPlan?.enabled && (!playoffPlan.legacy || playoffPlan.status !== 'finished');
    const showBracket = weekDetails?.week_type === 'playoffs' || leagueStatus === 'playoffs' || (leagueStatus === 'finished' && (playoffBrackets.length > 0 || newBracket));

    return (
      <div className="relative min-h-screen bg-slate-100 dark:bg-slate-950 transition-colors">
        {gridBackground}

        <div className="relative max-w-[1500px] mx-auto px-4 sm:px-8 py-5 sm:py-8 space-y-8">
          <LeagueHero
            leagueName={leagueSettings?.league_name}
            status={leagueStatus}
            role={currentUserRole}
            scoringType={leagueSettings?.scoring_type}
            weekDetails={weekDetails}
            totalWeeks={scheduleData.length}
            myStanding={myStanding}
            myMatchup={myMatchup}
            memberCount={members.length}
            maxTeams={maxTeams}
          />

          <div className="flex flex-col xl:flex-row xl:items-start gap-8">
            {/* 主要內容 */}
            <div className="flex-1 min-w-0 space-y-10">
              {leagueStatus === 'finished' && <HistoryLinkBanner leagueId={leagueId} />}
              {leagueStatus === 'finished' && isLeagueAdmin && <RenewBanner leagueId={leagueId} />}

              {leagueStatus === 'finished' && (
                <FinalStandingsCard
                  finalStandings={finalStandings}
                  loading={finalStandingsLoading}
                  members={members}
                  myManagerId={myManagerId}
                />
              )}

              <MatchupSection
                leagueId={leagueId}
                scheduleData={scheduleData}
                currentWeek={currentWeek}
                weekDetails={weekDetails}
                onSelectWeek={(week) => { setCurrentWeek(week); fetchMatchups(week); }}
                matchups={matchups}
                loading={matchupsLoading}
                members={members}
                standings={standings}
                todayDate={todayDate}
                myManagerId={myManagerId}
              />

              {showBracket && newBracket && <PlayoffBracket plan={playoffPlan} myManagerId={myManagerId} />}

              {showBracket && !newBracket && (
                <PlayoffTreeDiagram
                  playoffType={leagueSettings?.playoffs}
                  playoffReseeding={leagueSettings?.playoff_reseeding}
                  currentWeekLabel={weekDetails?.week_type === 'playoffs' ? translateWeekLabel(weekDetails?.week_label) : '最終對戰圖'}
                  participantCount={members.length}
                  realMatchups={playoffMatchups}
                  members={members}
                  brackets={playoffBrackets}
                  playoffSeeds={playoffSeeds}
                  eliminated={eliminated}
                />
              )}

              <StandingsSection
                standings={standings}
                liveStandings={liveStandings}
                loading={standingsLoading}
                liveLoading={liveStandingsLoading}
                liveMode={liveMode}
                onToggleLive={() => setLiveMode(!liveMode)}
                getGamesBehindValue={getGamesBehindValue}
                formatWeeklyAdds={formatWeeklyAdds}
                members={members}
                myManagerId={myManagerId}
                scoringType={leagueSettings?.scoring_type}
              />

              <ActivityFeed
                groupedTransactions={groupedTransactions}
                waiverResults={waiverResults}
                loading={transLoading}
                onPlayerClick={openOverviewPlayerModal}
              />
            </div>

            {/* 右側欄 */}
            <aside className="w-full xl:w-[380px] shrink-0 xl:sticky xl:top-6 space-y-8">
              <div>
                <SectionHeading accent="bg-cyan-500">中職賽程</SectionHeading>
                <CpblScheduleWidget
                  initialDate={todayDate || null}
                  initialGames={Array.isArray(todayScheduleGames) ? todayScheduleGames : null}
                />
                <div className="mt-3">
                  <button
                    onClick={() => setShowWeekRule((prev) => !prev)}
                    className="flex items-center gap-1.5 text-xs font-bold text-amber-700 hover:text-amber-600 dark:text-amber-300/90 dark:hover:text-amber-200 transition-colors"
                  >
                    <svg className={`w-3 h-3 transition-transform duration-200 ${showWeekRule ? 'rotate-90' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                    </svg>
                    週次順延規則
                  </button>
                  {showWeekRule && (
                    <div className="mt-2 rounded-xl border px-3 py-2 bg-amber-50 border-amber-300 dark:bg-amber-500/10 dark:border-amber-300/40">
                      <p className="text-xs sm:text-sm font-semibold leading-relaxed text-amber-800 dark:text-amber-100">
                        若有任一球隊在單一 fantasy 週內無法打滿 3 場比賽，之後所有週次將順延一週。
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* 每日陣容：跟著網站的淺色／深色主題（以前被強制放在深色容器裡） */}
              <div>
                <LeagueDailyRoster
                  leagueId={leagueId}
                  members={members}
                  initialSchedule={scheduleData}
                  initialLeagueSettings={leagueSettings}
                  initialLeagueStatus={leagueStatus}
                  initialWatchedIds={Array.from(watchedPlayerIds)}
                  initialOwnerships={dailyRosterOwnerships}
                  initialStartingStatus={dailyRosterStartingStatus}
                  onAdd={handleAddPlayer}
                  onDrop={handleDropPlayer}
                  onTrade={handleOpenTrade}
                  refreshKey={rosterRefreshKey}
                  isPlayerLocked={tx.isPlayerLocked}
                />
              </div>

              <a
                href="https://portaly.cc/cpblfantasy"
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors bg-white border-slate-200 hover:border-cyan-500/60 dark:bg-slate-900/70 dark:border-slate-800 dark:hover:border-cyan-500/50"
              >
                <span className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center bg-cyan-500/10 text-cyan-600 dark:text-cyan-300">
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" /></svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-slate-900 dark:text-white">贊助支持</span>
                  <span className="block truncate text-xs text-slate-500 dark:text-slate-400">portaly.cc/cpblfantasy</span>
                </span>
              </a>
            </aside>
          </div>
        </div>

        <PlayerDetailModal
          isOpen={!!selectedPlayerModal}
          onClose={() => setSelectedPlayerModal(null)}
          player={selectedPlayerModal}
          leagueId={leagueId}
          myManagerId={myManagerId}
          ownership={selectedPlayerModal ? dailyRosterOwnerships.find((item) => String(item.player_id) === String(selectedPlayerModal.player_id)) : null}
          leagueStatus={leagueStatus}
          tradeEndDate={tradeEndDate}
          seasonYear={seasonYear}
          isPlayerLocked={selectedPlayerModal ? tx.isPlayerLocked(selectedPlayerModal) : false}
          isDropLockedByGameStart={selectedPlayerModal ? tx.isDropLocked(selectedPlayerModal) : false}
          isManagerEliminated={isCurrentUserEliminated()}
          onAdd={handleAddPlayer}
          onDrop={handleDropPlayer}
          onTrade={handleOpenTrade}
          isWatched={selectedPlayerModal ? watchedPlayerIds.has(selectedPlayerModal.player_id) : false}
          onToggleWatch={handleToggleWatch}
        />
        {renderTradeModal()}
        {tx.modals}
      </div>
    );
  }

  // 選秀前／選秀中／季前
  const hasLiveDraft = Boolean(leagueSettings?.live_draft_time) && leagueSettings?.draft_type === 'Live Draft';

  return (
    <div className="relative min-h-screen bg-slate-100 dark:bg-slate-950 transition-colors">
      {gridBackground}
      {showFinalizeReminder && <FinalizeReminderModal onClose={() => setShowFinalizeReminder(false)} />}

      <div className="relative max-w-[1500px] mx-auto px-4 sm:px-8 py-5 sm:py-8 space-y-8">
        <LeagueHero
          leagueName={leagueSettings.league_name}
          status={leagueStatus}
          role={currentUserRole}
          scoringType={leagueSettings.scoring_type}
          memberCount={members.length}
          maxTeams={maxTeams}
          actions={heroInviteButton}
        />

        {hasLiveDraft && (
          <DraftPanel
            draftTime={leagueSettings.live_draft_time}
            leagueStatus={leagueStatus}
            draftTimeStatus={draftTimeStatus}
            countdown={countdown}
            onEnterDraft={() => router.push(`/league/${leagueId}/draft`)}
            canManage={isLeagueAdmin}
            isFinalized={Boolean(leagueSettings?.is_finalized)}
          />
        )}

        {isLeagueAdmin && <JoinRequestsPanel leagueId={leagueId} onMembersChanged={() => setReloadTick((n) => n + 1)} />}
        {isLeagueAdmin && leagueStatus === 'pre-draft' && <InvitesPanel leagueId={leagueId} />}

        {draftResetNeeded && isLeagueAdmin && (
          <DraftResetPanel
            leagueId={leagueId}
            reason={draftResetReason}
            startScoringOn={leagueSettings?.start_scoring_on}
            newDraftTime={newDraftTime}
            onChangeTime={setNewDraftTime}
            error={draftResetError}
            onErrorChange={setDraftResetError}
            conflicts={draftResetConflicts}
            onConflictsChange={setDraftResetConflicts}
            saving={draftResetSaving}
            success={draftResetSuccess}
            onSubmit={handleDraftResetSubmit}
          />
        )}

        <MemberGrid
          members={members}
          maxTeams={maxTeams}
          myManagerId={myManagerId}
          inviteButton={memberInviteButton}
        />

        <ScheduleTable scheduleData={scheduleData} />
      </div>
    </div>
  );
}
