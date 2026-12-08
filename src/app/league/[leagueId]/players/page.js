'use client';
import PageLoader from '@/components/PageLoader';

import React, { useEffect, useState, useRef, useMemo } from 'react';
import { useParams } from 'next/navigation';
import LegendModal from '../../../../components/LegendModal';
import PlayerDetailModal, { prefetchPlayerDetail } from '../../../../components/PlayerDetailModal';
import PlayerAvatar from '@/components/PlayerAvatar';
import TradeStatsCompare from '@/components/TradeStatsCompare';
import { SectionHeading } from '@/components/overview/shared';
import { getPlayersBootstrap } from '@/lib/playersBootstrapClient';
import { formatStatDisplayValue, extractStatAbbr, isInfiniteRate } from '@/lib/statDisplayFormat';
import { getNaLimit } from '@/lib/rosterSlots';
import { isWaiverClosed, WAIVER_CLOSED_TEXT } from '@/lib/waiverDay';
import { isTradeDeadlinePassed as isDeadlinePassed } from '@/lib/tradeDeadline';

function getTodayTW() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

const NA_ELIGIBLE_STATUSES = new Set(['NA', 'NR', 'DR', 'MINOR', 'UNREGISTERED', 'DEREGISTERED']);
const isNaEligibleStatus = (status) => NA_ELIGIBLE_STATUSES.has(String(status || '').trim().toUpperCase());

export default function PlayersPage() {
  const params = useParams();
  const leagueId = params.leagueId;

  const [players, setPlayers] = useState([]);
  const [ownerships, setOwnerships] = useState([]); // 球員擁有權資料
  const [myManagerId, setMyManagerId] = useState(null); // 當前用戶的 manager_id
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterType, setFilterType] = useState('batter'); // batter, pitcher
  const [filterIdentity, setFilterIdentity] = useState('all'); // all, local, foreigner
  const [sortConfig, setSortConfig] = useState({ key: 'rank', direction: 'asc' }); // Sorting config
  const [members, setMembers] = useState([]); // 當前聯盟成員（含 nickname）
  const [showConfirmAdd, setShowConfirmAdd] = useState(false); // 確認新增對話框
  const [playerToAdd, setPlayerToAdd] = useState(null); // 待加入的球員
  const [isAdding, setIsAdding] = useState(false); // 執行新增中
  const [waiverMode, setWaiverMode] = useState(false); // 是否waiver申請
  const [showWaiverSuccess, setShowWaiverSuccess] = useState(false);
  const [waiverSuccessMsg, setWaiverSuccessMsg] = useState('');
  const [showWaiverError, setShowWaiverError] = useState(false);
  const [waiverErrorMsg, setWaiverErrorMsg] = useState('');
  const [waiverDropPlayerId, setWaiverDropPlayerId] = useState(''); // 可選丟誰
  const [showConfirmDrop, setShowConfirmDrop] = useState(false); // 確認刪除對話框
  const [playerToDrop, setPlayerToDrop] = useState(null); // 待刪除的球員
  const [isDropping, setIsDropping] = useState(false); // 執行刪除中
  const [showSuccess, setShowSuccess] = useState(false); // 成功動畫
  const [showError, setShowError] = useState(false); // 失敗動畫
  const [errorMessage, setErrorMessage] = useState(''); // 錯誤訊息
  const [isRefreshing, setIsRefreshing] = useState(false); // 重新載入中
  const [successMessage, setSuccessMessage] = useState(''); // 成功訊息
  const [rosterPositions, setRosterPositions] = useState({}); // 聯盟守備位置設定
  const [leagueStatus, setLeagueStatus] = useState('unknown'); // 聯盟狀態
  const [showInfoModal, setShowInfoModal] = useState(false); // 守位資格說明視窗
  const [showLegendModal, setShowLegendModal] = useState(false); // Legend視窗
  const [timeWindow, setTimeWindow] = useState(null); // 數據區間選擇，初始為 null 等待計算
  const [scheduleData, setScheduleData] = useState([]); // 聯盟賽程
  const [batterStatCategories, setBatterStatCategories] = useState([]); // 打者統計項目
  const [pitcherStatCategories, setPitcherStatCategories] = useState([]); // 投手統計項目
  const [playerStats, setPlayerStats] = useState({}); // 球員統計數據
  const [dnpIds, setDnpIds] = useState(() => new Set()); // 今天／昨天：球隊已登錄當天數據、但沒有上場的球員
  const [minorIds, setMinorIds] = useState(() => new Set()); // 今天／昨天：球隊已登錄當天數據、球員在二軍期間
  const [fetchingStats, setFetchingStats] = useState(false); // 統計數據讀取中
  const [playerRankings, setPlayerRankings] = useState({}); // Z-score rankings
  const [fetchingRankings, setFetchingRankings] = useState(false); // 排名讀取中
  const [showTradeModal, setShowTradeModal] = useState(false);
  const [tradeStep, setTradeStep] = useState(1); // 1 選球員、2 比較數據並送出
  useEffect(() => { if (!showTradeModal) setTradeStep(1); }, [showTradeModal]);
  const [tradeTargetManagerId, setTradeTargetManagerId] = useState(null);
  const [selectedMyPlayers, setSelectedMyPlayers] = useState([]);
  const [selectedTheirPlayers, setSelectedTheirPlayers] = useState([]);
  const [tradeLoading, setTradeLoading] = useState(false);
  const [showTradeSuccessNotification, setShowTradeSuccessNotification] = useState(false);
  const [tradeSuccessMessage, setTradeSuccessMessage] = useState({ title: '', description: '' });
  const [showTradeErrorNotification, setShowTradeErrorNotification] = useState(false);
  const [tradeErrorMessage, setTradeErrorMessage] = useState({ title: '', description: '' });
  const [seasonYear, setSeasonYear] = useState(new Date().getFullYear());
  const [leagueSettings, setLeagueSettings] = useState({});
  const [tradeEndDate, setTradeEndDate] = useState(null);
  const [isFetchingTradeData, setIsFetchingTradeData] = useState(false);
  const [selectedPlayerModal, setSelectedPlayerModal] = useState(null);
  const [showRankInfo, setShowRankInfo] = useState(false);
  // 清單一次只畫一部分（球員有幾百位，全部畫出來很慢），按「顯示更多」再加
  const PAGE_SIZE = 50;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  // 桌面用表格、手機用卡片，只畫其中一種（不要兩套同時存在）
  const [isDesktop, setIsDesktop] = useState(true);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  const [startingStatus, setStartingStatus] = useState({
    lineupByPlayerId: {},
    lineupTeams: new Set(),
    pitcherPlayerIds: new Set(),
  });
  const [statusDate] = useState(getTodayTW());

  // Watch State
  const [watchedPlayerIds, setWatchedPlayerIds] = useState(new Set());
  const [filterOwnership, setFilterOwnership] = useState('market'); // all, market, waivers, available, myteam, watched
  const [filterTeam, setFilterTeam] = useState('all'); // Team filter
  const [filterPosition, setFilterPosition] = useState('all'); // Position filter
  const [filterStartOnly, setFilterStartOnly] = useState(false); // Show only today's starters

  // Eliminated State
  const [eliminated, setEliminated] = useState([]);
  const [lockEliminatedTeams, setLockEliminatedTeams] = useState('No');

  const isCurrentUserEliminated = () => {
    const lockEnabled = lockEliminatedTeams?.toLowerCase() === 'yes';
    const isEliminated = eliminated?.some(e => String(e.manager_id) === String(myManagerId));
    return lockEnabled && isEliminated;
  };

  // Position ordering (same as Roster page)
  const batterPositionOrder = ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'OF', 'CI', 'MI', 'Util'];
  const pitcherPositionOrder = ['SP', 'RP', 'P'];

  // Fetch rosters for trade validation
  useEffect(() => {
    if (showTradeModal && myManagerId && tradeTargetManagerId) {
      const fetchTradeRosters = async () => {
        setIsFetchingTradeData(true);
        try {
          const [myRes, theirRes] = await Promise.all([
            fetch(`/api/league/${leagueId}/roster?manager_id=${myManagerId}`),
            fetch(`/api/league/${leagueId}/roster?manager_id=${tradeTargetManagerId}`)
          ]);
          const myData = await myRes.json();
          const theirData = await theirRes.json();
          if (myData.success) setTradeMyRoster(myData.roster || []);
          if (theirData.success) setTradeTheirRoster(theirData.roster || []);
        } catch (e) {
          console.error("Failed to fetch trade rosters", e);
        } finally {
          setIsFetchingTradeData(false);
        }
      };
      fetchTradeRosters();
    }
  }, [showTradeModal, myManagerId, tradeTargetManagerId, leagueId]);
  const [tradeMyRoster, setTradeMyRoster] = useState([]);
  const [tradeTheirRoster, setTradeTheirRoster] = useState([]);

  // Add & Drop State
  const [showAddDropModal, setShowAddDropModal] = useState(false);
  const [pendingAddPlayer, setPendingAddPlayer] = useState(null);
  const [projectedAddSlot, setProjectedAddSlot] = useState('');
  const [dropCandidateID, setDropCandidateID] = useState(null);
  const [limitViolationMsg, setLimitViolationMsg] = useState('');
  const [checkingAdd, setCheckingAdd] = useState(false); // Local loading for pre-check
  const [checkingWaiver, setCheckingWaiver] = useState(false); // Local loading for waiver pre-check
  const [violationType, setViolationType] = useState(''); // 'foreigner_limit' etc.
  const [currentRosterState, setCurrentRosterState] = useState([]); // Store roster for dynamic slot calc
  const [naLimitState, setNaLimitState] = useState(0); // Store NA limit
  const [allowNaToNaSlot, setAllowNaToNaSlot] = useState(false); // Store setting for NA slot allowed
  const [bootstrapReady, setBootstrapReady] = useState(false);
  const skipInitialStartingStatusFetchRef = useRef(false);
  // 篩選列貼在頁面最上方，球員表的標頭要貼在它下面，所以量它的高度
  const filterBarRef = useRef(null);
  const [filterBarH, setFilterBarH] = useState(0);
  useEffect(() => {
    const el = filterBarRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setFilterBarH(Math.round(el.getBoundingClientRect().height)));
    ro.observe(el);
    return () => ro.disconnect();
  });
  const skipInitialAcquisitionsFetchRef = useRef(false);
  const skipInitialActiveTradesFetchRef = useRef(false);
  const skipInitialWatchedFetchRef = useRef(false);
  const skipInitialRosterLockFetchRef = useRef(false);
  // bootstrap 一起帶回來的球員數據／排名屬於哪個區間（數據只有打者）；只有區間與類型完全吻合才略過第一次抓取，
  // 其他情況（例如區間被改過、改成投手、備援載入沒帶區間）一律重抓，不會把別的區間的數據當成目前區間。
  const statsSeedRef = useRef(null);
  const rankingsSeedRef = useRef(null);
  const statsReqRef = useRef(0);
  const rankingsReqRef = useRef(0);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);

        // 從 cookie 取得當前用戶的 user_id (即 manager_id)
        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const userId = cookie?.split('=')[1];
        if (userId) {
          setMyManagerId(userId);
        }

        const payload = await getPlayersBootstrap(leagueId);

        setPlayers(payload.players || []);
        setOwnerships(payload.ownerships || []);

        if (payload.myManagerId) {
          setMyManagerId(payload.myManagerId);
        }

        const leagueData = payload.league;
        if (leagueData?.success) {
          setMembers(leagueData.members || []);
          setRosterPositions(leagueData.league?.roster_positions || {});
          setLeagueStatus(leagueData.status || 'unknown');
          setScheduleData(leagueData.schedule || []);

          setTradeEndDate(leagueData.league?.trade_end_date || null);
          if (leagueData.league?.start_scoring_on) {
            const parts = leagueData.league.start_scoring_on.split('.');
            if (parts.length > 0) {
              const year = parseInt(parts[0]);
              if (!isNaN(year)) setSeasonYear(year);
            }
          }
        }

        const settingsData = payload.settings;
        if (settingsData?.success && settingsData.data) {
          setBatterStatCategories(settingsData.data.batter_stat_categories || []);
          setPitcherStatCategories(settingsData.data.pitcher_stat_categories || []);
          setLeagueSettings(settingsData.data || {});
          setLockEliminatedTeams(settingsData.data.lock_eliminated_teams || 'No');
        }

        if (Array.isArray(payload.eliminated)) {
          setEliminated(payload.eliminated);
        }

        if (payload.startingStatus) {
          setStartingStatus({
            lineupByPlayerId: payload.startingStatus.lineup_by_player_id || {},
            lineupTeams: new Set(payload.startingStatus.lineup_teams || []),
            pitcherPlayerIds: new Set((payload.startingStatus.pitcher_player_ids || []).map(String)),
          });
          skipInitialStartingStatusFetchRef.current = true;
        }

        if (payload.acquisitionData) {
          setAcquisitionData(payload.acquisitionData);
          skipInitialAcquisitionsFetchRef.current = true;
        }

        if (Array.isArray(payload.activeTradePlayerIds)) {
          setActiveTradePlayerIds(new Set(payload.activeTradePlayerIds.map(String)));
          skipInitialActiveTradesFetchRef.current = true;
        }

        if (Array.isArray(payload.watchedIds)) {
          setWatchedPlayerIds(new Set(payload.watchedIds.map(String)));
          skipInitialWatchedFetchRef.current = true;
        }

        if (payload.myRosterLockMap) {
          setMyRosterLockMap(payload.myRosterLockMap);
          skipInitialRosterLockFetchRef.current = true;
        }

        if (payload.playerStats) {
          setPlayerStats(payload.playerStats);
          statsSeedRef.current = payload.timeWindow ? { window: payload.timeWindow, type: 'batter' } : null;
        }

        if (payload.playerRankings) {
          setPlayerRankings(payload.playerRankings);
          rankingsSeedRef.current = payload.timeWindow ? { window: payload.timeWindow } : null;
        }

        if (payload.timeWindow) {
          setTimeWindow(payload.timeWindow);
        }

        setBootstrapReady(true);
      } catch (err) {
        console.error('Unexpected error:', err);
        setBootstrapReady(true);
        setError('載入球員資料時發生錯誤，請重新整理');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [leagueId]);

  useEffect(() => {
    if (!bootstrapReady) return;
    if (skipInitialStartingStatusFetchRef.current) {
      skipInitialStartingStatusFetchRef.current = false;
      return;
    }

    const fetchStartingStatus = async () => {
      try {
        const res = await fetch(`/api/starting-status?date=${statusDate}`);
        const data = await res.json();
        if (!data.success) return;

        setStartingStatus({
          lineupByPlayerId: data.lineup_by_player_id || {},
          lineupTeams: new Set(data.lineup_teams || []),
          pitcherPlayerIds: new Set((data.pitcher_player_ids || []).map(String)),
        });
      } catch (err) {
        console.error('Failed to fetch starting status:', err);
      }
    };

    fetchStartingStatus();
  }, [statusDate, bootstrapReady]);

  // Determine default timeWindow based on Taiwan time vs first week start
  useEffect(() => {
    if (scheduleData.length === 0 || timeWindow !== null) return;

    // Helper to convert date to Taiwan timezone
    const getDateInTaiwan = (dateStr) => {
      const date = new Date(dateStr);
      // Add 8 hours to convert UTC to Taiwan time
      return new Date(date.getTime() + (8 * 60 * 60 * 1000));
    };

    // Get current Taiwan time
    const now = new Date();
    const taiwanOffset = 8 * 60 * 60 * 1000;
    const taiwanTime = new Date(now.getTime() + (now.getTimezoneOffset() * 60 * 1000) + taiwanOffset);

    // Get first week start date
    const firstWeekStart = getDateInTaiwan(scheduleData[0].week_start);

    // 預設看 2027 球季（2027 賽季開打前，模擬資料與之後的真實數據都歸在這個區間）
    if (taiwanTime < firstWeekStart) {
      setTimeWindow('2027 Season');
    } else {
      setTimeWindow('2027 Season');
    }
  }, [scheduleData, timeWindow]);

  // Fetch Acquisitions Count
  const [acquisitionData, setAcquisitionData] = useState(null);
  const [activeTradePlayerIds, setActiveTradePlayerIds] = useState(new Set());
  const [myRosterLockMap, setMyRosterLockMap] = useState({}); // player_id -> roster snapshot for in-game drop lock
  const [lockedPlayerAlert, setLockedPlayerAlert] = useState(null); // Name of locked player trying to be dropped

  const fetchAcquisitions = async () => {
    if (!myManagerId) return;
    try {
      const res = await fetch(`/api/league/${leagueId}/acquisitions?manager_id=${myManagerId}`);
      const data = await res.json();
      if (data.success) {
        setAcquisitionData(data);
      }
    } catch (e) {
      console.error('Failed to fetch acquisitions', e);
    }
  };

  const fetchActiveTrades = async () => {
    if (!myManagerId) return;
    try {
      const res = await fetch(`/api/trade/list?league_id=${leagueId}&manager_id=${myManagerId}`);
      const data = await res.json();
      if (data.success) {
        const tradeIds = new Set();
        data.trades.forEach(t => {
          if (['pending', 'accepted'].includes(t.status)) {
            // Add Sender Players (Initiator)
            if (Array.isArray(t.initiator_player_ids)) {
              t.initiator_player_ids.forEach(pid => tradeIds.add(pid));
            }
            // Add Receiver Players (Recipient)
            if (Array.isArray(t.recipient_player_ids)) {
              t.recipient_player_ids.forEach(pid => tradeIds.add(pid));
            }
          }
        });
        setActiveTradePlayerIds(tradeIds);
      }
    } catch (e) {
      console.error("Failed to fetch active trades for validation", e);
    }
  };

  useEffect(() => {
    if (!bootstrapReady) return;
    if (skipInitialAcquisitionsFetchRef.current) {
      skipInitialAcquisitionsFetchRef.current = false;
      return;
    }

    fetchAcquisitions();
    fetchActiveTrades();
  }, [leagueId, myManagerId, bootstrapReady]);

  useEffect(() => {
    if (!bootstrapReady) return;
    if (skipInitialRosterLockFetchRef.current) {
      skipInitialRosterLockFetchRef.current = false;
      return;
    }

    const fetchMyRosterForLock = async () => {
      if (!leagueId || !myManagerId) {
        setMyRosterLockMap({});
        return;
      }

      try {
        const res = await fetch(`/api/league/${leagueId}/roster?manager_id=${myManagerId}&game_date=${statusDate}`);
        const data = await res.json();
        if (!data.success) return;

        const lockMap = {};
        (data.roster || []).forEach((item) => {
          lockMap[String(item.player_id)] = item;
        });
        setMyRosterLockMap(lockMap);
      } catch (e) {
        console.error('Failed to fetch roster for lock map:', e);
      }
    };

    fetchMyRosterForLock();
  }, [leagueId, myManagerId, statusDate, ownerships, bootstrapReady]);

  const isDropLockedByGameStart = (playerLike) => {
    if (!playerLike?.player_id) return false;

    const rosterPlayer = myRosterLockMap[String(playerLike.player_id)];
    if (!rosterPlayer || !rosterPlayer.game_info) return false;

    // Only lock drop for active slots (BN/NA are unlocked)
    if (['BN', 'NA'].includes(rosterPlayer.position)) return false;
    if (rosterPlayer.game_info.is_postponed) return false;
    if (statusDate !== getTodayTW()) return false;

    if (rosterPlayer.game_info.time) {
      const gameTimeUTC = new Date(rosterPlayer.game_info.time);
      return new Date() >= gameTimeUTC;
    }

    return false;
  };

  // Fetch watched players
  const fetchWatchedPlayers = async () => {
    if (!myManagerId || !leagueId) return;
    try {
      const res = await fetch(`/api/watched?league_id=${leagueId}&manager_id=${myManagerId}`);
      const data = await res.json();
      if (data.success) {
        setWatchedPlayerIds(new Set(data.watchedIds || []));
      }
    } catch (e) {
      console.error('Failed to fetch watched players:', e);
    }
  };

  useEffect(() => {
    if (!bootstrapReady) return;
    if (skipInitialWatchedFetchRef.current) {
      skipInitialWatchedFetchRef.current = false;
      return;
    }

    fetchWatchedPlayers();
  }, [leagueId, myManagerId, bootstrapReady]);

  // Toggle watch status (optimistic update)
  const handleToggleWatch = async (player, isCurrentlyWatched) => {
    if (!myManagerId || !leagueId) return;

    // Optimistic update - update UI immediately
    if (isCurrentlyWatched) {
      setWatchedPlayerIds(prev => {
        const newSet = new Set(prev);
        newSet.delete(player.player_id);
        return newSet;
      });
    } else {
      setWatchedPlayerIds(prev => new Set([...prev, player.player_id]));
    }

    try {
      const res = await fetch('/api/watched', {
        method: isCurrentlyWatched ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          league_id: leagueId,
          manager_id: myManagerId,
          player_id: player.player_id
        })
      });
      const data = await res.json();
      if (!data.success) {
        // Rollback on failure
        if (isCurrentlyWatched) {
          setWatchedPlayerIds(prev => new Set([...prev, player.player_id]));
        } else {
          setWatchedPlayerIds(prev => {
            const newSet = new Set(prev);
            newSet.delete(player.player_id);
            return newSet;
          });
        }
      }
    } catch (e) {
      console.error('Failed to toggle watch:', e);
      // Rollback on error
      if (isCurrentlyWatched) {
        setWatchedPlayerIds(prev => new Set([...prev, player.player_id]));
      } else {
        setWatchedPlayerIds(prev => {
          const newSet = new Set(prev);
          newSet.delete(player.player_id);
          return newSet;
        });
      }
    }
  };

  // Set default sort when categories are loaded
  // useEffect removed to enforce Rank ASC default via initial state and button handlers

  // 取得球員統計數據
  useEffect(() => {
    if (!bootstrapReady || !timeWindow) return;
    const seed = statsSeedRef.current;
    statsSeedRef.current = null;
    if (seed && seed.window === timeWindow && seed.type === filterType) return;

    const reqId = ++statsReqRef.current; // 只採用最後一次請求的結果，避免先送出的舊區間較晚回來蓋掉新區間
    const fetchPlayerStats = async () => {
      if (!timeWindow) return;
      setFetchingStats(true);

      try {
        // 根據球員類型選擇不同的 API
        const endpoint = filterType === 'batter'
          ? `/api/playerStats/batting-summary?time_window=${encodeURIComponent(timeWindow)}&league_id=${encodeURIComponent(leagueId)}`
          : `/api/playerStats/pitching-summary?time_window=${encodeURIComponent(timeWindow)}&league_id=${encodeURIComponent(leagueId)}`;

        const res = await fetch(endpoint, { cache: 'no-store' });
        const data = await res.json();
        if (reqId !== statsReqRef.current) return;

        if (data.success && data.stats) {
          // 轉換為 player_id => stats 的對照表
          const statsMap = {};
          data.stats.forEach(stat => {
            // console.log('Player stat:', stat.player_id, stat);
            statsMap[stat.player_id] = stat;
          });
          // console.log('Stats map:', statsMap);
          setPlayerStats(statsMap);
        } else {
          setPlayerStats({}); // 抓失敗就清掉，不要拿別的區間的舊數據冒充
        }
      } catch (err) {
        console.error('Failed to fetch player stats:', err);
        if (reqId === statsReqRef.current) setPlayerStats({});
      } finally {
        if (reqId === statsReqRef.current) setFetchingStats(false);
      }
    };

    fetchPlayerStats();
  }, [timeWindow, filterType, bootstrapReady]);

  // Fetch Rankings
  useEffect(() => {
    if (!bootstrapReady || !timeWindow) return; // Wait for bootstrap and timeWindow to be set
    const seed = rankingsSeedRef.current;
    rankingsSeedRef.current = null;
    if (seed && seed.window === timeWindow) return;

    const reqId = ++rankingsReqRef.current;
    const fetchRankings = async () => {
      setFetchingRankings(true);
      try {
        const res = await fetch(`/api/league/${leagueId}/rankings?time_window=${encodeURIComponent(timeWindow)}`, { cache: 'no-store' });
        const data = await res.json();
        if (reqId !== rankingsReqRef.current) return;
        if (data.success) {
          const rankMap = {};
          data.rankings.forEach(p => {
            rankMap[p.player_id] = p.rank;
          });
          setPlayerRankings(rankMap);
        } else {
          setPlayerRankings({});
        }
      } catch (e) {
        console.error('Failed to fetch rankings', e);
        if (reqId === rankingsReqRef.current) setPlayerRankings({});
      } finally {
        if (reqId === rankingsReqRef.current) setFetchingRankings(false);
      }
    };
    fetchRankings();
  }, [leagueId, timeWindow, bootstrapReady]);

  // 格式化統計數據顯示
  const formatStatValue = (value, statKey) => {
    if (value === null || value === undefined) return '-';

    const statAbbr = extractStatAbbr(statKey);
    const formatted = formatStatDisplayValue(value, statKey);

    if (formatted !== value) {
      return formatted;
    }

    if (statAbbr === 'FP') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed.toFixed(2) : '-';
    }

    // Format 0 as gray
    if (Number(value) === 0) return <span className="text-slate-500 font-bold">0</span>;

    // 直接返回後端傳過來的數字
    return value;
  };

  // 今天／昨天的單日數據：球隊已登錄比賽、球員沒有數據 → 顯示「未上場」
  useEffect(() => {
    if (timeWindow !== 'Today' && timeWindow !== 'Yesterday') { setDnpIds(new Set()); setMinorIds(new Set()); return; }
    let cancelled = false;
    const day = new Date(Date.now() + 8 * 3600 * 1000 + (timeWindow === 'Yesterday' ? -86400000 : 0)).toISOString().slice(0, 10);
    fetch(`/api/playerStats/game-day-status?date=${day}`)
      .then((r) => r.json())
      .then((d) => { if (!cancelled) { setDnpIds(new Set((d?.dnp_player_ids || []).map(String))); setMinorIds(new Set((d?.minor_player_ids || []).map(String))); } })
      .catch(() => { if (!cancelled) { setDnpIds(new Set()); setMinorIds(new Set()); } });
    return () => { cancelled = true; };
  }, [timeWindow]);
  // 當天沒有數據時的標示：一軍期間沒上場 → 未上場；二軍期間 → 二軍；其餘 null（照常顯示數字或 -）
  const dayLabel = (player) => {
    if (playerStats[player.player_id]) return null;
    const id = String(player.player_id);
    return dnpIds.has(id) ? '未上場' : minorIds.has(id) ? '二軍' : null;
  };
  const isDnpPlayer = (player) => dayLabel(player) !== null;

  // 這個區間有沒有出賽：打者看出賽／打數、投手看登板／出局數。
  // 沒有資料列、或有列但沒出賽（整排都是 0、.000、0.00）一律顯示「-」，不要有的格子「-」、有的格子「0」。
  const hasPlayed = (stats) => ['gp', 'ab', 'pa', 'app', 'out', 'tbf'].some((k) => Number(stats?.[k]) > 0);

  // 取得球員的統計數據
  const getPlayerStat = (playerId, statKey) => {
    const stats = playerStats[playerId];
    if (!stats || !hasPlayed(stats)) {
      return '-';
    }

    // 提取最靠後的括號內的縮寫作為實際欄位名，例如 "Runs (R)" -> "R"
    let fieldName = statKey;
    const matches = statKey.match(/\(([^)]+)\)/g);
    if (matches) {
      fieldName = matches[matches.length - 1].replace(/[()]/g, ''); // 使用最後一個括號內的內容
    }

    // 1/0（BB=0 的 K/BB、0 局有失分的 ERA／WHIP…）顯示 INF
    if (isInfiniteRate(fieldName, stats)) return 'INF';

    const value = stats[fieldName.toLowerCase()];

    return formatStatValue(value, statKey);
  };

  const getStatAbbr = (cat) => {
    return extractStatAbbr(cat);
  };

  const getPlayerStatRaw = (playerId, statKey) => {
    const stats = playerStats[playerId];
    if (!stats) return -999;

    let fieldName = statKey;
    const matches = String(statKey || '').match(/\(([^)]+)\)/g);
    if (matches) {
      fieldName = matches[matches.length - 1].replace(/[()]/g, '');
    }

    const rawValue = stats[String(fieldName).toLowerCase()];
    if (rawValue === null || rawValue === undefined || rawValue === '') return -999;

    const parsed = Number(rawValue);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  // 根據 roster_positions 過濾守備位置
  const filterPositions = (player) => {
    let positionList = player.position_list;

    // 若無守備位置資料，根據球員類型給預設值
    if (!positionList) {
      positionList = player.batter_or_pitcher === 'batter' ? 'Util' : 'P';
    }

    // 解析位置列表
    const positions = positionList.split(',').map(p => p.trim());

    // 過濾出在 roster_positions 中存在的守位
    const validPositions = positions.filter(pos => {
      return rosterPositions[pos] && rosterPositions[pos] > 0;
    });

    // 若過濾後為空，返回 NA
    return validPositions.filter((p) => p !== 'NA').join(', ') || '—'; // 守位字串裡不放「NA」（那是二軍格的名稱）；沒有任何可放的守位就顯示「—」
  };

  const handleSort = (key) => {
    setSortConfig(current => ({
      key,
      direction: current.key === key && current.direction === 'desc' ? 'asc' : 'desc'
    }));
  };

  const isStartingToday = (player) => {
    if (!player?.player_id) return false;

    const playerType = (player.batter_or_pitcher || '').toLowerCase();
    const pid = String(player.player_id);

    if (playerType === 'batter') {
      if (!startingStatus.lineupTeams.has(player.team)) return false;
      return !!startingStatus.lineupByPlayerId[pid];
    }

    if (playerType === 'pitcher') {
      return startingStatus.pitcherPlayerIds.has(pid);
    }

    return false;
  };

  const filteredPlayers = useMemo(() => {
    let result = players.filter(player => {
      const matchesSearch = searchTerm === '' ||
        player.name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        player.original_name?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        player.team?.toLowerCase().includes(searchTerm.toLowerCase());

      const matchesType =
        (filterType === 'batter' && player.batter_or_pitcher === 'batter') ||
        (filterType === 'pitcher' && player.batter_or_pitcher === 'pitcher');

      const matchesIdentity = filterIdentity === 'all' ||
        player.identity?.toLowerCase() === filterIdentity.toLowerCase();

      // Team filter
      const matchesTeam = filterTeam === 'all' || player.team === filterTeam;

      // Position filter (check if player has the selected position)
      let matchesPosition = true;
      if (filterPosition !== 'all') {
        const playerPositions = player.position_list
          ? player.position_list.split(',').map(p => p.trim())
          : [];
        matchesPosition = playerPositions.includes(filterPosition);
      }

      const matchesStart = !filterStartOnly || isStartingToday(player);

      // Ownership filter
      const ownership = ownerships.find(o => o.player_id === player.player_id);
      let matchesOwnership = true;
      if (filterOwnership === 'market') {
        // FA + Waiver (not on any team)
        matchesOwnership = !ownership || (ownership.status || '').toLowerCase() === 'waiver';
      } else if (filterOwnership === 'waivers') {
        matchesOwnership = !!ownership && (ownership.status || '').toLowerCase() === 'waiver';
      } else if (filterOwnership === 'available') {
        matchesOwnership = !ownership; // Free agents only
      } else if (filterOwnership === 'myteam') {
        matchesOwnership = ownership && ownership.manager_id === myManagerId;
      } else if (filterOwnership === 'watched') {
        matchesOwnership = watchedPlayerIds.has(player.player_id);
      }

      // When user is typing a search term, bypass all filters except batter/pitcher type and start-only toggle
      if (searchTerm !== '') return matchesSearch && matchesType && matchesStart;

      return matchesSearch && matchesType && matchesIdentity && matchesOwnership && matchesTeam && matchesPosition && matchesStart;
    });

    if (sortConfig.key) {
      result.sort((a, b) => {
        let valA, valB;
        if (sortConfig.key === 'rank') {
          // Sort by Z-Score Rank
          const rankA = playerRankings[a.player_id] || 9999;
          const rankB = playerRankings[b.player_id] || 9999;
          valA = rankA;
          valB = rankB;
          // If ranks are equal (both unranked), sort by name
          if (valA === 9999 && valB === 9999) {
            if (a.name < b.name) return -1;
            if (a.name > b.name) return 1;
            return 0;
          }
        } else if (sortConfig.key === 'name') {
          valA = a.name;
          valB = b.name;
        } else if (sortConfig.key === 'roster_percentage') {
          valA = a.roster_percentage ?? 0;
          valB = b.roster_percentage ?? 0;
        } else {
          valA = getPlayerStatRaw(a.player_id, sortConfig.key);
          valB = getPlayerStatRaw(b.player_id, sortConfig.key);
        }

        if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
        if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }

    return result;
  }, [players, searchTerm, filterType, filterIdentity, filterOwnership, filterTeam, filterPosition, filterStartOnly, sortConfig, playerStats, playerRankings, ownerships, myManagerId, watchedPlayerIds, startingStatus]);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [searchTerm, filterType, filterIdentity, filterOwnership, filterTeam, filterPosition, filterStartOnly, sortConfig, timeWindow]);

  const isFantasyPoints = leagueSettings?.scoring_type === 'Head-to-Head Fantasy Points';

  const displayBatterCats = useMemo(() => {
    const forced = 'At Bats (AB)';
    const hasForced = batterStatCategories.some(c => getStatAbbr(c) === 'AB');
    const base = hasForced ? batterStatCategories : [forced, ...batterStatCategories];
    return isFantasyPoints ? ['Fantasy Points (FP)', ...base] : base;
  }, [batterStatCategories, isFantasyPoints]);

  const displayPitcherCats = useMemo(() => {
    const forced = 'Innings Pitched (IP)';
    const hasForced = pitcherStatCategories.some(c => getStatAbbr(c) === 'IP');
    const base = hasForced ? pitcherStatCategories : [forced, ...pitcherStatCategories];
    return isFantasyPoints ? ['Fantasy Points (FP)', ...base] : base;
  }, [pitcherStatCategories, isFantasyPoints]);

  // Ordinal suffix helper: 1 -> "1st", 2 -> "2nd", 3 -> "3rd", etc.
  const getOrdinal = (n) => {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };

  // Stats requiring PA/IP qualification (rate stats & lower-is-better stats)
  const batterQualifyStats = new Set(['cs', 'k', 'avg', 'gidp', 'obp', 'ops', 'slg']);
  const pitcherQualifyStats = new Set(['era', 'whip', 'bb/9', 'bb', 'er', 'ra', 'h/9', 'h', 'hbp', 'hr', 'ibb', 'k/9', 'k/bb', 'l', 'obpa', 'rl', 'win%']);

  // Stats where lower value = better ranking
  const batterLowerIsBetter = new Set(['cs', 'k', 'gidp']);
  const pitcherLowerIsBetter = new Set(['era', 'whip', 'bb/9', 'bb', 'er', 'ra', 'h/9', 'h', 'hbp', 'hr', 'ibb', 'l', 'obpa', 'rl']);

  // Compute CPBL stat rankings
  const cpblStatRankings = useMemo(() => {
    if (!playerStats || Object.keys(playerStats).length === 0) return {};

    const allStats = Object.entries(playerStats);
    const qualifyKey = filterType === 'batter' ? 'pa' : 'ip';
    const categories = filterType === 'batter' ? batterStatCategories : pitcherStatCategories;

    const qualifySet = filterType === 'batter' ? batterQualifyStats : pitcherQualifyStats;
    const lowerBetterSet = filterType === 'batter' ? batterLowerIsBetter : pitcherLowerIsBetter;

    // First filter out players with absolutely no stats
    const activePlayers = allStats.filter(([_, s]) => s[qualifyKey] != null && Number(s[qualifyKey]) > 0);

    // Sort active players by PA/IP descending to find top 60%
    const sortedByTime = [...activePlayers].sort((a, b) => Number(b[1][qualifyKey]) - Number(a[1][qualifyKey]));

    // Top 60% cutoff for Qualification
    const cutoff = Math.ceil(sortedByTime.length * 0.6);
    const qualifiedIds = new Set(sortedByTime.slice(0, cutoff).map(([id]) => String(id)));

    // For each scoring category, rank players
    const rankings = {}; // { player_id_string: { statAbbr: rank } }

    categories.forEach(cat => {
      const abbr = getStatAbbr(cat).toLowerCase();
      const requiresQualify = qualifySet.has(abbr);
      const isLowerBetter = lowerBetterSet.has(abbr);

      // Collect players with valid (non-null) stat values
      const entries = activePlayers
        // If it requires qualification, must be in top 60%
        .filter(([id]) => !requiresQualify || qualifiedIds.has(String(id)))
        .map(([id, s]) => ({ id: String(id), val: s[abbr] }))
        .filter(e => e.val != null && e.val !== '' && !isNaN(Number(e.val)))
        .map(e => ({ ...e, val: Number(e.val) }))
        .sort((a, b) => isLowerBetter ? a.val - b.val : b.val - a.val);

      let previousVal;
      let currentRank = 0;
      entries.forEach((entry, idx) => {
        if (idx === 0 || entry.val !== previousVal) {
          currentRank = idx + 1;
          previousVal = entry.val;
        }
        if (!rankings[entry.id]) rankings[entry.id] = {};
        rankings[entry.id][abbr] = currentRank;
      });
    });

    return rankings;
  }, [playerStats, filterType, batterStatCategories, pitcherStatCategories]);

  const getTeamAbbr = (team) => {
    switch (team) {
      case '統一獅': return 'UL';
      case '富邦悍將': return 'FG';
      case '樂天桃猿': return 'RM';
      case '中信兄弟': return 'B';
      case '味全龍': return 'W';
      case '台鋼雄鷹': return 'TSG';
      default: return team;
    }
  };

  const getTeamColor = (team) => {
    switch (team) {
      case '統一獅':
        return 'text-orange-500 dark:text-orange-400';
      case '富邦悍將':
        return 'text-blue-600 dark:text-blue-400';
      case '台鋼雄鷹':
        return 'text-green-600 dark:text-green-400';
      case '味全龍':
        return 'text-red-600 dark:text-red-400';
      case '樂天桃猿':
        return 'text-rose-600 dark:text-rose-400';
      case '中信兄弟':
        return 'text-yellow-600 dark:text-yellow-400';
      default:
        return 'text-slate-500 dark:text-slate-400';
    }
  };

  // 根據 manager_id 取得該成員在此聯盟的 nickname
  const getOwnerNickname = (managerId) => {
    const m = members.find(x => x.manager_id === managerId);
    return m?.nickname || '-';
  };

  // 將 ownership 狀態顯示成標籤
  const renderStatusTag = (player) => {
    const ownership = ownerships.find(o => o.player_id === player.player_id);
    const chip = 'inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-bold whitespace-nowrap';
    if (!ownership) {
      return <span className={`${chip} bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300`}>FA</span>;
    }

    const status = (ownership.status || '').toLowerCase();
    if (status === 'waiver') {
      const off = ownership.off_waiver ? new Date(ownership.off_waiver) : null;
      const md = off ? `${off.getMonth() + 1}/${off.getDate()}` : '-';
      return <span className={`${chip} bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300`}>Waiver {md}</span>;
    }

    if (status === 'on team') {
      const nick = getOwnerNickname(ownership.manager_id);
      const mine = ownership.manager_id === myManagerId;
      return (
        <span className={`${chip} max-w-[8rem] truncate ${mine ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-500/15 dark:text-cyan-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'}`} title={nick}>
          {mine ? '我的球員' : nick}
        </span>
      );
    }

    return null;
  };

  // Pre-Check Logic
  const preCheckAddPlayer = async (player) => {
    // Reset state from previous operation
    setProjectedAddSlot('');
    setCurrentRosterState([]);
    setNaLimitState(0);
    setAllowNaToNaSlot(false);
    setDropCandidateID(null);

    // 0. Check Acquisition Limit
    if (acquisitionData && acquisitionData.limit !== 'No Maximum') {
      const limit = parseInt(acquisitionData.limit);
      const usage = parseInt(acquisitionData.usage);
      if (usage >= limit) {
        setErrorMessage(`本週的 Add 次數已達上限（${usage}/${limit}），無法再加入球員。`);
        setShowError(true);
        setTimeout(() => setShowError(false), 3000);
        return;
      }
    }
    // 1. Fetch Roster & Settings for precise calculation
    try {
      setCheckingAdd(true);
      const [rosterRes, settingsRes] = await Promise.all([
        fetch(`/api/league/${leagueId}/roster?manager_id=${myManagerId}`),
        fetch(`/api/league-settings?league_id=${leagueId}`)
      ]);

      const rosterData = await rosterRes.json();
      const settingsData = await settingsRes.json();

      const myRoster = rosterData.roster || [];
      const settings = settingsData.data || {};
      const rosterConfig = settings.roster_positions || {}; // e.g. { Minor: 2, C: 1, ... }

      // 🚨 MAJOR-on-NA Block: if any of your players is MAJOR but sitting on NA slot, block ALL adds
      const majorOnNaPlayers = myRoster.filter(
        p => p.position === 'NA' && (p.real_life_status || '').toUpperCase() === 'MAJOR'
      );
      if (majorOnNaPlayers.length > 0) {
        const nameList = majorOnNaPlayers.map(p => p.name).join(', ');
        setErrorMessage(
          `無法加入球員：[${nameList}] 已升上一軍，但還佔著 NA 格，請先把他移到一般格位。`
        );
        setShowError(true);
        setTimeout(() => setShowError(false), 6000);
        setCheckingAdd(false);
        return;
      }

      // Limits
      const onTeamLimit = parseInt(settings.foreigner_on_team_limit) || 999;
      const activeLimit = parseInt(settings.foreigner_active_limit) || 999;

      // Calculate Roster Size Limits from roster_positions
      // Total Limit = Sum of all position counts
      const totalRosterLimit = Object.values(rosterConfig).reduce((sum, count) => sum + count, 0);

      // Active Roster Limit = Sum of positions EXCLUDING 'Minor' and 'NA'
      // Note: roster_positions key for Minor might be 'Minor' or something else, but standard is 'Minor'
      const activeRosterLimit = Object.entries(rosterConfig)
        .filter(([key]) => !['Minor', 'NA'].includes(key))
        .reduce((sum, [_, count]) => sum + count, 0);

      // 2. Identify Player & Slot
      const isForeigner = player.identity?.toLowerCase() === 'foreigner';
      const status = (player.real_life_status || 'Active').toUpperCase();
      const isNaEligible = isNaEligibleStatus(status);

      // NA 格數量（舊資料的鍵叫 'Minor'）
      const minorLimit = getNaLimit(rosterConfig);

      // Check if league allows moving directly to NA/Injury slot
      // Value is usually 'Yes' or 'No', make case insensitive
      const allowNa = (settings.allow_injured_to_injury_slot || '').toLowerCase() === 'yes';

      // Store for dynamic recalc
      setCurrentRosterState(myRoster);
      setNaLimitState(minorLimit);
      setAllowNaToNaSlot(allowNa);

      const currentMinorCount = myRoster.filter(p => ['NA', 'Minor'].includes(p.position)).length;

      console.log('--- NA Slot Calculation ---');
      console.log('Eligible:', isNaEligible);
      console.log('AllowDirectNA:', allowNa);
      console.log('CurrentUsage:', currentMinorCount, '/', minorLimit);

      let targetSlot = 'BN';
      // Only set to NA if: 1. Eligible, 2. Slot available, 3. League Setting allows it
      if (allowNa && isNaEligible && currentMinorCount < minorLimit) {
        targetSlot = 'NA';
      }
      console.log('Decided Target Slot:', targetSlot);

      setProjectedAddSlot(targetSlot);

      // 3. Check Limits
      let violation = null;
      let vType = '';

      // --- A. Foreigner Check (High Priority) ---
      // If adding a foreigner violates foreigner limits, we MUST flag this first
      // so the user is forced to drop a foreigner.
      if (isForeigner) {
        const currentForeigners = myRoster.filter(p => p.identity?.toLowerCase() === 'foreigner');
        const onTeamCount = currentForeigners.length;

        // Calculate Active Foreigners (active includes BN, excludes NA)
        const activeForeigners = currentForeigners.filter(p => !['NA', 'Minor'].includes(p.position));
        const activeCount = activeForeigners.length;

        // Check On-Team Limit
        if (onTeamCount + 1 > onTeamLimit) {
          violation = `外籍球員名單已達上限（上限 ${onTeamLimit} 位）`;
          vType = 'foreigner_limit';
        }

        // Check Active Limit (Only if adding to Active slot)
        const isTargetActive = !['NA', 'Minor'].includes(targetSlot);
        if (!violation && isTargetActive) {
          if (activeCount + 1 > activeLimit) {
            violation = `先發外籍球員已達上限（上限 ${activeLimit} 位）`;
            vType = 'foreigner_active_limit';
          }
        }
      }

      // --- B. Total Roster Limit Check ---
      if (!violation) {
        const currentTotalCount = myRoster.length;
        if (currentTotalCount + 1 > totalRosterLimit) {
          violation = `名單已滿（${totalRosterLimit}/${totalRosterLimit}）`;
          vType = 'roster_limit';
        }
      }

      // --- C. Active Roster Limit Check ---
      // Only applicable if targetSlot is NOT Minor/NA
      if (!violation) {
        const isTargetActive = !['NA', 'Minor'].includes(targetSlot);
        if (isTargetActive) {
          const currentActiveCount = myRoster.filter(p => !['NA', 'Minor'].includes(p.position)).length;
          if (currentActiveCount + 1 > activeRosterLimit) {
            violation = `先發名單已滿（${activeRosterLimit}/${activeRosterLimit}）`;
            vType = 'active_roster_limit';
          }
        }
      }

      if (violation) {
        setLimitViolationMsg(violation);
        setViolationType(vType);
        setPendingAddPlayer(player);
        setDropCandidateID(null); // Reset selection
        setShowAddDropModal(true); // Force Drop
      } else {
        // Safe to Add standardly
        setPlayerToAdd(player);
        setShowConfirmAdd(true); // Normal Confirm
      }

    } catch (e) {
      console.error(e);
      setError('檢查能否加入時發生錯誤，請稍後再試');
    } finally {
      setCheckingAdd(false);
    }
  };

  // Auto-recalculate Slot when Drop Candidate Changes
  useEffect(() => {
    if (!pendingAddPlayer || !currentRosterState) return;

    // Logic similar to Initial Check but considering Drop
    const status = (pendingAddPlayer.real_life_status || 'Active').toUpperCase();
    const isNaEligible = isNaEligibleStatus(status);

    // Count NA usage
    let currentMinorCount = currentRosterState.filter(p => ['NA', 'Minor'].includes(p.position)).length;

    // Adjust if Drop Candidate is in NA
    if (dropCandidateID) {
      const dropPlayerPosition = currentRosterState.find(p => p.player_id === dropCandidateID)?.position;
      if (['NA', 'Minor'].includes(dropPlayerPosition)) {
        currentMinorCount = Math.max(0, currentMinorCount - 1);
      }
    }

    let targetSlot = 'BN';
    if (allowNaToNaSlot && isNaEligible && currentMinorCount < (naLimitState || 0)) {
      targetSlot = 'NA';
    }

    if (targetSlot !== projectedAddSlot) {
      setProjectedAddSlot(targetSlot);
    }

  }, [dropCandidateID, pendingAddPlayer, currentRosterState, naLimitState, allowNaToNaSlot]);
  // 處理新增球員到隊伍
  const handleAddPlayer = async (player, isWaiver = false) => {
    if (!myManagerId) {
      alert('請先登入');
      return;
    }

    if (isWaiver) {
      // 解凍日已是台灣時間今天：不能再申請，點了就說明原因
      const waiverOwnership = ownerships.find(o => o.player_id === player.player_id);
      if (isWaiverClosed(waiverOwnership?.off_waiver)) {
        setErrorMessage(WAIVER_CLOSED_TEXT);
        setShowError(true);
        setTimeout(() => setShowError(false), 6000);
        return;
      }
      // 🚨 MAJOR-on-NA Block: fetch roster and check before opening waiver modal
      setCheckingWaiver(true);
      try {
        const rosterRes = await fetch(`/api/league/${leagueId}/roster?manager_id=${myManagerId}`);
        const rosterData = await rosterRes.json();
        const myRoster = rosterData.roster || [];
        const majorOnNaPlayers = myRoster.filter(
          p => p.position === 'NA' && (p.real_life_status || '').toUpperCase() === 'MAJOR'
        );
        if (majorOnNaPlayers.length > 0) {
          const nameList = majorOnNaPlayers.map(p => p.name).join(', ');
          setErrorMessage(
            `無法申請球員：[${nameList}] 已升上一軍，但還佔著 NA 格，請先把他移到一般格位。`
          );
          setShowError(true);
          setTimeout(() => setShowError(false), 6000);
          return;
        }
      } catch (e) {
        console.error('Waiver MAJOR-on-NA check failed:', e);
      } finally {
        setCheckingWaiver(false);
      }
      setPlayerToAdd(player);
      setWaiverMode(true);
      setShowConfirmAdd(true);
    } else {
      // FA Add - Run Precheck
      await preCheckAddPlayer(player);
    }
  };

  const confirmAddDrop = async () => {
    if (!pendingAddPlayer || !dropCandidateID) return;

    if (checkTradeInvolvement(dropCandidateID)) return;

    setIsAdding(true);

    // 🚨 MAJOR-on-NA Block for Add-Drop
    try {
      const rosterRes = await fetch(`/api/league/${leagueId}/roster?manager_id=${myManagerId}`);
      const rosterData = await rosterRes.json();
      const myRoster = rosterData.roster || [];
      const majorOnNaPlayers = myRoster.filter(
        p => p.position === 'NA' && (p.real_life_status || '').toUpperCase() === 'MAJOR'
      );
      if (majorOnNaPlayers.length > 0) {
        const nameList = majorOnNaPlayers.map(p => p.name).join(', ');
        setErrorMessage(
          `無法 Add-Drop：[${nameList}] 已升上一軍，但還佔著 NA 格，請先把他移到一般格位。`
        );
        setShowError(true);
        setTimeout(() => setShowError(false), 6000);
        setIsAdding(false);
        return;
      }
    } catch (e) {
      console.error('Add-drop MAJOR-on-NA check failed:', e);
    }

    try {
      const res = await fetch(`/api/league/${leagueId}/transaction/add-drop`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          managerId: myManagerId,
          addPlayerId: pendingAddPlayer.player_id,
          dropPlayerId: dropCandidateID,
          targetSlot: projectedAddSlot // Pass the frontend calculated slot
        })
      });
      const data = await res.json();

      if (data.success) {
        setShowAddDropModal(false);
        setSuccessMessage(`已加入 ${pendingAddPlayer.name}（${data.slot}），並放棄一位球員`);
        setShowSuccess(true);
        setTimeout(() => setShowSuccess(false), 3000);

        // Refresh
        setIsRefreshing(true);
        const ownershipsRes = await fetch(`/api/league/${leagueId}/ownership`);
        const od = await ownershipsRes.json();
        if (od.success) setOwnerships(od.ownerships || []);
        await fetchAcquisitions();
        setIsRefreshing(false);
      } else {
        setErrorMessage(data.error);
        setShowError(true);
        setTimeout(() => setShowError(false), 3000);
      }
    } catch (e) {
      console.error(e);
      setErrorMessage('交易失敗，請稍後再試');
      setShowError(true);
      setTimeout(() => setShowError(false), 3000);
    } finally {
      setIsAdding(false);
      setPendingAddPlayer(null);
      setDropCandidateID(null);
      setProjectedAddSlot(''); // Reset slot state
      setCurrentRosterState([]);
      setNaLimitState(0);
      setAllowNaToNaSlot(false);
    }
  };

  const checkTradeInvolvement = (playerId) => {
    if (activeTradePlayerIds.has(playerId)) {
      alert('這位球員正在處理中的交易裡，無法放棄。');
      return true;
    }
    return false;
  };

  // 處理 DROP 球員
  const handleDropPlayer = async (player) => {
    if (!myManagerId) {
      alert('請先登入');
      return;
    }

    if (checkTradeInvolvement(player.player_id)) return;

    if (isDropLockedByGameStart(player)) {
      setErrorMessage(`無法放棄 ${player.name}：比賽已開打，且他在先發名單中。`);
      setShowError(true);
      setTimeout(() => setShowError(false), 3000);
      return;
    }

    setPlayerToDrop(player);
    setShowConfirmDrop(true);
  };

  // 確認加入球員
  const confirmAddPlayer = async () => {
    if (!playerToAdd) return;
    try {
      setIsAdding(true);
      let res, data;
      if (waiverMode) {
        // Waiver申請
        // Find the ownership record to get off_waiver date
        const targetOwnership = ownerships.find(o => o.player_id === playerToAdd.player_id);
        const offWaiver = targetOwnership?.off_waiver;

        res = await fetch('/api/waiver_claims', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            league_id: leagueId,
            manager_id: myManagerId,
            player_id: playerToAdd.player_id,
            drop_player_id: waiverDropPlayerId || null,
            off_waiver: offWaiver
          })
        });
        data = await res.json();
        if (data.success) {
          setShowConfirmAdd(false);
          setIsAdding(false);
          setWaiverSuccessMsg('Waiver 申請已送出！');
          setShowWaiverSuccess(true);
          setTimeout(() => setShowWaiverSuccess(false), 4000);
        } else {
          setShowConfirmAdd(false);
          setIsAdding(false);
          setWaiverErrorMsg(data.error || 'Waiver 申請失敗');
          setShowWaiverError(true);
          setTimeout(() => setShowWaiverError(false), 15000);
        }
      } else {
        // FA 直接加入
        res = await fetch(`/api/league/${leagueId}/ownership`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            player_id: playerToAdd.player_id,
            manager_id: myManagerId,
            position: projectedAddSlot // Ensure we request the specific slot we showed the user
          })
        });
        data = await res.json();
        if (data.success) {
          setIsAdding(false);
          setShowConfirmAdd(false);
          setSuccessMessage('球員已加入！');
          setShowSuccess(true);
          setTimeout(() => setShowSuccess(false), 2000);
          setIsRefreshing(true);
          const ownershipsRes = await fetch(`/api/league/${leagueId}/ownership`);
          const ownershipsData = await ownershipsRes.json();
          if (ownershipsData.success) {
            setOwnerships(ownershipsData.ownerships || []);
          }
          await fetchAcquisitions();
          setIsRefreshing(false);
        } else {
          setIsAdding(false);
          setShowConfirmAdd(false);
          setErrorMessage(data.error || '未知錯誤');
          setShowError(true);
          setTimeout(() => setShowError(false), 3000);
        }
      }
    } catch (err) {
      setIsAdding(false);
      setShowConfirmAdd(false);
      if (waiverMode) {
        setWaiverErrorMsg('Waiver 申請失敗，請稍後再試');
        setShowWaiverError(true);
        setTimeout(() => setShowWaiverError(false), 4000);
      } else {
        setErrorMessage('操作失敗，請稍後再試');
        setShowError(true);
        setTimeout(() => setShowError(false), 3000);
      }
      setIsRefreshing(false);
    } finally {
      setPlayerToAdd(null);
      setWaiverMode(false);
      setWaiverDropPlayerId('');
      setProjectedAddSlot(''); // Reset slot state
      setCurrentRosterState([]);
      setNaLimitState(0);
      setAllowNaToNaSlot(false);
    }
  };

  // 確認 DROP 球員
  const confirmDropPlayer = async () => {
    if (!playerToDrop) return;

    try {
      setIsDropping(true);

      const requestBody = {
        player_id: playerToDrop.player_id,
        manager_id: myManagerId
      };

      const res = await fetch(`/api/league/${leagueId}/ownership`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody)
      });

      const data = await res.json();

      if (data.success) {
        // 關閉對話框
        setIsDropping(false);
        setShowConfirmDrop(false);

        // 顯示成功動畫
        setSuccessMessage('球員已放棄！');
        setShowSuccess(true);
        setTimeout(() => setShowSuccess(false), 2000);

        // 重新載入 ownerships 資料
        setIsRefreshing(true);
        const ownershipsRes = await fetch(`/api/league/${leagueId}/ownership`);
        const ownershipsData = await ownershipsRes.json();
        if (ownershipsData.success) {
          setOwnerships(ownershipsData.ownerships || []);
        }
        setIsRefreshing(false);
      } else {
        // 顯示失敗動畫
        setIsDropping(false);
        setShowConfirmDrop(false);
        setErrorMessage(data.error || '未知錯誤');
        setShowError(true);
        setTimeout(() => setShowError(false), 3000);
      }
    } catch (err) {
      console.error('Drop player error:', err);
      setIsDropping(false);
      setShowConfirmDrop(false);
      setErrorMessage('操作失敗，請稍後再試');
      setShowError(true);
      setTimeout(() => setShowError(false), 3000);
      setIsRefreshing(false);
    } finally {
      setPlayerToDrop(null);
      setProjectedAddSlot(''); // Reset slot state
      setCurrentRosterState([]);
      setNaLimitState(0);
      setAllowNaToNaSlot(false);
    }
  };

  // 取得自己和對方的球員名單
  const getMyPlayers = () => {
    return ownerships.filter(o => o.manager_id === myManagerId && o.status?.toLowerCase() === 'on team');
  };
  const getTheirPlayers = () => {
    return ownerships.filter(o => o.manager_id === tradeTargetManagerId && o.status?.toLowerCase() === 'on team');
  };

  // 彈窗送出
  const handleSubmitTrade = async () => {
    // 先设置loading状态，给用户立即反馈
    setTradeLoading(true);

    if (!selectedMyPlayers.length || !selectedTheirPlayers.length) {
      setTradeErrorMessage({
        title: '無法送出',
        description: '雙方都至少要選一位球員。'
      });
      setShowTradeErrorNotification(true);
      setTimeout(() => {
        setShowTradeErrorNotification(false);
      }, 4000);
      setTradeLoading(false); // 重置loading状态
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
          recipient_player_ids: selectedTheirPlayers
        })
      });
      const data = await res.json();
      if (data.success) {
        setTradeSuccessMessage({
          title: '交易提案已送出！',
          description: '你的交易提案已送出，等待對方回應。'
        });
        setShowTradeSuccessNotification(true);
        setShowTradeModal(false); // 立即关闭modal避免重复提交
        setTimeout(() => {
          setShowTradeSuccessNotification(false);
        }, 4000);
      } else {
        setTradeErrorMessage({
          title: '交易失敗',
          description: data.error || '無法送出交易提案，請稍後再試。'
        });
        setShowTradeErrorNotification(true);
        setTimeout(() => {
          setShowTradeErrorNotification(false);
        }, 4000);
      }
    } catch (err) {
      setTradeErrorMessage({
        title: '交易失敗',
        description: '交易失敗，請稍後再試'
      });
      setShowTradeErrorNotification(true);
      setTimeout(() => {
        setShowTradeErrorNotification(false);
      }, 4000);
    } finally {
      setTradeLoading(false);
    }
  };

  // 截止日當天還可以交易，過了當天就不行；用台灣日期判斷（和伺服器、資料庫一致）
  const isTradeDeadlinePassed = () => isDeadlinePassed(tradeEndDate);

  const getPlayerActionButton = (player) => {
    // 查找該球員的 ownership 資料
    const ownership = ownerships.find(
      o => o.player_id === player.player_id
    );

    // Check League Status
    const allowedStatuses = ['post-draft & pre-season', 'in season', 'playoffs'];
    // Normalize status just in case (e.g. In Season vs in_season) - usually DB uses lowercase specific enum
    // If unknown, default to hide? Or show? Safe is hide.
    // Assuming API returns raw DB value: 'pre_season', 'in_season', 'playoffs', 'post_season'
    const currentStatus = (leagueStatus || '').toLowerCase();

    if (!allowedStatuses.includes(currentStatus)) {
      return <div className="h-8 w-8"></div>;
    }


    // 如果沒有找到 ownership，顯示綠色 + 按鈕
    if (!ownership) {
      return (
        <button
          onClick={() => !isCurrentUserEliminated() && handleAddPlayer(player)}
          disabled={isCurrentUserEliminated()}
          className={`h-8 w-8 rounded-full flex items-center justify-center text-lg font-bold transition-colors ${isCurrentUserEliminated() ? 'bg-emerald-500/30 text-white/60 cursor-not-allowed' : 'bg-emerald-500 text-white hover:bg-emerald-400'}`}
        >
          +
        </button>
      );
    }

    // 如果是 waiver 狀態，顯示黃色 + 按鈕
    if (ownership.status?.toLowerCase() === 'waiver') {
      const waiverClosed = isWaiverClosed(ownership.off_waiver);
      return (
        <button
          onClick={() => !isCurrentUserEliminated() && handleAddPlayer(player, true)}
          disabled={isCurrentUserEliminated()}
          className={`h-8 w-8 rounded-full flex items-center justify-center text-lg font-bold transition-colors ${waiverClosed ? 'bg-amber-700/60 text-white/80' : isCurrentUserEliminated() ? 'bg-amber-400/30 text-white/60 cursor-not-allowed' : 'bg-amber-400 text-white hover:bg-amber-500'}`}
          title={waiverClosed ? WAIVER_CLOSED_TEXT : "Waiver 申請"}
        >
          +
        </button>
      );
    }

    const status = ownership.status?.toLowerCase();

    // 如果 status 是 waiver，顯示占位符以保持對齊
    if (status === 'waiver') {
      return (
        <div className="h-8 w-8"></div>
      );
    }

    // 如果 status 是 on team
    if (status === 'on team') {
      // 檢查是否是自己的球員
      if (ownership.manager_id === myManagerId) {

        // Check Trade Lock
        if (activeTradePlayerIds.has(player.player_id)) {
          return (
            <button
              onClick={() => {
                setLockedPlayerAlert(player.name);
                setTimeout(() => setLockedPlayerAlert(null), 3000);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-400/40 bg-slate-500/10 text-sm text-slate-500 cursor-not-allowed"
              title="這位球員正在交易中，已鎖定"
            >
              🔒
            </button>
          );
        }

        if (isDropLockedByGameStart(player)) {
          return (
            <button
              onClick={() => {
                setErrorMessage(`無法放棄 ${player.name}：比賽已開打，且他在先發名單中。`);
                setShowError(true);
                setTimeout(() => setShowError(false), 3000);
              }}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-400/40 bg-slate-500/10 text-sm text-slate-500 cursor-not-allowed"
              title="無法放棄：比賽已開打，且他在先發名單中"
            >
              🔒
            </button>
          );
        }

        // Check if eliminated
        if (isCurrentUserEliminated()) {
          return (
            <button
              disabled
              className="flex h-8 w-8 items-center justify-center rounded-full bg-red-500/30 text-lg font-bold text-white/60 cursor-not-allowed"
              title="你已被淘汰，無法異動"
            >
              −
            </button>
          );
        }

        // 紅色底的 -
        return (
          <button
            onClick={() => handleDropPlayer(player)}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-red-500 text-lg font-bold text-white transition-colors hover:bg-red-400"
            title="Drop（放棄球員）"
          >
            −
          </button>
        );
      } else {
        // Check Trade Deadline
        if (isTradeDeadlinePassed()) {
          return <div className="h-8 w-8"></div>;
        }

        // Check if eliminated
        if (isCurrentUserEliminated()) {
          return (
            <button
              disabled
              className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-500/30 text-base font-bold text-white/60 cursor-not-allowed"
              title="你已被淘汰，無法異動"
            >
              ⇌
            </button>
          );
        }

        // 藍色框的 ⇌
        return (
          <button
            className="flex h-8 w-8 items-center justify-center rounded-full bg-sky-500 text-base font-bold text-white transition-colors hover:bg-sky-400"
            onClick={() => {
              setTradeTargetManagerId(ownership.manager_id);
              setShowTradeModal(true);
              setSelectedMyPlayers([]);
              setSelectedTheirPlayers([]);
            }}
            title="Trade（提出交易）"
          >
            ⇌
          </button>
        );
      }
    }

    // 其他狀態不顯示按鈕
    return null;
  };

  // Trade Validation
  const validateTradeRoster = (currentRoster, losingPlayerIds, gainingPlayerIds, settings) => {
    // 1. Calculate future roster
    const losingSet = new Set(losingPlayerIds);
    const futureRoster = currentRoster.filter(p => !losingSet.has(p.player_id));

    // gainingPlayerIds are just IDs, need player objects.
    // Use `players` list to find info.
    const gainingPlayers = players.filter(p => gainingPlayerIds.includes(p.player_id));

    // Add gaining players to future roster. Assume they go to BN (Active).
    const futureRosterWithIncoming = [
      ...futureRoster,
      ...gainingPlayers.map(p => ({ ...p, position: 'BN', identity: p.identity || 'local' }))
    ];

    // 2. Counts
    const rosterConfig = settings.roster_positions || {};
    const totalLimit = Object.values(rosterConfig).reduce((sum, count) => sum + count, 0);

    const foreigners = futureRosterWithIncoming.filter(p => p.identity?.toLowerCase() === 'foreigner');
    const foreignerCount = foreigners.length;
    const foreignerLimit = parseInt(settings.foreigner_on_team_limit) || 999;

    // Active Counts (Exclude NA and Minor)
    const activePlayers = futureRosterWithIncoming.filter(p => {
      const pos = (p.position || '').toUpperCase();
      return !['NA', 'MINOR', 'DL', 'IL'].includes(pos);
    });
    const activeCount = activePlayers.length;

    // Calculate Active Limit (Sum of all slots except NA/Minor/DL/IL)
    const activeLimit = Object.entries(rosterConfig)
      .filter(([key]) => {
        const k = key.toUpperCase();
        return !['MINOR', 'NA', 'DL', 'IL'].includes(k);
      })
      .reduce((sum, [_, count]) => sum + count, 0);

    const activeForeigners = activePlayers.filter(p => p.identity?.toLowerCase() === 'foreigner');
    const activeForeignerCount = activeForeigners.length;
    const activeForeignerLimit = parseInt(settings.foreigner_active_limit) || 999;

    // 3. Check violations
    const violations = [];
    if (futureRosterWithIncoming.length > totalLimit) violations.push(`球員總數 ${futureRosterWithIncoming.length}/${totalLimit}`);
    if (activeCount > activeLimit) violations.push(`先發球員 ${activeCount}/${activeLimit}`);
    if (foreignerCount > foreignerLimit) violations.push(`外籍球員 ${foreignerCount}/${foreignerLimit}`);
    if (activeForeignerCount > activeForeignerLimit) violations.push(`先發外籍球員 ${activeForeignerCount}/${activeForeignerLimit}`);

    return violations;
  };

  // 交易視窗
  const renderTradeSide = ({ title, tone, owners, selected, setSelected, roster }) => (
    <div className="flex max-h-[40vh] flex-col overflow-hidden sm:h-full">
      <h3 className={`mb-2 shrink-0 text-sm font-black tracking-wide ${tone === 'mine' ? 'text-cyan-600 dark:text-cyan-300' : 'text-sky-600 dark:text-sky-300'}`}>{title}</h3>
      <div className="flex-1 space-y-2 overflow-y-auto pr-1">
        {owners.length === 0 && <div className="p-2 text-sm italic text-slate-500">沒有可交易的球員</div>}
        {owners.map((o) => {
          const player = players.find(p => p.player_id === o.player_id);
          if (!player) return null;
          const isSelected = selected.includes(o.player_id);
          const rosterEntry = roster.find(r => r.player_id === o.player_id);
          const currentSlot = rosterEntry?.position || '-';
          const ring = tone === 'mine' ? 'border-cyan-500 bg-cyan-500/10' : 'border-sky-500 bg-sky-500/10';
          const check = tone === 'mine' ? 'bg-cyan-500 border-cyan-500' : 'bg-sky-500 border-sky-500';
          return (
            <label
              key={o.player_id}
              className={`flex shrink-0 cursor-pointer items-center gap-3 rounded-xl border p-2 transition-colors ${isSelected ? ring : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-white/10 dark:bg-slate-800/50 dark:hover:bg-slate-800'}`}
            >
              <input
                type="checkbox"
                className="hidden"
                checked={isSelected}
                onChange={e => {
                  setSelected(val => e.target.checked ? [...val, o.player_id] : val.filter(id => id !== o.player_id));
                }}
              />
              <div className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${isSelected ? check : 'border-slate-400'}`}>
                {isSelected && <svg className="h-3 w-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
              </div>
              <PlayerAvatar player={player} />
              <div className="flex min-w-0 flex-col">
                <div className="truncate text-sm font-bold text-slate-900 dark:text-slate-100">{player.name}</div>
                <div className="flex items-center gap-1.5 truncate text-xs text-slate-500 dark:text-slate-400">
                  <span className={`${getTeamColor(player.team)} font-bold`}>{getTeamAbbr(player.team)}</span>
                  <span className="h-1 w-1 rounded-full bg-slate-400"></span>
                  <span>{filterPositions(player)}</span>
                  <span className="ml-1 font-bold text-amber-600 dark:text-amber-400">({currentSlot})</span>
                </div>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );

  const renderTradeModal = () => {
    if (!showTradeModal) return null;
    const myPlayers = getMyPlayers();
    const theirPlayers = getTheirPlayers();
    const myNick = members.find(m => m.manager_id === myManagerId)?.nickname || '我';
    const theirNick = members.find(m => m.manager_id === tradeTargetManagerId)?.nickname || '對方';

    // Validate
    const myViolations = validateTradeRoster(tradeMyRoster, selectedMyPlayers, selectedTheirPlayers, leagueSettings);
    const theirViolations = validateTradeRoster(tradeTheirRoster, selectedTheirPlayers, selectedMyPlayers, leagueSettings);

    const isValid = myViolations.length === 0 && theirViolations.length === 0;

    return (
      <div className="fixed inset-0 z-[100005] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" onClick={() => setShowTradeModal(false)}>
        <div className={`relative flex max-h-[92vh] w-full ${tradeStep === 2 ? 'max-w-5xl' : 'max-w-2xl'} flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900 sm:rounded-3xl`} onClick={(e) => e.stopPropagation()}>
          <div className="flex shrink-0 items-center justify-between border-b border-beige-300 bg-beige-200 px-4 py-4 text-slate-900 dark:border-transparent dark:bg-slate-950 dark:text-white sm:px-6">
            <h2 className="flex items-center gap-2 text-lg font-black sm:text-xl">
              <span className="text-2xl text-cyan-600 dark:text-cyan-300">⇌</span> 交易提案
            </h2>
            <button className="rounded-full p-1 text-2xl leading-none text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white" onClick={() => setShowTradeModal(false)} aria-label="關閉">×</button>
          </div>

          {isFetchingTradeData ? (
            <PageLoader text="載入雙方名單中…" />
          ) : (
            <>
              <div className="flex shrink-0 items-center gap-3 px-4 pt-3 sm:px-6">
                {[[1, '選擇球員'], [2, '比較數據並送出']].map(([n, label], i) => (
                  <React.Fragment key={n}>
                    {i > 0 && <span className="h-px w-6 bg-slate-300 dark:bg-white/20" />}
                    <span className={`flex items-center gap-1.5 text-xs font-bold ${tradeStep === n ? 'text-cyan-700 dark:text-cyan-300' : 'text-slate-400 dark:text-slate-500'}`}>
                      <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${tradeStep === n ? 'bg-cyan-500 text-white' : 'bg-slate-200 dark:bg-white/10'}`}>{n}</span>{label}
                    </span>
                  </React.Fragment>
                ))}
              </div>

              {tradeStep === 2 && (
                <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2 pt-3 sm:px-6">
                  <TradeStatsCompare
                    leagueId={leagueId}
                    myNick={myNick}
                    theirNick={theirNick}
                    myPlayers={myPlayers.filter((o) => selectedMyPlayers.includes(o.player_id)).map((o) => players.find((p) => p.player_id === o.player_id)).filter(Boolean)}
                    theirPlayers={theirPlayers.filter((o) => selectedTheirPlayers.includes(o.player_id)).map((o) => players.find((p) => p.player_id === o.player_id)).filter(Boolean)}
                  />
                </div>
              )}

              <div className={`flex shrink-0 justify-between px-4 pb-2 pt-4 text-sm font-bold sm:px-6 ${tradeStep === 2 ? 'hidden' : ''}`}>
                <div className="text-cyan-600 dark:text-cyan-300">{myNick}</div>
                <div className="text-sky-600 dark:text-sky-300">{theirNick}</div>
              </div>

              <div className={`grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden px-4 pb-2 sm:grid-cols-2 sm:gap-6 sm:px-6 ${tradeStep === 2 ? 'hidden' : ''}`}>
                {renderTradeSide({ title: '我的球員', tone: 'mine', owners: myPlayers, selected: selectedMyPlayers, setSelected: setSelectedMyPlayers, roster: tradeMyRoster })}
                {renderTradeSide({ title: '對方的球員', tone: 'their', owners: theirPlayers, selected: selectedTheirPlayers, setSelected: setSelectedTheirPlayers, roster: tradeTheirRoster })}
              </div>

              {tradeStep === 1 && (myViolations.length > 0 || theirViolations.length > 0) && (
                <div className="px-4 pb-2 sm:px-6">
                  <div className="rounded-xl border border-red-200 bg-red-50 p-3 dark:border-red-500/30 dark:bg-red-500/10">
                    <h4 className="mb-1 text-sm font-bold text-red-700 dark:text-red-300">⚠ 陣容不符合規定</h4>
                    <ul className="list-inside list-disc space-y-0.5 text-xs text-red-700 dark:text-red-200">
                      {myViolations.map((v, i) => <li key={`my-${i}`}>你：{v}</li>)}
                      {theirViolations.map((v, i) => <li key={`their-${i}`}>{theirNick}：{v}</li>)}
                    </ul>
                  </div>
                </div>
              )}

              <div className="flex shrink-0 flex-col gap-2 border-t border-slate-200 px-4 py-3 dark:border-white/10 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4">
                <div className="text-[11px] italic text-slate-500 dark:text-slate-400">* 收到的球員會先放在 BN（板凳）。</div>
                <div className="flex w-full justify-end gap-2 sm:w-auto sm:gap-3">
                  <button
                    className="rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
                    onClick={() => (tradeStep === 2 ? setTradeStep(1) : setShowTradeModal(false))}
                    disabled={tradeLoading}
                  >{tradeStep === 2 ? '上一步' : '取消'}</button>
                  {tradeStep === 1 ? (
                    <button
                      data-testid="trade-next"
                      className={`rounded-xl px-5 py-2 text-sm font-bold shadow ${isValid && selectedMyPlayers.length > 0 && selectedTheirPlayers.length > 0
                        ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                        : 'cursor-not-allowed bg-slate-300 text-slate-500 dark:bg-slate-700'
                        }`}
                      onClick={() => setTradeStep(2)}
                      disabled={!isValid || selectedMyPlayers.length === 0 || selectedTheirPlayers.length === 0}
                    >下一步：比較數據</button>
                  ) : (
                  <button
                    className={`flex items-center gap-2 rounded-xl px-5 py-2 text-sm font-bold shadow ${isValid && !tradeLoading
                      ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                      : 'cursor-not-allowed bg-slate-300 text-slate-500 dark:bg-slate-700'
                      }`}
                    onClick={handleSubmitTrade}
                    disabled={tradeLoading || !isValid}
                  >
                    {tradeLoading && (
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-slate-950 border-t-transparent"></div>
                    )}
                    {tradeLoading ? '送出中…' : '送出交易'}
                  </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <PageLoader text="載入球員中…" />
    );
  }

  const renderStartingBadge = (player) => {
    if (!player?.player_id) return null;

    const playerType = (player.batter_or_pitcher || '').toLowerCase();
    const pid = String(player.player_id);
    const badge = 'rounded px-1.5 py-0.5 text-[10px] font-bold text-white';

    if (playerType === 'batter') {
      if (!startingStatus.lineupTeams.has(player.team)) return null;
      if (isStartingToday(player)) {
        const battingNo = startingStatus.lineupByPlayerId[pid];
        return <span className={`${badge} bg-green-600`} title="今日先發打序">{battingNo}</span>;
      }
      return <span className={`${badge} bg-red-600`} title="今日不在先發名單">X</span>;
    }

    if (playerType === 'pitcher' && isStartingToday(player)) {
      return <span className={`${badge} bg-green-600`} title="今日先發投手">V</span>;
    }

    return null;
  };

  // 今日比賽資訊
  const renderGameInfo = (player) => {
    const g = player.game_info;
    if (!g) return <span className="text-xs text-slate-400">今日無賽事</span>;
    if (g.is_postponed) return <span className="font-mono text-xs font-bold text-red-500">PPD</span>;
    const side = g.is_home ? 'vs' : '@';
    if (g.away_team_score != null && g.home_team_score != null) {
      const mine = g.is_home ? g.home_team_score : g.away_team_score;
      const theirs = g.is_home ? g.away_team_score : g.home_team_score;
      const result = mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
      const tone = result === 'W' ? 'text-green-500' : result === 'L' ? 'text-red-500' : 'text-cyan-500';
      return (
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          <span className={`font-bold ${tone}`}>{mine}:{theirs} {result}</span> {side} {g.opponent}
        </span>
      );
    }
    return (
      <span className="font-mono text-xs text-sky-600 dark:text-sky-300">
        {new Date(g.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })} {side} {g.opponent}
      </span>
    );
  };

  // NA / DR / NR / 洋將 標籤
  const renderStatusBadges = (player) => (
    <>
      {player.real_life_status && player.real_life_status !== 'MAJOR' && (
        <span
          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${player.real_life_status === 'MINOR'
            ? 'border-yellow-500/30 bg-yellow-500/15 text-yellow-700 dark:text-yellow-300'
            : 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300'
            }`}
          title={player.real_life_status}
        >
          {player.real_life_status === 'MINOR' ? 'NA' : player.real_life_status === 'DEREGISTERED' ? 'DR' : 'NR'}
        </span>
      )}
      {player.identity !== 'local' && (
        <span className="flex h-5 w-5 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/15 text-xs font-bold text-cyan-700 dark:text-cyan-300" title="洋將">
          F
        </span>
      )}
    </>
  );

  const renderWatchStar = (player) => {
    const watched = watchedPlayerIds.has(player.player_id);
    return (
      <button
        onClick={(e) => { e.stopPropagation(); handleToggleWatch(player, watched); }}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-sm font-bold transition-colors ${watched
          ? 'bg-amber-500 text-white hover:bg-amber-400'
          : 'bg-slate-200 text-slate-500 hover:bg-slate-300 hover:text-amber-500 dark:bg-white/10 dark:text-slate-400 dark:hover:bg-white/20'
          }`}
        title={watched ? '取消關注' : '加入關注'}
      >
        {watched ? '★' : '☆'}
      </button>
    );
  };

  const statClass = (isFp, isForced) =>
    isFp ? 'text-amber-600 dark:text-amber-300 font-black' : isForced ? 'text-slate-400 dark:text-slate-500' : 'text-slate-800 dark:text-slate-100';

  const statCategoriesForType = filterType === 'batter' ? displayBatterCats : displayPitcherCats;
  const baseCategoriesForType = filterType === 'batter' ? batterStatCategories : pitcherStatCategories;
  const visiblePlayers = filteredPlayers.slice(0, visibleCount);
  const statsBusy = fetchingStats || fetchingRankings;
  const sortLabel = (key) => (key === 'rank' ? '排名' : key === 'roster_percentage' ? '持有率' : getStatAbbr(key));

  // 桌面：表格列
  const renderDesktopRow = (player) => {
    const rank = playerRankings[player.player_id];
    return (
      <tr key={player.player_id} className="group border-b border-slate-100 transition-colors hover:bg-slate-50 dark:border-white/5 dark:hover:bg-white/[0.03]">
        <td className="sticky left-0 z-20 w-14 bg-white px-2 py-3 text-center group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800">
          <div className="flex justify-center">{getPlayerActionButton(player)}</div>
        </td>
        <td className="sticky left-14 z-20 min-w-[22rem] bg-white px-3 py-3 group-hover:bg-slate-50 dark:bg-slate-900 dark:group-hover:bg-slate-800">
          <div className="flex items-center gap-3">
            <PlayerAvatar player={player} size="h-11 w-11" textSize="text-base" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {renderWatchStar(player)}
                <span
                  className="cursor-pointer whitespace-nowrap text-[15px] font-bold text-slate-900 transition-colors hover:text-cyan-600 dark:text-slate-100 dark:hover:text-cyan-300"
                  onClick={() => setSelectedPlayerModal(player)}
                  onMouseEnter={() => prefetchPlayerDetail(leagueId, player)}
                >
                  {player.name || 'Unknown'}
                </span>
                <span className={`text-xs font-bold ${getTeamColor(player.team)}`}>{player.team ? getTeamAbbr(player.team) : ''}</span>
                <span className="text-xs text-slate-500 dark:text-slate-400">{filterPositions(player)}</span>
                {renderStatusTag(player)}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                {player.original_name && player.original_name !== player.name && (
                  <span className="border-r border-slate-300 pr-2 text-[11px] text-slate-400 dark:border-white/15">{player.original_name}</span>
                )}
                {renderGameInfo(player)}
                {renderStartingBadge(player)}
                {renderStatusBadges(player)}
              </div>
            </div>
          </div>
        </td>
        <td className="px-3 py-3 text-center font-mono text-sm font-bold text-cyan-700 dark:text-cyan-300">{rank || '-'}</td>
        <td className="px-3 py-3 text-center font-mono text-sm text-slate-600 dark:text-slate-300">{player.roster_percentage ?? 0}%</td>
        {isDnpPlayer(player) ? (
          <td colSpan={statCategoriesForType.length} data-testid="dnp-cell" className="px-3 py-3 text-center text-sm font-bold text-slate-400 dark:text-slate-500">{dayLabel(player)}</td>
        ) : statCategoriesForType.map((stat) => {
          const isForced = !baseCategoriesForType.includes(stat);
          const statAbbr = getStatAbbr(stat).toLowerCase();
          const isFp = statAbbr === 'fp';
          const statRank = !isForced && cpblStatRankings[String(player.player_id)]?.[statAbbr];
          return (
            <td key={stat} className={`relative px-3 py-3 text-center font-mono text-sm ${statClass(isFp, isForced)}`}>
              <div className="w-full text-center">{getPlayerStat(player.player_id, stat)}</div>
              {statRank && statRank <= 15 && (
                <div className="absolute bottom-0.5 left-0 right-0 font-sans text-[10px] font-black leading-none tracking-wide text-amber-500">{getOrdinal(statRank)}</div>
              )}
            </td>
          );
        })}
      </tr>
    );
  };

  // 手機：卡片
  const renderMobileCard = (player) => {
    const rank = playerRankings[player.player_id];
    return (
      <div key={player.player_id} className="rounded-2xl border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-slate-900/70">
        <div className="flex items-start gap-2.5">
          <div className="pt-1">{getPlayerActionButton(player)}</div>
          <PlayerAvatar player={player} size="h-10 w-10" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              {rank && <span className="text-xs font-black text-cyan-600 dark:text-cyan-400">#{rank}</span>}
              <span
                className="text-[15px] font-bold text-slate-900 dark:text-slate-100"
                onClick={() => setSelectedPlayerModal(player)}
              >
                {player.name || 'Unknown'}
              </span>
              <span className={`text-xs font-bold ${getTeamColor(player.team)}`}>{player.team ? getTeamAbbr(player.team) : ''}</span>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
              <span className="text-xs text-slate-500 dark:text-slate-400">{filterPositions(player)}</span>
              {renderStatusTag(player)}
              {renderStartingBadge(player)}
              {renderStatusBadges(player)}
            </div>
            <div className="mt-0.5">{renderGameInfo(player)}</div>
          </div>
          {renderWatchStar(player)}
        </div>

        <div className="mt-2.5 overflow-x-auto" style={{ WebkitOverflowScrolling: 'touch' }}>
          <div className="flex min-w-max gap-1.5">
            <div className="flex min-w-[3rem] flex-col items-center rounded-lg bg-slate-100 px-2 py-1 dark:bg-white/5">
              <span className="text-[9px] font-bold tracking-wider text-slate-400">持有率</span>
              <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">{player.roster_percentage ?? 0}%</span>
            </div>
            {isDnpPlayer(player) ? (
              <div data-testid="dnp-cell" className="flex min-w-[5rem] items-center justify-center rounded-lg bg-slate-100 px-3 py-1 text-xs font-bold text-slate-400 dark:bg-white/5 dark:text-slate-500">{dayLabel(player)}</div>
            ) : statCategoriesForType.map((stat) => {
              const isForced = !baseCategoriesForType.includes(stat);
              const statAbbr = getStatAbbr(stat).toLowerCase();
              const isFp = statAbbr === 'fp';
              const statRank = !isForced && cpblStatRankings[String(player.player_id)]?.[statAbbr];
              return (
                <div key={stat} className="flex min-w-[2.75rem] flex-col items-center rounded-lg bg-slate-100 px-2 py-1 dark:bg-white/5">
                  <span className={`text-[9px] font-bold tracking-wider ${isFp ? 'text-amber-500' : 'text-slate-400'}`}>{getStatAbbr(stat)}</span>
                  <span className={`font-mono text-xs font-bold ${statClass(isFp, isForced)}`}>{getPlayerStat(player.player_id, stat)}</span>
                  {statRank && statRank <= 15 ? (
                    <span className="text-[9px] font-black leading-none text-amber-500">{getOrdinal(statRank)}</span>
                  ) : <span className="text-[9px] leading-none">&nbsp;</span>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderListBody = () => {
    if (statsBusy) {
      return (
        <div className="animate-pulse space-y-2 p-4" aria-label="載入中">
          {Array.from({ length: 8 }).map((_, i) => <div key={i} className="h-14 rounded-xl bg-slate-200 dark:bg-white/5" />)}
          <div className="pt-2 text-center text-sm font-semibold text-slate-500 dark:text-slate-400">載入數據與排名中…</div>
        </div>
      );
    }
    if (filteredPlayers.length === 0) {
      return (
        <div className="px-6 py-16 text-center text-slate-500 dark:text-slate-400">
          {searchTerm || filterIdentity !== 'all' || filterOwnership !== 'market' || filterTeam !== 'all' || filterPosition !== 'all' || filterStartOnly
            ? '找不到符合條件的球員'
            : '目前沒有可選的球員'}
        </div>
      );
    }
    return (
      <>
        {isDesktop ? (
          <div className="relative min-h-[320px]">
            <table className="w-full border-collapse">
              <thead className="sticky top-[calc(3.5rem+var(--fh,0px))] z-30 bg-slate-100 text-xs font-bold text-slate-500 shadow-sm dark:bg-slate-800 dark:text-slate-400 lg:top-[calc(0.5rem+var(--fh,0px))]">
                <tr>
                  <th className="sticky left-0 z-[39] w-14 bg-slate-100 px-2 py-3 dark:bg-slate-800"></th>
                  <th className="sticky left-14 z-[39] bg-slate-100 px-3 py-3 text-left dark:bg-slate-800">球員</th>
                  {[{ key: 'rank', label: '排名' }, { key: 'roster_percentage', label: '持有率' }].map((col) => (
                    <th key={col.key} className="cursor-pointer select-none px-3 py-3 text-center transition-colors hover:text-slate-900 dark:hover:text-white" onClick={() => handleSort(col.key)}>
                      <span className="inline-flex items-center gap-1">
                        {col.label}
                        {sortConfig.key === col.key && <span>{sortConfig.direction === 'asc' ? '▲' : '▼'}</span>}
                      </span>
                    </th>
                  ))}
                  {statCategoriesForType.map((stat) => {
                    const displayName = getStatAbbr(stat);
                    const isFp = displayName === 'FP';
                    const isForced = !baseCategoriesForType.includes(stat);
                    return (
                      <th
                        key={stat}
                        className={`cursor-pointer select-none px-3 py-3 text-center transition-colors hover:text-slate-900 dark:hover:text-white ${isFp ? 'text-amber-600 dark:text-amber-300' : isForced ? 'opacity-60' : ''}`}
                        onClick={() => handleSort(stat)}
                      >
                        <span className="inline-flex items-center gap-1">
                          {displayName}
                          {sortConfig.key === stat && <span>{sortConfig.direction === 'asc' ? '▲' : '▼'}</span>}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>{visiblePlayers.map(renderDesktopRow)}</tbody>
            </table>
          </div>
        ) : (
          <div className="space-y-2 p-2">{visiblePlayers.map(renderMobileCard)}</div>
        )}
        {filteredPlayers.length > visibleCount && (
          <div className="flex justify-center border-t border-slate-100 p-3 dark:border-white/5">
            <button
              onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
              className="rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10"
            >
              顯示更多（還有 {filteredPlayers.length - visibleCount} 位）
            </button>
          </div>
        )}
      </>
    );
  };

  if (error) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <div className="max-w-md rounded-2xl border border-red-200 bg-red-50 p-8 text-center dark:border-red-500/30 dark:bg-red-500/10">
          <div className="text-lg font-bold text-red-700 dark:text-red-300">{error}</div>
        </div>
      </div>
    );
  }

  const selectCls = 'shrink-0 rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-800 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 dark:border-white/10 dark:bg-slate-800/80 dark:text-slate-100 sm:text-sm';
  const chipBtn = 'rounded-full border px-3 py-1 text-[11px] font-bold tracking-wider transition-colors';
  const modalShell = 'fixed inset-0 z-[100000] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
  const modalCard = 'w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-white/10 dark:bg-slate-900';
  const ghostBtn = 'flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10';
  const toastCls = 'fixed right-4 top-20 z-[100020] animate-slide-in-right sm:right-6';

  return (
    <div className="mx-auto max-w-7xl space-y-4 px-3 py-4 sm:space-y-6 sm:px-6 sm:py-8">
      {/* 標題列 */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
        <h1 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white sm:text-3xl">球員</h1>
        <button
          onClick={() => setShowLegendModal(true)}
          className={`${chipBtn} border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-100 dark:border-sky-400/30 dark:bg-sky-500/10 dark:text-sky-300 dark:hover:bg-sky-500/20`}
          title="查看圖例與名詞說明"
        >
          圖例
        </button>
        <button
          onClick={() => setShowInfoModal(true)}
          className={`${chipBtn} border-cyan-300 bg-cyan-50 text-cyan-700 hover:bg-cyan-100 dark:border-cyan-400/30 dark:bg-cyan-500/10 dark:text-cyan-300 dark:hover:bg-cyan-500/20`}
          title="守位資格規則"
        >
          守位資格
        </button>
        {acquisitionData && (
          <div className={`${chipBtn} ${acquisitionData.limit !== 'No Maximum' && acquisitionData.usage >= acquisitionData.limit
            ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-400/30 dark:bg-red-500/10 dark:text-red-300'
            : 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/10 dark:text-emerald-300'
            }`}>
            {(() => {
              const limitLabel = acquisitionData.limit === 'No Maximum' ? '無上限' : acquisitionData.limit;
              const weekLabel = acquisitionData.week === 'Pre-season' ? '季前' : acquisitionData.week === 'Off-season' ? '休賽期' : acquisitionData.week;
              return acquisitionData.week === 'Pre-season' || acquisitionData.week === 'Off-season'
                ? `Add 上限：${limitLabel}（${weekLabel}）`
                : `本週 Add ${acquisitionData.usage} / ${limitLabel}（${weekLabel}）`;
            })()}
          </div>
        )}
      </div>

      {/* 篩選列（桌面貼在最上方；手機貼在頂部列下方） */}
      <div ref={filterBarRef} className="sticky top-14 z-40 -mx-3 border-b border-slate-200 bg-slate-50/90 px-3 py-2 backdrop-blur dark:border-white/10 dark:bg-slate-950/90 sm:mx-0 sm:rounded-2xl sm:border sm:px-3 lg:top-2">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="🔍 搜尋球員、原名或球隊"
              className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 dark:border-white/10 dark:bg-slate-800/80 dark:text-white"
            />
            <label className="inline-flex shrink-0 cursor-pointer select-none items-center gap-2 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-700 dark:border-white/10 dark:bg-slate-800/80 dark:text-slate-200 sm:text-sm">
              <input
                type="checkbox"
                checked={filterStartOnly}
                onChange={(e) => setFilterStartOnly(e.target.checked)}
                className="h-4 w-4 accent-cyan-500"
              />
              今日先發球員
            </label>
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none', WebkitOverflowScrolling: 'touch' }}>
            <div className="flex shrink-0 rounded-xl border border-slate-300 bg-slate-100 p-0.5 dark:border-white/10 dark:bg-slate-800/60">
              {[{ key: 'batter', label: '打者' }, { key: 'pitcher', label: '投手' }].map((t) => (
                <button
                  key={t.key}
                  onClick={() => {
                    setFilterType(t.key);
                    setFilterPosition('all');
                    setSortConfig({ key: 'rank', direction: 'asc' });
                  }}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition-colors sm:text-sm ${filterType === t.key
                    ? 'bg-cyan-500 text-slate-950 shadow'
                    : 'text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-white/10'
                    }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <select value={filterIdentity} onChange={(e) => setFilterIdentity(e.target.value)} className={selectCls}>
              <option value="all">全部身分</option>
              <option value="local">本土</option>
              <option value="foreigner">洋將</option>
            </select>

            <select value={filterTeam} onChange={(e) => setFilterTeam(e.target.value)} className={selectCls}>
              <option value="all">全部球隊</option>
              <option value="統一獅">統一獅</option>
              <option value="富邦悍將">富邦悍將</option>
              <option value="樂天桃猿">樂天桃猿</option>
              <option value="中信兄弟">中信兄弟</option>
              <option value="味全龍">味全龍</option>
              <option value="台鋼雄鷹">台鋼雄鷹</option>
            </select>

            <select value={filterPosition} onChange={(e) => setFilterPosition(e.target.value)} className={selectCls}>
              <option value="all">全部守位</option>
              {(filterType === 'batter' ? batterPositionOrder : pitcherPositionOrder)
                .filter(pos => rosterPositions[pos] && rosterPositions[pos] > 0 && !['BN', 'NA'].includes(pos))
                .map(pos => (
                  <option key={pos} value={pos}>{pos}</option>
                ))
              }
            </select>

            <select value={filterOwnership} onChange={(e) => setFilterOwnership(e.target.value)} className={selectCls}>
              <option value="all">全部球員</option>
              <option value="market">市場（FA + Waiver）</option>
              <option value="waivers">Waivers</option>
              <option value="available">自由球員（FA）</option>
              <option value="myteam">我的球隊</option>
              <option value="watched">★ 關注</option>
            </select>

            <select
              value={timeWindow || ''}
              onChange={(e) => setTimeWindow(e.target.value)}
              disabled={!timeWindow}
              className={`${selectCls} disabled:opacity-50`}
            >
              {!timeWindow && <option value="">載入中…</option>}
              <option value="Today">今天</option>
              <option value="Yesterday">昨天</option>
              <option value="Last 7 Days">近 7 天</option>
              <option value="Last 14 Days">近 14 天</option>
              <option value="Last 30 Days">近 30 天</option>
              <option value="2026 Season">2026 球季</option>
              <option value="2027 Spring Training">2027 春訓</option>
              <option value="2027 Season">2027 球季</option>
            </select>

            {/* 手機沒有可點的表頭，用這個選單排序 */}
            {!isDesktop && (
              <select
                value={sortConfig.key}
                onChange={(e) => setSortConfig({ key: e.target.value, direction: e.target.value === 'rank' ? 'asc' : 'desc' })}
                className={selectCls}
                title="排序"
              >
                {['rank', 'roster_percentage', ...statCategoriesForType].map((key) => (
                  <option key={key} value={key}>排序：{sortLabel(key)}</option>
                ))}
              </select>
            )}
          </div>
        </div>
      </div>

      {/* 球員清單 */}
      <div style={{ '--fh': `${filterBarH}px` }} className="overflow-clip rounded-2xl border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-900/70">
        <div className="relative z-[35] flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-white/10">
          <h2 className="flex items-center gap-2.5 text-lg font-black tracking-wide text-slate-900 dark:text-white">
            <span className="h-5 w-1.5 rounded-full bg-cyan-500"></span>
            <span className="flex items-center gap-2">
              球員清單
              <span className="text-sm font-medium text-slate-500 dark:text-slate-400">{statsBusy ? '' : `${filteredPlayers.length} 位`}</span>
              <span className="relative flex items-center">
                <button
                  onClick={() => setShowRankInfo(!showRankInfo)}
                  className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 bg-slate-100 text-[11px] font-bold text-slate-600 hover:bg-slate-200 dark:border-white/20 dark:bg-white/10 dark:text-slate-300 dark:hover:bg-white/20"
                  title="排名說明"
                >
                  i
                </button>
                {showRankInfo && (
                  <div className="absolute left-0 top-full z-[60] mt-2 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-2xl dark:border-white/10 dark:bg-slate-800">
                    <div className="mb-1 flex items-start justify-between">
                      <span className="text-xs font-bold text-cyan-600 dark:text-cyan-300">排名說明</span>
                      <button onClick={() => setShowRankInfo(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="關閉">
                        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                      </button>
                    </div>
                    <p className="text-xs font-normal leading-relaxed text-slate-600 dark:text-slate-300">
                      比率類與「越低越好」的項目，打席／投球局數要排在前 60% 才會列入各項名次（金色序數）。
                    </p>
                    <p className="mt-2 border-t border-slate-200 pt-2 text-xs font-normal leading-relaxed text-emerald-700 dark:border-white/10 dark:text-emerald-300">
                      Waiver 球員如果沒有人申請，會在 waiver 到期後的台灣時間 1:10 變成 FA。
                    </p>
                  </div>
                )}
              </span>
            </span>
          </h2>
        </div>

        {renderListBody()}
      </div>

      {/* 確認加入 */}
      {showConfirmAdd && playerToAdd && (
        <div className={modalShell}>
          <div className={modalCard}>
            <h3 className="mb-4 text-xl font-black text-slate-900 dark:text-white">
              {waiverMode ? '申請 Waiver' : '加入球員'}
            </h3>
            <div className="mb-5 flex items-center gap-3 rounded-2xl bg-slate-50 p-3 dark:bg-white/5">
              <PlayerAvatar player={playerToAdd} size="h-12 w-12" textSize="text-lg" />
              <div>
                <div className="font-bold text-slate-900 dark:text-white">{playerToAdd.name}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  <span className={`font-bold ${getTeamColor(playerToAdd.team)}`}>{getTeamAbbr(playerToAdd.team)}</span> · {filterPositions(playerToAdd)}
                </div>
              </div>
            </div>
            {waiverMode ? (
              <div className="mb-5 text-sm text-slate-600 dark:text-slate-300">
                要對這位球員送出 Waiver 申請嗎？
                <div className="mt-2 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">⚠ 執行 Waiver 時，若完成異動後你的陣容不符合規定（例如名單人數、Active 人數或洋將名額超過上限），這筆申請會自動略過並取消，不會中斷其他申請。</div>
                <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">（選填）申請成功時，要放棄哪位球員：</div>
                <select
                  className="mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 dark:border-white/10 dark:bg-slate-800 dark:text-white"
                  value={waiverDropPlayerId}
                  onChange={e => setWaiverDropPlayerId(e.target.value)}
                  disabled={isAdding}
                >
                  <option value="">不Drop任何球員（只 Add 此球員）</option>
                  {ownerships.filter(o => o.manager_id === myManagerId && o.status?.toLowerCase() === 'on team').map(o => (
                    <option key={o.player_id} value={o.player_id}>
                      {players.find(p => p.player_id === o.player_id)?.name || o.player_id}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="mb-5 text-sm text-slate-600 dark:text-slate-300">
                要把他加入你的球隊嗎？
                <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  加入位置：
                  <span className={`ml-1 rounded px-1.5 py-0.5 font-bold uppercase ${projectedAddSlot === 'NA' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-200'}`}>{projectedAddSlot}</span>
                </div>
              </div>
            )}

            {isAdding && (
              <div className="mb-4 flex items-center justify-center gap-3 text-cyan-600 dark:text-cyan-300">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent"></div>
                <span className="text-sm font-semibold">{waiverMode ? '送出中…' : '加入中…'}</span>
              </div>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowConfirmAdd(false);
                  setPlayerToAdd(null);
                  setIsAdding(false);
                  setWaiverMode(false);
                  setWaiverDropPlayerId('');
                }}
                disabled={isAdding}
                className={ghostBtn}
              >
                取消
              </button>
              <button
                onClick={confirmAddPlayer}
                disabled={isAdding}
                className={`flex-1 rounded-xl px-4 py-2.5 text-sm font-bold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${waiverMode ? 'bg-amber-500 hover:bg-amber-400' : 'bg-emerald-500 hover:bg-emerald-400'}`}
              >
                {isAdding ? '處理中…' : (waiverMode ? '送出申請' : '確認加入')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 確認放棄 */}
      {showConfirmDrop && playerToDrop && (
        <div className={modalShell}>
          <div className={modalCard}>
            <h3 className="mb-4 text-xl font-black text-slate-900 dark:text-white">放棄球員</h3>
            <div className="mb-5 flex items-center gap-3 rounded-2xl bg-red-50 p-3 dark:bg-red-500/10">
              <PlayerAvatar player={playerToDrop} size="h-12 w-12" textSize="text-lg" />
              <div className="text-sm text-slate-700 dark:text-slate-200">
                確定要放棄 <span className="font-bold text-slate-900 dark:text-white">{playerToDrop.name}</span> 嗎？
              </div>
            </div>

            {isDropping && (
              <div className="mb-4 flex items-center justify-center gap-3 text-red-600 dark:text-red-300">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent"></div>
                <span className="text-sm font-semibold">放棄中…</span>
              </div>
            )}

            <div className="flex gap-3">
              <button
                onClick={() => {
                  setShowConfirmDrop(false);
                  setPlayerToDrop(null);
                  setIsDropping(false);
                }}
                disabled={isDropping}
                className={ghostBtn}
              >
                取消
              </button>
              <button
                onClick={confirmDropPlayer}
                disabled={isDropping}
                className="flex-1 rounded-xl bg-red-500 px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isDropping ? '處理中…' : '確認放棄'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 成功／失敗提示 */}
      {showSuccess && (
        <div className="pointer-events-none fixed inset-0 z-[100020] flex items-center justify-center">
          <div className={`animate-bounce rounded-2xl px-8 py-4 text-white shadow-2xl ${successMessage.includes('放棄') ? 'bg-red-500' : 'bg-emerald-500'}`}>
            <div className="flex items-center gap-3">
              <svg className="h-8 w-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
              <span className="text-xl font-bold">{successMessage}</span>
            </div>
          </div>
        </div>
      )}

      {isRefreshing && (
        <div className="fixed inset-0 z-[100010] flex items-center justify-center bg-black/40 backdrop-blur-sm">
          <div className="flex items-center gap-4 rounded-2xl bg-slate-950 px-6 py-5 shadow-2xl">
            <div className="h-7 w-7 animate-spin rounded-full border-4 border-cyan-400 border-t-transparent"></div>
            <span className="text-lg font-bold text-white">更新中…</span>
          </div>
        </div>
      )}

      {showError && (
        <div className="pointer-events-none fixed inset-0 z-[100020] flex items-center justify-center">
          <div className="mx-4 max-w-md animate-bounce rounded-2xl bg-red-500 px-8 py-4 text-white shadow-2xl">
            <div className="flex items-center gap-3">
              <svg className="h-8 w-8 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" /></svg>
              <div>
                <div className="text-xl font-bold">操作失敗</div>
                <div className="text-sm">{errorMessage}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 守位資格說明 */}
      {showInfoModal && (
        <div className={modalShell} onClick={() => setShowInfoModal(false)}>
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900" onClick={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 p-5 dark:border-white/10">
              <h3 className="text-xl font-black text-slate-900 dark:text-white">守位資格規則</h3>
              <button onClick={() => setShowInfoModal(false)} className="text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="關閉">
                <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-sm text-slate-700 dark:text-slate-200">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-500/20 dark:bg-emerald-500/10">
                <h4 className="mb-2 font-bold text-emerald-700 dark:text-emerald-300">打者守位資格</h4>
                <p className="leading-relaxed">在某個守位出賽 <span className="font-bold">8 場以上</span>，就具備該守位資格。</p>
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-500/20 dark:bg-amber-500/10">
                <h4 className="mb-2 font-bold text-amber-700 dark:text-amber-300">投手守位資格</h4>
                <p className="leading-relaxed"><span className="font-bold">SP（先發投手）：</span>先發出賽 <span className="font-bold">3 場以上</span>。</p>
                <p className="mt-1 leading-relaxed"><span className="font-bold">RP（後援投手）：</span>後援出賽 <span className="font-bold">5 場以上</span>。</p>
              </div>
              <div className="rounded-2xl border border-sky-200 bg-sky-50 p-4 dark:border-sky-500/20 dark:bg-sky-500/10">
                <h4 className="mb-2 font-bold text-sky-700 dark:text-sky-300">資料範圍</h4>
                <p className="leading-relaxed">守位資格以 <span className="font-bold">2026 與 2027</span> 球季的<span className="font-bold">例行賽</span>數據計算（兩季取聯集，不含春訓）。</p>
                <p className="mt-1 leading-relaxed"><span className="font-bold">一軍、二軍</span>的例行賽出賽都會計入。</p>
              </div>
            </div>
            <div className="flex shrink-0 justify-end border-t border-slate-200 p-4 dark:border-white/10">
              <button onClick={() => setShowInfoModal(false)} className="rounded-xl bg-cyan-500 px-6 py-2 text-sm font-bold text-slate-950 hover:bg-cyan-400">知道了</button>
            </div>
          </div>
        </div>
      )}

      {/* 交易視窗 */}
      {renderTradeModal()}

      {/* 提示（Waiver／交易／鎖定） */}
      {[
        { show: showWaiverSuccess, close: () => setShowWaiverSuccess(false), ok: true, title: '成功', text: waiverSuccessMsg },
        { show: showWaiverError, close: () => setShowWaiverError(false), ok: false, title: '失敗', text: waiverErrorMsg },
        { show: showTradeSuccessNotification, close: () => setShowTradeSuccessNotification(false), ok: true, title: tradeSuccessMessage.title, text: tradeSuccessMessage.description },
        { show: showTradeErrorNotification, close: () => setShowTradeErrorNotification(false), ok: false, title: tradeErrorMessage.title, text: tradeErrorMessage.description },
      ].map((t, i) => t.show && (
        <div key={i} className={toastCls}>
          <div className={`max-w-sm rounded-2xl border p-5 shadow-2xl ${t.ok ? 'border-emerald-400/30 bg-emerald-600 text-white' : 'border-red-400/30 bg-red-600 text-white'}`}>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20">
                <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d={t.ok ? 'M5 13l4 4L19 7' : 'M6 18L18 6M6 6l12 12'} /></svg>
              </div>
              <div className="flex-1">
                <h3 className="text-lg font-black">{t.title}</h3>
                <p className="mt-0.5 text-sm text-white/90">{t.text}</p>
              </div>
              <button onClick={t.close} className="text-white/70 hover:text-white" aria-label="關閉">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/20">
              <div className="animate-progress-bar h-full rounded-full bg-white/60" style={{ animationDuration: '4s' }}></div>
            </div>
          </div>
        </div>
      ))}

      {lockedPlayerAlert && (
        <div className="fixed right-4 top-20 z-[100030] animate-slide-in-right sm:right-6">
          <div className="flex max-w-sm items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-white/10 dark:bg-slate-900">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-100 text-2xl dark:bg-white/10">🔒</div>
            <div>
              <h4 className="font-bold text-slate-900 dark:text-white">交易鎖定中</h4>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                <span className="font-bold text-cyan-600 dark:text-cyan-300">{lockedPlayerAlert}</span> 正在處理中的交易裡，無法放棄。
              </p>
            </div>
            <button onClick={() => setLockedPlayerAlert(null)} className="ml-auto text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="關閉">✕</button>
          </div>
        </div>
      )}

      {/* 圖例 */}
      <LegendModal
        isOpen={showLegendModal}
        onClose={() => setShowLegendModal(false)}
        batterStats={batterStatCategories}
        pitcherStats={pitcherStatCategories}
      />

      <style jsx>{`
        @keyframes slide-in-right {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
        @keyframes progress-bar {
          from { width: 100%; }
          to { width: 0%; }
        }
        .animate-slide-in-right { animation: slide-in-right 0.5s ease-out; }
        .animate-progress-bar { animation: progress-bar linear forwards; }
      `}</style>

      {/* 已達上限：必須先放棄一位 */}
      {showAddDropModal && pendingAddPlayer && (
        <div className="fixed inset-0 z-[100000] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div className="w-full max-w-lg overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl dark:border-white/10 dark:bg-slate-900 sm:rounded-3xl">
            <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-6 py-4 dark:border-red-500/30 dark:bg-red-500/10">
              <h3 className="flex items-center gap-2 text-lg font-black text-slate-900 dark:text-white">⚠️ 已達上限</h3>
              <button onClick={() => setShowAddDropModal(false)} className="text-2xl font-bold leading-none text-slate-400 hover:text-slate-700 dark:hover:text-white" aria-label="關閉">×</button>
            </div>

            <div className="p-6">
              <div className="mb-4 text-sm text-slate-600 dark:text-slate-300">
                {limitViolationMsg}。要加入 <span className="font-bold text-slate-900 dark:text-white">{pendingAddPlayer.name}</span>，必須先放棄 <span className="font-bold text-red-600 dark:text-red-400">{violationType.includes('foreigner') ? '一位外籍球員' : '一位球員'}</span>。
              </div>

              <div className="mb-5 flex items-center justify-between rounded-2xl border border-slate-200 bg-slate-50 p-3 dark:border-white/10 dark:bg-white/5">
                <div className="flex items-center gap-3">
                  <div className="text-xl font-black text-emerald-500">+</div>
                  <PlayerAvatar player={pendingAddPlayer} />
                  <div>
                    <div className="font-bold text-slate-900 dark:text-white">{pendingAddPlayer.name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">加入位置：<span className="rounded border border-slate-300 px-1 font-bold uppercase dark:border-white/20">{projectedAddSlot}</span></div>
                  </div>
                </div>
              </div>

              <h4 className="mb-2 text-xs font-bold tracking-wide text-slate-500 dark:text-slate-400">
                選擇要放棄的{violationType.includes('foreigner') ? '外籍球員' : '球員'}
              </h4>
              <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                {getMyPlayers().map(p => {
                  const playerDetail = players.find(x => x.player_id === p.player_id);
                  if (!playerDetail) return null;
                  const playerSlot = currentRosterState.find(rp => rp.player_id === p.player_id)?.position;

                  // Filter logic: If violation is foreigner specific, only show foreigners
                  if (violationType === 'foreigner_limit' || violationType === 'foreigner_active_limit') {
                    if (playerDetail.identity?.toLowerCase() !== 'foreigner') return null;
                  }

                  // If adding an active player and the blocker requires freeing active capacity,
                  // NA/Minor drop candidates must be disabled.
                  const requiresActiveDrop = violationType === 'roster_limit' || violationType === 'active_roster_limit' || violationType === 'foreigner_active_limit';
                  const isAddActive = !isNaEligibleStatus(pendingAddPlayer?.real_life_status || 'Active');
                  const isBlockedByActiveLimit = requiresActiveDrop && isAddActive && ['NA', 'Minor'].includes(playerSlot);

                  const isLocked = activeTradePlayerIds.has(p.player_id);
                  const isGameLocked = isDropLockedByGameStart({ player_id: p.player_id });
                  const isSelected = dropCandidateID === p.player_id;

                  const slotTag = playerSlot && (
                    <div className="text-xs text-slate-500 dark:text-slate-400">目前位置：<span className="rounded border border-slate-300 px-1 font-bold uppercase dark:border-white/20">{playerSlot}</span></div>
                  );

                  if (isBlockedByActiveLimit || isLocked || isGameLocked) {
                    const reason = isBlockedByActiveLimit ? '🚫 不可選' : isLocked ? '🔒 交易中' : '🔒 比賽中';
                    return (
                      <div key={p.player_id} className="flex cursor-not-allowed items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-3 opacity-60 dark:border-white/10 dark:bg-white/5">
                        <div className="flex items-center gap-3">
                          <PlayerAvatar player={playerDetail} size="h-9 w-9" className="grayscale" />
                          <div>
                            <div className="font-bold text-slate-500 dark:text-slate-400">{playerDetail.name}</div>
                            {slotTag}
                            {isBlockedByActiveLimit && <div className="text-[11px] text-amber-600 dark:text-amber-300">放棄 NA 球員無法空出先發名額，所以不能選。</div>}
                          </div>
                        </div>
                        <div className="text-xs font-bold text-slate-500">{reason}</div>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={p.player_id}
                      onClick={() => setDropCandidateID(p.player_id)}
                      className={`flex cursor-pointer items-center justify-between rounded-xl border p-3 transition-colors ${isSelected ? 'border-red-500 bg-red-500/10' : 'border-slate-200 bg-white hover:border-slate-400 dark:border-white/10 dark:bg-slate-800/60 dark:hover:border-white/30'}`}
                    >
                      <div className="flex items-center gap-3">
                        <PlayerAvatar player={playerDetail} size="h-9 w-9" />
                        <div>
                          <div className="font-bold text-slate-900 dark:text-white">{playerDetail.name}</div>
                          {slotTag}
                        </div>
                      </div>
                      {isSelected && <div className="text-sm font-bold text-red-600 dark:text-red-400">放棄</div>}
                    </div>
                  );
                })}
              </div>

              <div className="mt-6 flex justify-end gap-3">
                <button onClick={() => setShowAddDropModal(false)} className="rounded-xl px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/10">取消</button>
                {(() => {
                  const dropPlayerInRoster = currentRosterState.find(p => p.player_id === dropCandidateID);
                  const isDropActive = dropPlayerInRoster && !['NA', 'Minor'].includes(dropPlayerInRoster.position);

                  // 如果限制是「先發名額」類，放棄的球員必須在先發格位，才能空出名額
                  const requiresActiveDrop = violationType === 'roster_limit' || violationType === 'active_roster_limit' || violationType === 'foreigner_active_limit';
                  const isAddActive = !isNaEligibleStatus(pendingAddPlayer?.real_life_status || 'Active');
                  const isInvalidDropForActiveLimit = requiresActiveDrop && isAddActive && !isDropActive;
                  const disabled = !dropCandidateID || isAdding || isInvalidDropForActiveLimit;

                  return (
                    <button
                      onClick={confirmAddDrop}
                      disabled={disabled}
                      className={`rounded-xl px-6 py-2 text-sm font-bold shadow-lg transition-colors ${disabled ? 'cursor-not-allowed bg-slate-200 text-slate-400 shadow-none dark:bg-slate-700 dark:text-slate-500' : 'bg-emerald-500 text-white hover:bg-emerald-400'}`}
                    >
                      {isInvalidDropForActiveLimit ? '請改選先發球員' : (isAdding ? '處理中…' : '確認 Add & Drop')}
                    </button>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      <PlayerDetailModal
        isOpen={!!selectedPlayerModal}
        onClose={() => setSelectedPlayerModal(null)}
        player={selectedPlayerModal}
        leagueId={leagueId}
        // Transaction Props
        myManagerId={myManagerId}
        ownership={selectedPlayerModal ? ownerships.find(o => o.player_id === selectedPlayerModal.player_id) : null}
        leagueStatus={leagueStatus}
        tradeEndDate={tradeEndDate}
        seasonYear={seasonYear}
        statusDate={statusDate}
        isPlayerLocked={selectedPlayerModal ? activeTradePlayerIds.has(selectedPlayerModal.player_id) : false}
        isDropLockedByGameStart={selectedPlayerModal ? isDropLockedByGameStart(selectedPlayerModal) : false}
        isManagerEliminated={isCurrentUserEliminated()}
        onAdd={(player, isWaiver) => handleAddPlayer(player, isWaiver)}
        onDrop={(player) => handleDropPlayer(player)}
        onTrade={(player, ownerManagerId) => {
          setTradeTargetManagerId(ownerManagerId);
          setShowTradeModal(true);
          setSelectedMyPlayers([]);
          setSelectedTheirPlayers([]);
        }}
        // Watch Props
        isWatched={selectedPlayerModal ? watchedPlayerIds.has(selectedPlayerModal.player_id) : false}
        onToggleWatch={handleToggleWatch}
      />
    </div>
  );
}
