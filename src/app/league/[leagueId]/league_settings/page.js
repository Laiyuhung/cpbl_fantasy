'use client';
import Dropdown from '@/components/Dropdown'
import { getMyManagerId } from '@/lib/client/currentUser';
import PageLoader from '@/components/PageLoader';

import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { useRouter } from '@/lib/client/navigation';
import PlayerAvatar from '@/components/PlayerAvatar';
import { fieldLabel, optionLabel, STATUS_LABELS } from '@/components/leagueForm/labels';
import { FormHero, Chip, Notice, StateScreen, INPUT, PRIMARY_BTN, GHOST_BTN } from '@/components/leagueForm/ui';
import { getLeagueSettingsBootstrap, clearLeagueSettingsBootstrapCache } from '@/lib/client/api/leagueRead';
import { NA_SLOT_DESCRIPTION, getNaLimit, normalizeRosterPositions } from '@/lib/shared/rosterSlots';
import { getRoleLabel } from '@/lib/shared/roles';
import ScoringTypeInfo from '@/components/ScoringTypeInfo';
import StatName from '@/components/StatName';
import { errMsg } from '@/lib/client/clientError'
import { getDraftPicks, initDraft } from '@/lib/client/api/draft'
import DraftOrderEditor from '@/components/league/DraftOrderEditor'
import { normalizeDraftOrderType, draftOrderBadge, isOrderDecided, COMMISSIONER_RULE_TEXT, COMMISSIONER_DECIDED_TEXT, COMMISSIONER_UNDECIDED_TEXT, DRAFT_AUTO_GENERATE_NOTES } from '@/lib/shared/draftSequence'
import { setLeagueFinalized } from '@/lib/client/api/standings'
import { updateNickname, removeMember, changeMemberRole } from '@/lib/client/api/membership'
import { responseOf } from '@/lib/client/apiFetch'
import { listTransferRequests, previewTransfer, submitTransfer, cancelTransferRequest } from '@/lib/client/transferClient'
import { isForeigner } from '@/lib/shared/playerStatus'
import { REMOVE_MEMBER_CONSEQUENCES, REMOVE_MEMBER_REINVITE_NOTE, LEAVE_LEAGUE_AFTER_DRAFT_HINT, LEAVE_LEAGUE_GUIDE_HREF, canRemoveMember as canRemoveMemberNow, canLeaveLeague, showLeaveLeagueHint } from '@/lib/shared/memberRemoval'
import GuideHelpLink from '@/components/GuideHelpLink'
import { transferBlockedReason } from '@/lib/shared/teamTransfer'
import { manualDeadlineFromIso } from '@/lib/shared/manualDraftDeadline'
import OfflineDraftPanel from '@/components/offlineDraft/OfflineDraftPanel'

export default function LeagueSettingsPage() {
  const params = useParams();
  const router = useRouter();
  const leagueId = params.leagueId;

  const [leagueSettings, setLeagueSettings] = useState(null);
  const [categoryWeights, setCategoryWeights] = useState({ batter: {}, pitcher: {} });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [currentUserRole, setCurrentUserRole] = useState('');
  const [leagueStatus, setLeagueStatus] = useState('');
  const [isEditMode, setIsEditMode] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editingNickname, setEditingNickname] = useState(false);
  const [showNicknameModal, setShowNicknameModal] = useState(false);
  const [newNickname, setNewNickname] = useState('');
  const [currentNickname, setCurrentNickname] = useState('');
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [showPermissionsModal, setShowPermissionsModal] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showTransferInfo, setShowTransferInfo] = useState(false);
  const [transferStep, setTransferStep] = useState(1);
  const [transferOldManagerId, setTransferOldManagerId] = useState('');
  const [transferNewManagerId, setTransferNewManagerId] = useState('');
  const [transferConfirmText, setTransferConfirmText] = useState('');
  const [transferPreview, setTransferPreview] = useState(null);
  const [transferError, setTransferError] = useState('');
  const [validatingTransfer, setValidatingTransfer] = useState(false);
  const [submittingTransfer, setSubmittingTransfer] = useState(false);
  const [transferRequests, setTransferRequests] = useState([]); // 還在等對方回覆的接手請求
  const [transferSent, setTransferSent] = useState(null); // 剛送出的請求（顯示連結）
  const [cancellingTransferId, setCancellingTransferId] = useState('');
  const [members, setMembers] = useState([]);
  const [updatingPermissions, setUpdatingPermissions] = useState(false);
  const [showSuccessNotification, setShowSuccessNotification] = useState(false);
  const [successMessage, setSuccessMessage] = useState({ title: '', description: '', updatedMember: null });
  // 提示訊息的自動關閉計時器：新的提示出現時要取消前一個計時器，否則前一個提示的計時到了會把新的提示提早關掉
  const noticeTimerRef = useRef(null);
  const hideNoticeLater = (ms) => {
    clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setShowSuccessNotification(false), ms);
  };
  const [currentUserId, setCurrentUserId] = useState('');
  const [showFinalizedModal, setShowFinalizedModal] = useState(false);
  const [isFinalized, setIsFinalized] = useState(false);
  const [updatingFinalized, setUpdatingFinalized] = useState(false);
  const [showDeleteMemberModal, setShowDeleteMemberModal] = useState(false);
  const [memberToDelete, setMemberToDelete] = useState(null);
  const [deletingMember, setDeletingMember] = useState(false);
  const [draftOrder, setDraftOrder] = useState([]);
  const [isDraftOrderOpen, setIsDraftOrderOpen] = useState(false);
  const [hasDraftOrder, setHasDraftOrder] = useState(false);
  const [showGenerateConfirmModal, setShowGenerateConfirmModal] = useState(false); // Confirm modal state
  const transferWarningPhrase = 'I agree to transfer this team';


  // Helper: Filter positions based on league settings
  const filterPositions = (player) => {
    if (!player) return 'N/A';
    let positionList = player.position_list;
    // Fallback if no position list
    if (!positionList) positionList = player.batter_or_pitcher === 'batter' ? 'Util' : 'P';

    const positions = positionList.split(',').map(p => p.trim());
    const validPositions = positions.filter(pos => {
      // If we have league settings with roster positions, check validity
      if (leagueSettings?.roster_positions) {
        return leagueSettings.roster_positions[pos] && leagueSettings.roster_positions[pos] > 0;
      }
      return true; // If no settings loaded yet, show all
    });
    return validPositions.length > 0 ? validPositions.join(', ') : positionList || 'N/A';
  };

  // Extracted fetch function to reuse
  const fetchDraftOrder = async () => {
    if (!leagueId) return;
    if (members.length === 0) return; // 要用成員名單對照暱稱，等載入後再抓，避免重複請求

    try {
      // 1. 選秀順位（含球員與可守位置）改由後端提供
      let picksJson = {};
      try {
        picksJson = await getDraftPicks(leagueId);
      } catch (e) {
        console.error("Error fetching draft picks:", e.message);
      }
      const picks = picksJson.picks || null;
      const positionMap = picksJson.positions || {};

      if (picks && picks.length > 0) {
        setHasDraftOrder(true);

        // 2. 守位資料已由後端一起回傳
        const posMap = positionMap;

        // 3. Merge Data
        // Map to flatten structure for compatibility with existing JSX
        // Use 'members' state to find nickname by manager_id
        const formattedPicks = picks.map(p => {
          const member = members.find(m => m.manager_id === p.manager_id);
          // Merge position list into player object
          const playerWithPos = p.player ? {
            ...p.player,
            position_list: posMap[p.player.player_id] || null
          } : null;

          return {
            ...p,
            player: playerWithPos,
            member_profile: {
              nickname: member?.nickname || '未知玩家'
            }
          };
        });
        setDraftOrder(formattedPicks);
      } else {
        setHasDraftOrder(false);
        setDraftOrder([]);
      }
    } catch (err) {
      console.error("Unexpected error fetching draft order:", err);
    }
  };

  // Check if draft order has been generated on mount or when members load
  useEffect(() => {
    fetchDraftOrder();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchDraftOrder 每次 render 都會重建，effect 只在列出的條件改變時才重抓（不要把它加進相依，否則每次 render 都會重複請求）
  }, [leagueId, members]);

  // ------------------------------------------------------------------
  // Display Helpers (Team & Color)
  // ------------------------------------------------------------------

  const getTeamAbbr = (team) => {
    switch (team) {
      case '統一獅': return 'UL';
      case '富邦悍將': return 'FG';
      case '樂天桃猿': return 'RM';
      case '中信兄弟': return 'B';
      case '味全龍': return 'W';
      case '台鋼雄鷹': return 'TSG';
      default: return team || 'FA';
    }
  };

  const getTeamColor = (team) => {
    switch (team) {
      case '統一獅':
        return 'text-orange-400';
      case '富邦悍將':
        return 'text-blue-400';
      case '台鋼雄鷹':
        return 'text-green-400';
      case '味全龍':
        return 'text-red-400';
      case '樂天桃猿':
        return 'text-rose-400';
      case '中信兄弟':
        return 'text-yellow-400';
      default:
        return !team ? 'text-lime-500 dark:text-lime-400' : 'text-slate-400';
    }
  };

  const handleGenerateDraftOrder = async () => {
    setShowGenerateConfirmModal(false);
    try {
      setSuccessMessage({ title: '產生選秀順序中…', description: '請稍候…' });
      setShowSuccessNotification(true);

      const managerId = getMyManagerId() || undefined;
      await initDraft(leagueId, managerId);
      setLeagueSettings((cur) => (cur ? { ...cur, draft_order_decided_at: null } : cur)); // 重新產生順序＝盟主還沒排（資料庫 draft_init 同樣清成 null）
      setSuccessMessage({ title: '完成！', description: '選秀順序已產生，選秀會自動開始。' });
      setShowSuccessNotification(true);
      hideNoticeLater(3000);

      // Fetch new order immediately without reload
      await fetchDraftOrder();
      setIsDraftOrderOpen(true);
    } catch (e) {
      setSuccessMessage({ title: '發生錯誤', description: errMsg(e), isError: true });
      setShowSuccessNotification(true);
    }
  };

  useEffect(() => {
    if (!leagueId) return;

    const fetchLeagueSettings = async () => {
      setLoading(true);
      setError('');

      try {
        // 設定與成員／目前使用者資料互不相依，同時抓（原本是先後等待）
        const [payload, response] = await Promise.all([
          // 一般成員打這支會被擋（只有管理員能編輯）；失敗時下面直接用 /api/league 的資料顯示
          getLeagueSettingsBootstrap(leagueId).catch(() => null),
          fetch(`/api/league/${leagueId}`),
        ]);

        if (payload?.success && payload?.settings) {
          setLeagueSettings(payload.settings);
          setLeagueStatus(payload.status || 'unknown');
          setIsFinalized(Boolean(payload.settings?.is_finalized));
          setCategoryWeights(payload.categoryWeights || { batter: {}, pitcher: {} });
          if (payload.currentUserRole) {
            setCurrentUserRole(payload.currentUserRole);
          }
        }

        // Members/current-user context used by this view page.
        const result = await response.json();

        if (!response.ok || !result.success) {
          if (!payload?.success) {
            setError(result.error || payload?.error || '載入聯盟設定失敗');
          }
          return;
        }

        setMembers(result.members || []);

        // Legacy fallback when bootstrap is unavailable
        if (!payload?.success || !payload?.settings) {
          setLeagueSettings(result.league);
          setLeagueStatus(result.status || 'unknown');
          setIsFinalized(result.league?.is_finalized || false);

          if (result.league?.scoring_type === 'Head-to-Head Fantasy Points') {
            fetchCategoryWeights();
          }
        }

        // Get current user's role and nickname from member list.
        const currentUserId = getMyManagerId() || undefined;
        if (currentUserId) {
          setCurrentUserId(currentUserId);
          const currentMember = result.members?.find(m => m.manager_id === currentUserId);
          if (!payload?.currentUserRole) {
            if (currentMember) {
              setCurrentUserRole(currentMember.role || 'member');
            } else {
              // 不是這個聯盟的成員：網站管理員顯示「網站管理員（非成員）」，其他情況不顯示身分
              let siteAdmin = false;
              try {
                const me = await (await fetch('/api/username')).json();
                siteAdmin = Boolean(me?.is_admin);
              } catch { /* 查不到就不顯示身分 */ }
              setCurrentUserRole(siteAdmin ? 'site-admin' : '');
            }
          }
          setCurrentNickname(currentMember?.nickname || '');
        }
      } catch (err) {
        console.error('Unexpected error:', err);
        setError('發生未預期的錯誤，請稍後再試');
      } finally {
        setLoading(false);
      }
    };

    const fetchCategoryWeights = async () => {
      try {
        const response = await fetch(`/api/league-settings/weights?league_id=${leagueId}`);
        const result = await response.json();
        if (result.success && result.data) {
          const batterWeights = {};
          const pitcherWeights = {};
          result.data.forEach(w => {
            if (w.category_type === 'batter') {
              batterWeights[w.category_name] = w.weight;
            } else if (w.category_type === 'pitcher') {
              pitcherWeights[w.category_name] = w.weight;
            }
          });
          setCategoryWeights({ batter: batterWeights, pitcher: pitcherWeights });
        }
      } catch (err) {
        console.error('Failed to fetch category weights:', err);
      }
    };

    fetchLeagueSettings();
  }, [leagueId]);

  const canEdit = () => {
    // Hide edit button if draft order has been generated (even if no players picked yet)
    return (currentUserRole === 'Commissioner' || currentUserRole === 'Co-Commissioner') && leagueStatus === 'pre-draft' && !hasDraftOrder;
  };

  const handleEditClick = () => {
    router.push(`/league/${leagueId}/edit_league_settings`);
  };

  const handleEditNickname = () => {
    setNewNickname(currentNickname);
    setShowNicknameModal(true);
  };

  const handleSaveNickname = async () => {
    const trimmedNickname = newNickname.trim();

    if (!trimmedNickname) {
      setSuccessMessage({
        title: '暱稱不能是空白',
        description: '請輸入有效的暱稱。',
        updatedMember: null,
        isError: true
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);
      return;
    }

    if (trimmedNickname === currentNickname) {
      setShowNicknameModal(false);
      return;
    }

    if (trimmedNickname.length < 2) {
      setSuccessMessage({
        title: '暱稱太短',
        description: '暱稱至少需要 2 個字。',
        updatedMember: null,
        isError: true
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);
      return;
    }

    setEditingNickname(true);
    try {
      const managerId = getMyManagerId() || undefined;

      // 伺服器有回應（成功或拒絕）都拿到內容；連不上才進 catch
      const result = await responseOf(updateNickname(leagueId, managerId, newNickname.trim()));

      if (result.success) {
        const oldNickname = currentNickname;
        setCurrentNickname(newNickname.trim());
        setShowNicknameModal(false);

        // Show success notification
        setSuccessMessage({
          title: '暱稱已更新！',
          description: `你的暱稱已從「${oldNickname}」改為「${newNickname.trim()}」`,
          updatedMember: null
        });
        setShowSuccessNotification(true);

        // Auto hide after 4 seconds
        hideNoticeLater(4000);

        // Update members list to reflect new nickname
        setMembers(prevMembers =>
          prevMembers.map(m =>
            m.manager_id === managerId ? { ...m, nickname: newNickname.trim() } : m
          )
        );
      } else {
        setSuccessMessage({
          title: '暱稱更新失敗',
          description: result.error || '發生錯誤，請再試一次。',
          updatedMember: null,
          isError: true
        });
        setShowSuccessNotification(true);
        hideNoticeLater(4000);
      }
    } catch (err) {
      console.error('Update nickname error:', err);
      setSuccessMessage({
        title: '連線失敗',
        description: '無法連上伺服器，請檢查網路後再試一次。',
        updatedMember: null,
        isError: true
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);
    } finally {
      setEditingNickname(false);
    }
  };

  const handleDeleteClick = () => {
    setDeleteConfirmText('');
    setShowDeleteModal(true);
  };

  const handleManagePermissions = () => {
    setShowPermissionsModal(true);
  };

  const resetTransferModalState = () => {
    setShowTransferModal(false);
    setTransferStep(1);
    setTransferOldManagerId('');
    setTransferNewManagerId('');
    setTransferConfirmText('');
    setTransferPreview(null);
    setTransferError('');
    setTransferSent(null);
    setValidatingTransfer(false);
    setSubmittingTransfer(false);
  };

  // 還在等對方回覆的接手請求（#175）
  const loadTransferRequests = async () => {
    try {
      const result = await listTransferRequests(leagueId);
      setTransferRequests(result.requests || []);
    } catch (err) {
      console.error('Transfer requests load error:', err);
    }
  };

  // 選秀進行中不能移轉隊伍（#477）：入口停用並顯示原因；真正的檢查在伺服器（送出、接受、直接移轉）
  const transferBlockedMsg = transferBlockedReason(leagueStatus);

  const handleOpenTransferModal = () => {
    if (transferBlockedMsg) return;
    const defaultOldManager = members.find((m) => m.role !== 'Commissioner')?.manager_id || '';
    setTransferStep(1);
    setTransferOldManagerId(defaultOldManager);
    setTransferNewManagerId('');
    setTransferConfirmText('');
    setTransferPreview(null);
    setTransferError('');
    setTransferSent(null);
    setShowTransferModal(true);
    loadTransferRequests();
  };

  const handleTransferStepOneConfirm = async () => {
    const nextIdentifier = transferNewManagerId.trim();
    setTransferError('');

    if (!transferOldManagerId) {
      setTransferError('請先選擇原本的成員。');
      return;
    }

    if (!nextIdentifier) {
      setTransferError('請輸入對方的註冊信箱或使用者 ID。');
      return;
    }

    if (transferConfirmText !== transferWarningPhrase) {
      setTransferError('確認句子不一致。');
      return;
    }

    setValidatingTransfer(true);
    try {
      const preview = await previewTransfer(leagueId, transferOldManagerId, nextIdentifier);
      if (preview?.can_transfer === false) {
        setTransferError(preview.blocked_reason || '目前不能移轉隊伍，請稍後再試。');
        return;
      }
      setTransferPreview(preview);
      setTransferStep(2);
    } catch (err) {
      console.error('Transfer preview error:', err);
      setTransferError(err?.message || '無法驗證移轉請求，請再試一次。');
    } finally {
      setValidatingTransfer(false);
    }
  };

  // mode：'request' 送出接手請求（對方接受後才移轉）；'direct' 網站管理員直接移轉
  const handleConfirmTransferTeams = async (mode = 'request') => {
    if (!transferPreview) {
      setTransferError('缺少移轉預覽資料。');
      return;
    }

    setTransferError('');
    setSubmittingTransfer(true);

    try {
      const result = await submitTransfer(leagueId, {
        oldManagerId: transferPreview.old_manager_id,
        newManagerId: transferPreview.new_manager_id,
        mode,
      });

      if (mode === 'request') {
        setTransferSent({ ...result, new_manager_name: transferPreview.new_manager_name, old_manager_name: transferPreview.old_manager_name });
        setTransferStep(3);
        loadTransferRequests();
        return;
      }

      const leagueResponse = await fetch(`/api/league/${leagueId}`);
      const leagueResult = await leagueResponse.json();
      if (leagueResponse.ok && leagueResult.success) {
        setMembers(leagueResult.members || []);
      }

      resetTransferModalState();

      setSuccessMessage({
        title: '隊伍移轉完成！',
        description: `${transferPreview.old_manager_name} -> ${transferPreview.new_manager_name}`,
        updatedMember: null,
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);

      setTimeout(() => {
        window.location.reload();
      }, 1200);
    } catch (err) {
      console.error('Transfer execute error:', err);
      setTransferError(err?.message || '無法執行移轉，請再試一次。');
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const handleCancelTransferRequest = async (requestId) => {
    setCancellingTransferId(requestId);
    setTransferError('');
    try {
      await cancelTransferRequest(leagueId, requestId);
    } catch (err) {
      setTransferError(err?.message || '取消失敗，請再試一次。');
    } finally {
      setCancellingTransferId('');
      loadTransferRequests();
    }
  };

  const handleFinalizedClick = () => {
    setShowFinalizedModal(true);
  };

  const handleUpdateFinalized = async (newFinalizedStatus) => {
    // Check if members count is even when trying to set to true
    if (newFinalizedStatus && members.length % 2 !== 0) {
      setSuccessMessage({
        title: '無法鎖定隊伍',
        description: `成員人數需要是偶數才能鎖定。目前：${members.length} 位`,
        updatedMember: null,
        isError: true
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);
      return;
    }

    setUpdatingFinalized(true);
    try {
      await setLeagueFinalized(leagueId, newFinalizedStatus);
      clearLeagueSettingsBootstrapCache(leagueId);
      setIsFinalized(newFinalizedStatus);
      setShowFinalizedModal(false);

      setSuccessMessage({
        title: newFinalizedStatus ? '隊伍已鎖定！' : '隊伍已解除鎖定！',
        description: newFinalizedStatus
          ? '隊伍已鎖定並準備好選秀，刪除與退出按鈕已隱藏。'
          : '隊伍已解除鎖定，可以再調整隊伍。',
        updatedMember: null
      });
      setShowSuccessNotification(true);

      hideNoticeLater(4000);
    } catch (err) {
      if (err?.data) {
        // 伺服器有回應但拒絕（權限、狀態不允許…）：顯示伺服器的訊息
        setSuccessMessage({
          title: '狀態更新失敗',
          description: err.message,
          updatedMember: null,
          isError: true
        });
        setShowSuccessNotification(true);
        hideNoticeLater(4000);
        return;
      }
      console.error('Update finalized error:', err);
      setSuccessMessage({
        title: '連線失敗',
        description: '無法連上伺服器，請檢查網路連線。',
        updatedMember: null,
        isError: true
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);
    } finally {
      setUpdatingFinalized(false);
    }
  };

  const handleUpdateMemberRole = async (managerId, newRole) => {
    setUpdatingPermissions(true);
    try {
      const result = await responseOf(changeMemberRole(leagueId, managerId, newRole));

      if (result.success) {
        // Update local member list
        const updatedMember = members.find(m => m.manager_id === managerId);
        setMembers(prevMembers =>
          prevMembers.map(m =>
            m.manager_id === managerId ? { ...m, role: newRole } : m
          )
        );

        // Show success notification
        setSuccessMessage({
          title: '權限已更新！',
          description: `${updatedMember?.nickname || updatedMember?.managers?.name || '成員'} 的角色已改為${getRoleLabel(newRole)}`,
          updatedMember: { ...updatedMember, role: newRole }
        });
        setShowSuccessNotification(true);

        // Auto hide after 4 seconds
        hideNoticeLater(4000);
      } else {
        setSuccessMessage({
          title: '權限更新失敗',
          description: result.error || '發生錯誤，請再試一次。',
          updatedMember: null,
          isError: true
        });
        setShowSuccessNotification(true);
        hideNoticeLater(4000);
      }
    } catch (err) {
      console.error('Update role error:', err);
      setSuccessMessage({
        title: '連線失敗',
        description: '無法連上伺服器，請檢查網路連線。',
        updatedMember: null,
        isError: true
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);
    } finally {
      setUpdatingPermissions(false);
    }
  };

  const handleDeleteMemberClick = (member) => {
    setMemberToDelete(member);
    setShowDeleteMemberModal(true);
  };

  const handleConfirmDeleteMember = async () => {
    if (!memberToDelete) return;

    setDeletingMember(true);
    try {
      const result = await responseOf(removeMember(leagueId, memberToDelete.manager_id));

      if (result.success) {
        // Remove member from local list
        setMembers(prevMembers =>
          prevMembers.filter(m => m.manager_id !== memberToDelete.manager_id)
        );

        setShowDeleteMemberModal(false);
        setMemberToDelete(null);

        // Show success notification
        setSuccessMessage({
          title: '已移出成員！',
          description: `${memberToDelete.nickname || memberToDelete.managers?.name} 已被移出聯盟。`,
          updatedMember: null
        });
        setShowSuccessNotification(true);

        hideNoticeLater(4000);
      } else {
        setShowDeleteMemberModal(false);
        setMemberToDelete(null);

        setSuccessMessage({
          title: '移出成員失敗',
          description: result.error || '發生錯誤，請再試一次。',
          updatedMember: null,
          isError: true
        });
        setShowSuccessNotification(true);
        hideNoticeLater(4000);
      }
    } catch (err) {
      console.error('Delete member error:', err);
      setShowDeleteMemberModal(false);
      setMemberToDelete(null);

      setSuccessMessage({
        title: '連線失敗',
        description: '無法連上伺服器，請檢查網路連線。',
        updatedMember: null,
        isError: true
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);
    } finally {
      setDeletingMember(false);
    }
  };

  const handleConfirmDelete = async () => {
    const isCommissioner = currentUserRole === 'Commissioner';
    const confirmText = isCommissioner
      ? 'I agree to delete this league'
      : 'I agree to leave this league';

    if (deleteConfirmText !== confirmText) {
      return;
    }

    setDeleting(true);
    try {
      if (isCommissioner) {
        // Delete entire league
        const response = await fetch(`/api/league/${leagueId}`, {
          method: 'DELETE',
        });

        const result = await response.json();

        if (response.ok && result.success) {
          setShowDeleteModal(false);
          setDeleting(false);

          // Show success notification
          setSuccessMessage({
            title: '聯盟已刪除！',
            description: '聯盟已永久移除，正在回到首頁…',
            updatedMember: null
          });
          setShowSuccessNotification(true);

          // Dispatch event to refresh navbar leagues
          window.dispatchEvent(new Event('leagues-changed'));

          // Redirect after showing notification
          setTimeout(() => {
            router.push('/home');
          }, 2000);
        } else {
          setDeleting(false);
          setSuccessMessage({
            title: '刪除聯盟失敗',
            description: result.error || '發生錯誤，請再試一次。',
            updatedMember: null,
            isError: true
          });
          setShowSuccessNotification(true);
          hideNoticeLater(4000);
        }
      } else {
        // Delete team/member
        const managerId = getMyManagerId() || undefined;

        const result = await responseOf(removeMember(leagueId, managerId));

        if (result.success) {
          setShowDeleteModal(false);
          setDeleting(false);

          // Show success notification
          setSuccessMessage({
            title: '已退出聯盟！',
            description: '你已退出聯盟，正在回到首頁…',
            updatedMember: null
          });
          setShowSuccessNotification(true);

          // Dispatch event to refresh navbar leagues
          window.dispatchEvent(new Event('leagues-changed'));

          // Redirect after showing notification
          setTimeout(() => {
            router.push('/home');
          }, 2000);
        } else {
          setDeleting(false);
          setSuccessMessage({
            title: '退出聯盟失敗',
            description: result.error || '發生錯誤，請再試一次。',
            updatedMember: null,
            isError: true
          });
          setShowSuccessNotification(true);
          hideNoticeLater(4000);
        }
      }
    } catch (err) {
      console.error('Delete error:', err);
      setDeleting(false);
      setSuccessMessage({
        title: '連線失敗',
        description: '無法連上伺服器，請檢查網路後再試一次。',
        updatedMember: null,
        isError: true
      });
      setShowSuccessNotification(true);
      hideNoticeLater(4000);
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return <PageLoader text="載入聯盟設定中…" />;
  }

  if (error) {
    return <StateScreen tone="red" title="無法載入聯盟設定" text={error} actionLabel="回首頁" />;
  }

  if (!leagueSettings) {
    return <StateScreen title="找不到聯盟設定" text="這個聯盟的設定不存在，或你沒有權限查看。" actionLabel="回首頁" />;
  }

  const totalRounds = draftOrder.length > 0
    ? Math.max(...draftOrder.map(p => p.round_number))
    : 0;
  // 選秀順位方式（#503、#511）：S型（預設，舊資料沒有這個欄位也是S型）、順序、盟主決定（盟主明確儲存過順序＝draft_order_decided_at 有值）
  const orderType = normalizeDraftOrderType(leagueSettings.draft_order_type);
  const orderDecided = isOrderDecided(leagueSettings.draft_order_decided_at);

  const formatTaiwanDateTime = (value) => {
    if (!value) return '未設定';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  };

  const isAdminRole = currentUserRole === 'Commissioner' || currentUserRole === 'Co-Commissioner';
  const isFantasyPoints = leagueSettings.scoring_type === 'Head-to-Head Fantasy Points';
  const noPlayoffs = leagueSettings.playoffs === 'No playoffs';
  const noReview = leagueSettings.trade_review === 'No review';
  const show = (key, value, empty = '未設定') => (value === null || value === undefined || value === '' ? empty : optionLabel(key, value));
  const limitText = (value) => (value === null || value === undefined ? '不限' : value);
  const statusTone = {
    'pre-draft': 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
    'drafting now': 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
    'in-season': 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
    'in season': 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
    'post-draft & pre-season': 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300',
  }[leagueStatus] || 'bg-slate-500/15 text-slate-600 dark:text-slate-300';

  const actionBtn = 'inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold shadow-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:py-8">
      <FormHero eyebrow="聯盟設定" title={leagueSettings.league_name} subtitle="這個聯盟目前的規則與成員設定。" help={<GuideHelpLink topic="leagueSettings" />}>
        <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${statusTone}`}>{STATUS_LABELS[leagueStatus] || leagueStatus}</span>
        {currentUserRole && <Chip>我的身分：{getRoleLabel(currentUserRole)}</Chip>}
        {isFinalized && <Chip tone="cyan">已鎖定隊伍</Chip>}
      </FormHero>

      {/* 操作列 */}
      <div className="flex flex-wrap gap-2 sm:gap-3">
        {currentUserRole === 'site-admin' && (
          <button onClick={handleOpenTransferModal} disabled={Boolean(transferBlockedMsg)} title={transferBlockedMsg || ''} data-testid="transfer-open-site-admin" className={`${actionBtn} bg-orange-500 text-white hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50`}>
            移轉隊伍（網站管理員協助）
          </button>
        )}
        {isAdminRole && (
          <>
            <button onClick={handleManagePermissions} className={`${actionBtn} bg-cyan-600 text-white hover:bg-cyan-500 dark:bg-white/10 dark:hover:bg-white/20`}>
              管理權限
            </button>
            {leagueStatus === 'pre-draft' && !hasDraftOrder && (
              <button
                onClick={handleFinalizedClick}
                className={`${actionBtn} ${isFinalized ? 'bg-emerald-500 text-white hover:bg-emerald-400' : 'bg-slate-200 text-slate-800 hover:bg-slate-300 dark:bg-white/10 dark:text-slate-100 dark:hover:bg-white/20'}`}
              >
                {isFinalized ? '已鎖定隊伍 ✓' : '鎖定隊伍'}
              </button>
            )}
          </>
        )}
        {canEdit() && (
          <button onClick={handleEditClick} className={`${actionBtn} bg-cyan-500 text-slate-950 hover:bg-cyan-400`}>編輯設定</button>
        )}
        <button onClick={handleEditNickname} className={`${actionBtn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10`}>
          修改暱稱
        </button>
        {canLeaveLeague({ leagueStatus, isFinalized }) && (
          <button onClick={handleDeleteClick} disabled={deleting} className={`${actionBtn} bg-red-500 text-white hover:bg-red-400`}>
            {deleting ? '處理中…' : (currentUserRole === 'Commissioner' ? '刪除聯盟' : '退出聯盟')}
          </button>
        )}
        {showLeaveLeagueHint({ leagueStatus, isFinalized, role: currentUserRole }) && (
          <p data-testid="leave-league-hint" className="basis-full text-xs text-slate-500 dark:text-slate-400">
            {LEAVE_LEAGUE_AFTER_DRAFT_HINT}{' '}
            <a href={LEAVE_LEAGUE_GUIDE_HREF} target="_blank" rel="noopener noreferrer" className="font-bold text-cyan-700 underline dark:text-cyan-300">了解隊伍移轉</a>
          </p>
        )}
      </div>

      {/* 設定內容 */}
      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2">
        <SettingsCard title="基本設定">
          <InfoRow label={fieldLabel('League Name')} value={leagueSettings.league_name} />
          <InfoRow label={<span className="inline-flex items-center gap-1.5">{fieldLabel('Scoring Type')}<ScoringTypeInfo type={leagueSettings.scoring_type} /></span>} value={show('Scoring Type', leagueSettings.scoring_type)} />
          <InfoRow label={fieldLabel('Draft Type')} value={show('Draft Type', leagueSettings.draft_type)} />
          {leagueSettings.draft_type === 'Live Draft' && (
            <>
              <InfoRow label={fieldLabel('Live Draft Pick Time')} value={show('Live Draft Pick Time', leagueSettings.live_draft_pick_time)} />
              <InfoRow label="選秀時間（台北）" value={formatTaiwanDateTime(leagueSettings.live_draft_time)} />
            </>
          )}
          {leagueSettings.draft_type === 'Manual Entry' && (
            // 手動登錄（#503／#511）：登錄期限是台灣日期，當天 23:59 截止
            <InfoRow label={fieldLabel('Manual Draft Deadline')} value={leagueSettings.manual_draft_deadline ? `${manualDeadlineFromIso(leagueSettings.manual_draft_deadline)} 23:59` : '—'} />
          )}
          <InfoRow label={fieldLabel('Max Teams')} value={leagueSettings.max_teams} />
          <InfoRow label={fieldLabel('Make League Publicly Viewable')} value={show('Make League Publicly Viewable', leagueSettings.make_league_publicly_viewable || 'No')} />
          <InfoRow label={fieldLabel('Public Join Approval')} value={show('Public Join Approval', leagueSettings.public_join_requires_approval)} />
          <InfoRow label={fieldLabel('Invite Permissions')} value={show('Invite Permissions', leagueSettings.invite_permissions)} />
        </SettingsCard>

        <SettingsCard title="陣容守位">
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <StatTile label={fieldLabel('Foreigner On Team Limit')} value={limitText(leagueSettings.foreigner_on_team_limit)} />
            <StatTile label={fieldLabel('Foreigner Active Limit')} value={limitText(leagueSettings.foreigner_active_limit)} />
          </div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {/* normalizeRosterPositions：依固定順序排列，舊資料的 'Minor' 鍵顯示為 'NA' */}
            {leagueSettings.roster_positions && Object.entries(normalizeRosterPositions(leagueSettings.roster_positions))
              .filter(([, count]) => count > 0)
              .map(([position, count]) => (
                <div key={position} className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 dark:border-white/10 dark:bg-white/5">
                  <span className="text-sm font-black text-slate-800 dark:text-slate-100">{position}</span>
                  <span className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-300">{count}</span>
                </div>
              ))}
          </div>
          {getNaLimit(leagueSettings.roster_positions) > 0 && (
            <p className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100 sm:text-sm">
              {NA_SLOT_DESCRIPTION}
            </p>
          )}
        </SettingsCard>

        <SettingsCard title="打者數據項目">
          <CategoryList categories={leagueSettings.batter_stat_categories} weights={categoryWeights.batter} showWeight={isFantasyPoints} emptyText="尚未選擇打者數據項目" />
        </SettingsCard>

        <SettingsCard title="投手數據項目">
          <CategoryList pitcher categories={leagueSettings.pitcher_stat_categories} weights={categoryWeights.pitcher} showWeight={isFantasyPoints} emptyText="尚未選擇投手數據項目" />
        </SettingsCard>

        <SettingsCard title="Waiver 設定">
          <InfoRow label={fieldLabel('Waiver Players Time')} value={show('Waiver Players Time', leagueSettings.waiver_players_unfreeze_time, '—')} />
          <InfoRow label={fieldLabel('Post Draft Waiver Time')} value={show('Post Draft Waiver Time', leagueSettings.post_draft_players_unfreeze_time, '—')} />
          <InfoRow label="允許直接加入 NA 格（Waiver／FA）" value={show('Allow non-major players from waivers or free agents to be added directly to the NA slot', leagueSettings.allow_injured_to_injury_slot, '—')} />
        </SettingsCard>

        <SettingsCard title="交易設定">
          <InfoRow label={fieldLabel('Trade Deadline')} value={show('Trade Deadline', leagueSettings.trade_end_date)} />
          <InfoRow label={fieldLabel('Trade Review')} value={show('Trade Review', leagueSettings.trade_review)} />
          <InfoRow label={fieldLabel('Trade Reject Time')} value={noReview ? '不適用（不審核）' : show('Trade Reject Time', leagueSettings.trade_reject_time)} />
          <InfoRow label={fieldLabel('Trade Reject percentage needed')} value={noReview ? '不適用（不審核）' : show('Trade Reject percentage needed', leagueSettings.trade_reject_percentage)} />
        </SettingsCard>

        <SettingsCard title="賽季與季後賽" wide>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <StatTile label={fieldLabel('Start Scoring On')} value={show('Start Scoring On', leagueSettings.start_scoring_on)} />
            <StatTile label={fieldLabel('Max Acquisitions per Week')} value={leagueSettings.max_acquisitions_per_week ? show('Max Acquisitions per Week', leagueSettings.max_acquisitions_per_week) : '不限'} />
            <StatTile label={fieldLabel('Min Innings pitched per team per week')} value={leagueSettings.min_innings_pitched_per_week || '0'} />
            <StatTile label={fieldLabel('Playoffs')} value={show('Playoffs', leagueSettings.playoffs)} />
            <StatTile label={fieldLabel('Playoffs start')} value={noPlayoffs ? '不適用（無季後賽）' : show('Playoffs start', leagueSettings.playoffs_start)} />
            <StatTile label={fieldLabel('Playoff/ranking Tie-Breaker')} value={show('Playoff/ranking Tie-Breaker', leagueSettings.playoff_tie_breaker)} />
            <StatTile label={fieldLabel('Playoff Reseeding')} value={noPlayoffs ? '不適用（無季後賽）' : show('Playoff Reseeding', leagueSettings.playoff_reseeding)} />
            <StatTile label={fieldLabel('Lock Eliminated Teams')} value={noPlayoffs ? '不適用（無季後賽）' : show('Lock Eliminated Teams', leagueSettings.lock_eliminated_teams)} />
          </div>
        </SettingsCard>
      </div>

      {/* 手動登錄（#503／#511）：登錄狀態與入口 */}
      {leagueSettings.draft_type === 'Manual Entry' && <OfflineDraftPanel leagueId={leagueId} />}

      {/* 選秀管理（手動登錄聯盟只在登錄中、已有第 1 輪順序時顯示，讓盟主調整順位；產生順序的按鈕只給線上即時選秀） */}
      {(((hasDraftOrder || isAdminRole) && leagueSettings.draft_type === 'Live Draft') || (hasDraftOrder && leagueSettings.draft_type === 'Manual Entry')) && (
        <SettingsCard title="選秀管理">
          {/* 已產生順序但還沒開始選時，下面的說明已經寫了「順位方式、幾輪」，不重複顯示標籤 */}
          <div className={`mb-5 flex flex-wrap items-center gap-2 ${hasDraftOrder && !draftOrder.some(p => p.player_id) ? 'hidden' : ''}`}>
            <span className="rounded-lg bg-cyan-500/15 px-3 py-1.5 text-sm font-bold text-cyan-700 dark:text-cyan-300">{draftOrderBadge(orderType)}</span>
            <span className="rounded-lg bg-slate-200 px-3 py-1.5 text-sm font-bold text-slate-700 dark:bg-white/10 dark:text-slate-200">{totalRounds} 輪</span>
          </div>

          {!hasDraftOrder ? (
            <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
              <button
                onClick={() => {
                  if (!isFinalized) {
                    setSuccessMessage({ title: '無法產生選秀順序', description: '請先鎖定隊伍', isError: true });
                    setShowSuccessNotification(true);
                    hideNoticeLater(3000);
                    return;
                  }
                  setShowGenerateConfirmModal(true);
                }}
                className={`${actionBtn} justify-center bg-cyan-500 text-slate-950 hover:bg-cyan-400`}
              >
                產生選秀順序
              </button>
              <p className="text-xs text-slate-500 dark:text-slate-400 sm:text-sm">
                {orderType === 'linear' ? '按「產生選秀順序」時，第 1 輪的順位隨機決定，之後每一輪都照同一個順序。' : orderType === 'commissioner' ? '按「產生選秀順序」時，第 1 輪會先隨機排列（預設S型），產生後盟主可以自己調整每一輪的順序。' : '隨機產生S型選秀順序。'}選秀會在「選秀時間」自動開始。
              </p>
            </div>
            <p data-testid="draft-order-auto-note" className="mt-3 rounded-xl bg-slate-500/10 px-4 py-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-200 sm:text-sm">
              {DRAFT_AUTO_GENERATE_NOTES[orderType]}
            </p>
            </>
          ) : (
            <div className="w-full">
              {!draftOrder.some(p => p.player_id) && (() => {
                // 還沒開始選秀：只列出選秀順序，並說明輪數與順位方式的規則；主委／共同管理員可以調整順位（#503）
                const firstRound = draftOrder.filter(item => item.round_number === 1).sort((a, b) => a.pick_number - b.pick_number);
                const n = firstRound.length;
                // 每一輪的順序（陣列的陣列，依輪次與順位）：盟主決定時每一輪都可能不同，編輯器與預覽用它切換輪次
                const roundOrders = [...new Set(draftOrder.map((item) => item.round_number))].sort((a, b) => a - b)
                  .map((r) => draftOrder.filter((item) => item.round_number === r).sort((a, b) => a.pick_number - b.pick_number).map((item) => item.manager_id));
                return (
                  <div data-testid="draft-order-preview">
                    <p data-testid="draft-order-hint" className="mb-3 rounded-xl bg-cyan-500/10 px-4 py-3 text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                      {orderType === 'linear' ? (<>
                        <strong>順序選秀，共 {totalRounds} 輪</strong>，每輪每位玩家選 1 位球員。
                        每一輪都照下面的順序（1 → {n}），順位靠後的人每輪都要等到最後才選。
                      </>) : orderType === 'commissioner' ? (<>
                        <strong>盟主決定，共 {totalRounds} 輪</strong>，每輪每位玩家選 1 位球員。
                        {COMMISSIONER_RULE_TEXT}
                        下面可以切換輪次，查看每一輪的順序。
                        <span data-testid="draft-order-decided" className={`ml-1 inline-block rounded-md px-2 py-0.5 text-xs font-bold ${orderDecided ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'}`}>{orderDecided ? COMMISSIONER_DECIDED_TEXT : COMMISSIONER_UNDECIDED_TEXT}</span>
                      </>) : (<>
                        <strong>S型選秀，共 {totalRounds} 輪</strong>，每輪每位玩家選 1 位球員。
                        第 1 輪照下面的順序（1 → {n}），第 2 輪反過來（{n} → 1），第 3 輪再從 1 開始，依此類推。
                      </>)}
                    </p>
                    <DraftOrderEditor
                      leagueId={leagueId}
                      orderType={orderType}
                      canEdit={isAdminRole && leagueStatus === 'pre-draft'}
                      decided={orderDecided}
                      firstRound={firstRound.map((item) => ({ manager_id: item.manager_id, nickname: item.member_profile?.nickname }))}
                      rounds={roundOrders}
                      onSaved={async () => {
                        setLeagueSettings((cur) => (cur ? { ...cur, draft_order_decided_at: new Date().toISOString() } : cur)); // 儲存成功＝盟主已排（資料庫 draft_reorder 同時設 draft_order_decided_at）
                        await fetchDraftOrder();
                      }}
                    />
                  </div>
                );
              })()}
              {draftOrder.some(p => p.player_id) && (<>
              <button
                onClick={() => setIsDraftOrderOpen(!isDraftOrderOpen)}
                className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 p-4 text-left transition-colors hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10"
              >
                <div>
                  <span className="text-base font-bold text-slate-900 dark:text-white sm:text-lg">
                    {draftOrder.some(p => p.player_id) ? '選秀結果' : '選秀順序（第 1 輪）'}
                  </span>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {draftOrder.some(p => p.player_id) ? '查看已選的球員' : '隨機產生・第 1 輪預覽'}
                  </p>
                </div>
                <svg className={`h-6 w-6 text-slate-400 transition-transform ${isDraftOrderOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {isDraftOrderOpen && (
                <div className="mt-2 max-h-[600px] overflow-y-auto rounded-xl border border-slate-200 p-2 dark:border-white/10">
                  <div className="space-y-1">
                    {draftOrder
                      // 還沒開始選秀時只顯示第 1 輪；開始後顯示全部
                      .filter(item => draftOrder.some(p => p.player_id) ? true : item.round_number === 1)
                      .map((item) => {
                        const isPicked = !!item.player_id;
                        return (
                          <div key={`${item.round_number}-${item.pick_number}`} className={`flex items-center justify-between rounded-lg p-3 transition-colors ${isPicked ? 'bg-cyan-500/5' : 'hover:bg-slate-50 dark:hover:bg-white/5'}`}>
                            <div className="flex items-center gap-3">
                              <div className="flex w-10 shrink-0 flex-col items-center">
                                <span className="font-mono text-xs text-slate-500">R{item.round_number}</span>
                                <span className={`flex h-8 w-8 items-center justify-center rounded-full border text-sm font-bold ${isPicked ? 'border-cyan-400 bg-cyan-500 text-slate-950' : 'border-slate-300 text-slate-600 dark:border-white/15 dark:text-slate-300'}`}>
                                  {item.pick_number}
                                </span>
                              </div>

                              {isPicked ? (
                                <div className="flex items-center gap-3">
                                  <PlayerAvatar player={item.player} />
                                  <div className="flex flex-col">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-base font-bold text-slate-900 dark:text-white">{item.player?.name}</span>
                                      <span className="text-sm text-slate-500 dark:text-slate-400">{filterPositions(item.player)}</span>
                                      <span className={`${item.player?.team ? 'rounded border border-current/20 px-1.5 py-0.5' : ''} text-[10px] font-bold leading-none ${getTeamColor(item.player?.team)}`}>
                                        {getTeamAbbr(item.player?.team)}
                                      </span>
                                      {isForeigner(item.player) && (
                                        <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1 text-[9px] font-bold text-cyan-600 dark:text-cyan-300">F</span>
                                      )}
                                    </div>
                                    <span className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">玩家：{item.member_profile?.nickname}</span>
                                  </div>
                                </div>
                              ) : (
                                <div className="ml-2 flex flex-col">
                                  <span className="font-medium text-slate-900 dark:text-white">{item.member_profile?.nickname}</span>
                                  <span className="text-xs text-slate-500">即將輪到</span>
                                </div>
                              )}
                            </div>
                            {item.pick_number === 1 && item.round_number === 1 && (
                              <span className="ml-2 shrink-0 rounded border border-amber-500/30 bg-amber-500/15 px-2 py-1 text-xs text-amber-600 dark:text-amber-300">
                                首順位
                              </span>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}
              </>)}
            </div>
          )}
        </SettingsCard>
      )}

      {/* 非管理員提示 */}
      {!isAdminRole && (
        <div className="flex items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100 sm:gap-4 sm:p-5">
          <div>
            <p className="text-base font-bold">僅供檢視</p>
            <p className="text-sm opacity-80">
              {leagueStatus !== 'pre-draft' ? '聯盟設定只能在選秀前修改。' : '只有管理員和共同管理員可以編輯聯盟設定。'}
            </p>
          </div>
        </div>
      )}

      {/* 提示訊息 */}
      {showSuccessNotification && (
        <div className="fixed right-4 top-20 z-[60] w-[calc(100vw-2rem)] max-w-sm lg:top-6">
          <div className={`rounded-2xl border p-4 shadow-2xl backdrop-blur-xl ${successMessage.isError
            ? 'border-red-400/40 bg-red-600/95 text-red-50'
            : 'border-emerald-400/40 bg-emerald-600/95 text-emerald-50'}`}>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <h3 className="font-black">{successMessage.title}</h3>
                <p className="mt-0.5 text-sm opacity-90">{successMessage.description}</p>
                {successMessage.updatedMember && (
                  <div className="mt-3 rounded-lg border border-white/20 bg-white/10 p-3">
                    <p className="text-sm font-bold">{successMessage.updatedMember.nickname || successMessage.updatedMember.managers?.name}</p>
                    <p className="text-xs opacity-80">新角色：<span className="font-semibold">{getRoleLabel(successMessage.updatedMember.role)}</span></p>
                  </div>
                )}
              </div>
              <button onClick={() => setShowSuccessNotification(false)} className="shrink-0 opacity-70 hover:opacity-100" aria-label="關閉">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 修改暱稱 */}
      {showNicknameModal && (
        <ModalShell title="修改暱稱" onClose={() => setShowNicknameModal(false)} disabled={editingNickname}>
          <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5">
            <div className="text-xs text-slate-500 dark:text-slate-400">目前暱稱</div>
            <p className="text-lg font-bold text-slate-900 dark:text-white">{currentNickname}</p>
          </div>
          <label className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-200">新暱稱</label>
          <input
            type="text"
            value={newNickname}
            onChange={(e) => setNewNickname(e.target.value)}
            maxLength={50}
            placeholder="輸入新的暱稱…"
            className={INPUT}
            autoFocus
          />
          <div className="mt-2 flex items-center justify-between text-xs">
            <span className={newNickname.trim().length < 2 ? 'font-medium text-red-500' : 'text-emerald-600 dark:text-emerald-400'}>
              {newNickname.trim().length < 2 ? '至少需要 2 個字' : '✓ 長度可以'}
            </span>
            <span className={newNickname.length > 45 ? 'font-medium text-red-500' : newNickname.length > 40 ? 'text-amber-500' : 'text-slate-500'}>{newNickname.length}/50</span>
          </div>
          <ul className="mt-4 list-inside list-disc rounded-xl bg-cyan-500/10 p-3 text-xs text-cyan-900 dark:text-cyan-100">
            <li>長度 2 到 50 個字</li>
            <li>聯盟內所有成員都看得到</li>
            <li>之後隨時可以再改</li>
          </ul>
          <div className="mt-5 flex gap-3">
            <button onClick={() => setShowNicknameModal(false)} disabled={editingNickname} className={`${GHOST_BTN} flex-1`}>取消</button>
            <button
              onClick={handleSaveNickname}
              disabled={editingNickname || !newNickname.trim() || newNickname.trim().length < 2 || newNickname.trim() === currentNickname}
              className={`${PRIMARY_BTN} flex-1`}
            >
              {editingNickname ? '儲存中…' : '儲存'}
            </button>
          </div>
        </ModalShell>
      )}

      {/* 管理權限 */}
      {showPermissionsModal && (
        <ModalShell title="管理權限" maxWidth="max-w-3xl" onClose={() => setShowPermissionsModal(false)}>
          <div className="mb-4 hidden rounded-xl bg-cyan-500/10 p-4 text-sm text-cyan-900 dark:text-cyan-100 sm:block">
            <p className="mb-1 font-medium">權限角色：</p>
            <ul className="list-inside list-disc space-y-1 opacity-90">
              <li><strong>管理員</strong>：聯盟建立者，擁有全部權限（無法被更改）</li>
              <li><strong>共同管理員</strong>：協助管理聯盟設定的管理員</li>
              <li><strong>玩家</strong>：一般玩家，只能管理自己的隊伍</li>
            </ul>
          </div>

          <div className="mb-4">
            <div className="flex items-center gap-2">
              <button onClick={handleOpenTransferModal} disabled={updatingPermissions || Boolean(transferBlockedMsg)} title={transferBlockedMsg || ''} data-testid="transfer-open" className={`${actionBtn} bg-orange-500 text-white hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50`}>
                移轉隊伍
              </button>
              <button
                type="button"
                data-testid="transfer-info-btn"
                onClick={() => setShowTransferInfo((v) => !v)}
                aria-label="移轉隊伍說明"
                aria-expanded={showTransferInfo}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-400/60 text-xs font-bold italic text-slate-500 transition-colors hover:border-orange-400 hover:text-orange-500 dark:text-slate-400"
              >
                i
              </button>
            </div>
            {transferBlockedMsg && (
              <p data-testid="transfer-blocked" className="mt-2 rounded-lg bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:text-amber-100 sm:text-sm">{transferBlockedMsg}</p>
            )}
            {showTransferInfo && (
              <p data-testid="transfer-info" className="mt-2 rounded-lg bg-orange-500/10 px-3 py-2 text-xs leading-relaxed text-slate-700 dark:text-slate-200 sm:text-sm">
                把某位成員的隊伍（名單、戰績、交易紀錄等）完整移交給另一位玩家，原本的成員會失去這支隊伍。
                送出後對方會收到通知，要登入並按「接受」才會真的移轉（季中也可以）；7 天內沒回覆就失效，送出後也可以取消。
              </p>
            )}
          </div>

          <div className="space-y-3">
            {[...members]
              .sort((a, b) => {
                const roleOrder = { 'Commissioner': 0, 'Co-Commissioner': 1, 'member': 2 };
                return roleOrder[a.role] - roleOrder[b.role];
              })
              .map((member) => {
                const isCommissioner = member.role === 'Commissioner';
                const isSelf = member.manager_id === currentUserId;
                const canModify = !isCommissioner && !isSelf;
                const canRemoveMember = canRemoveMemberNow({ leagueStatus, isFinalized });

                return (
                  <div key={member.manager_id} className={`rounded-xl border p-3 sm:p-4 ${isCommissioner ? 'border-amber-400/40 bg-amber-500/5' : 'border-slate-200 dark:border-white/10'}`}>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-bold text-slate-900 dark:text-white sm:text-base">{member.nickname || member.managers?.name || '未知'}</p>
                          {isSelf && <span className="shrink-0 rounded-full bg-cyan-500/15 px-2 py-0.5 text-xs font-medium text-cyan-700 dark:text-cyan-300">我</span>}
                        </div>
                        <p className="truncate text-xs text-slate-500 dark:text-slate-400 sm:text-sm">{member.managers?.name || '沒有帳號名稱'}</p>
                      </div>
                      <div className="ml-auto flex items-center gap-2 sm:ml-0 sm:gap-3">
                        {canModify ? (
                          <>
                            <Dropdown
                              value={member.role}
                              onChange={(e) => handleUpdateMemberRole(member.manager_id, e.target.value)}
                              disabled={updatingPermissions}
                              className={`${INPUT} !w-auto !py-1.5 text-xs sm:text-sm`}
                            >
                              <option value="member">玩家</option>
                              <option value="Co-Commissioner">共同管理員</option>
                            </Dropdown>
                            {canRemoveMember && (
                              <button
                                onClick={() => handleDeleteMemberClick(member)}
                                disabled={updatingPermissions || deletingMember}
                                className="shrink-0 rounded-lg border border-red-400/40 bg-red-500/10 p-2 text-red-500 transition-colors hover:bg-red-500/20 disabled:opacity-50"
                                title="將成員移出聯盟"
                                aria-label="將成員移出聯盟"
                              >
                                <svg className="h-4 w-4 sm:h-5 sm:w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                </svg>
                              </button>
                            )}
                          </>
                        ) : (
                          <span className={`rounded-lg px-3 py-1.5 text-xs font-bold sm:text-sm ${isCommissioner ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-300'}`}>
                            {getRoleLabel(member.role)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>

          {updatingPermissions && <p className="mt-4 text-center text-sm text-cyan-600 dark:text-cyan-300">更新權限中…</p>}

          <div className="mt-6 flex justify-end">
            <button onClick={() => setShowPermissionsModal(false)} className={PRIMARY_BTN}>關閉</button>
          </div>
        </ModalShell>
      )}

      {/* 移轉隊伍 */}
      {showTransferModal && (
        <ModalShell
          title="移轉隊伍擁有權"
          subtitle={transferStep === 3 ? '已送出' : `步驟 ${transferStep} / 2`}
          tone="orange"
          zIndex="z-[70]"
          onClose={resetTransferModalState}
          disabled={validatingTransfer || submittingTransfer}
        >
          {transferStep === 1 && (
            <>
              <div className="mb-6 space-y-5">
                {transferRequests.length > 0 && (
                  <div data-testid="transfer-pending-list" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
                    <p className="mb-2 font-bold text-amber-900 dark:text-amber-100">等待對方回覆</p>
                    <ul className="space-y-2">
                      {transferRequests.map((r) => (
                        <li key={r.id} className="flex items-center justify-between gap-3 text-amber-900 dark:text-amber-100">
                          <span className="min-w-0 break-words">「{r.team_name}」→ {r.new_manager_name}（{new Date(r.expires_at).toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei' })} 前有效）</span>
                          <button onClick={() => handleCancelTransferRequest(r.id)} disabled={cancellingTransferId === r.id} className={`${GHOST_BTN} shrink-0 !px-3 !py-1 text-xs`}>
                            {cancellingTransferId === r.id ? '取消中…' : '取消'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div>
                  <label className="mb-2 block text-sm font-bold text-slate-800 dark:text-slate-100">原本的成員（要移轉的隊伍）</label>
                  <Dropdown value={transferOldManagerId} onChange={(e) => setTransferOldManagerId(e.target.value)} className={INPUT}>
                    <option value="">選擇成員…</option>
                    {members
                      .filter((m) => m.role !== 'Commissioner' && m.manager_id !== currentUserId)
                      .map((m) => (
                        <option key={m.manager_id} value={m.manager_id}>
                          {(m.nickname || m.managers?.name || m.manager_id)} ({m.manager_id})
                        </option>
                      ))}
                  </Dropdown>
                </div>

                <div>
                  <label className="mb-2 block text-sm font-bold text-slate-800 dark:text-slate-100">要接手的玩家</label>
                  <input type="text" value={transferNewManagerId} onChange={(e) => setTransferNewManagerId(e.target.value)} placeholder="對方的註冊信箱或使用者 ID" className={INPUT} />
                  <p data-testid="transfer-consent-hint" className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    送出後對方會收到通知，要登入並按「接受」才會真的移轉；在那之前隊伍不會有任何變動。
                  </p>
                </div>

                <div className="rounded-xl border border-red-300 bg-red-50 p-4 dark:border-red-500/30 dark:bg-red-500/10">
                  <h3 className="mb-2 font-bold text-red-700 dark:text-red-300">需要再次確認</h3>
                  <p className="mb-3 text-sm text-red-700/90 dark:text-red-200/90">請完整輸入下面這句英文才能繼續：</p>
                  <div className="mb-3 rounded-lg border border-red-300/60 bg-white p-3 dark:border-red-500/30 dark:bg-slate-900/50">
                    <code className="font-mono text-sm text-slate-900 dark:text-white">{transferWarningPhrase}</code>
                  </div>
                  <input type="text" value={transferConfirmText} onChange={(e) => setTransferConfirmText(e.target.value)} placeholder="輸入上面的句子" className={`${INPUT} font-mono`} />
                </div>

                {transferError && <Notice tone="error">{transferError}</Notice>}
              </div>

              <div className="flex gap-3">
                <button onClick={resetTransferModalState} disabled={validatingTransfer} className={`${GHOST_BTN} flex-1`}>取消</button>
                <button onClick={handleTransferStepOneConfirm} disabled={validatingTransfer} className={`${PRIMARY_BTN} flex-1`}>
                  {validatingTransfer ? '驗證中…' : '下一步'}
                </button>
              </div>
            </>
          )}

          {transferStep === 2 && (
            <>
              <div className="mb-6 space-y-5">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5">
                  <p className="mb-2 text-sm text-slate-600 dark:text-slate-300">請確認移轉對象：</p>
                  <div className="space-y-2 text-sm">
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-slate-500 dark:text-slate-400">原本的成員</span>
                      <span className="font-bold text-slate-900 dark:text-white">{transferPreview?.old_manager_name} ({transferPreview?.old_manager_id})</span>
                    </div>
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-slate-500 dark:text-slate-400">要接手的玩家</span>
                      <span className="font-bold text-slate-900 dark:text-white">{transferPreview?.new_manager_name} ({transferPreview?.new_manager_id})</span>
                    </div>
                  </div>
                </div>
                <Notice tone="info">按下「送出接手請求」後，{transferPreview?.new_manager_name} 會收到通知，登入後按「接受」才會移轉；7 天內沒回覆就失效。</Notice>
                {transferPreview?.pending_request && (
                  <Notice tone="warn">這支隊伍已經有一筆等 {transferPreview.pending_request.new_manager_name} 回覆的請求，送出新的會取消舊的那一筆。</Notice>
                )}
                {transferPreview?.can_direct && (
                  <Notice tone="warn">你是網站管理員，也可以不經對方同意直接移轉；請先確認對方知情。</Notice>
                )}
                {transferError && <Notice tone="error">{transferError}</Notice>}
              </div>

              <div className="flex flex-wrap gap-3">
                <button onClick={() => { setTransferStep(1); setTransferError(''); }} disabled={submittingTransfer} className={`${GHOST_BTN} flex-1`}>上一步</button>
                {transferPreview?.can_direct && (
                  <button data-testid="transfer-direct" onClick={() => handleConfirmTransferTeams('direct')} disabled={submittingTransfer} className={`${DANGER_BTN} flex-1`}>
                    {submittingTransfer ? '處理中…' : '直接移轉'}
                  </button>
                )}
                <button data-testid="transfer-request" onClick={() => handleConfirmTransferTeams('request')} disabled={submittingTransfer} className={`${PRIMARY_BTN} flex-1`}>
                  {submittingTransfer ? '送出中…' : '送出接手請求'}
                </button>
              </div>
            </>
          )}

          {transferStep === 3 && transferSent && (
            <>
              <div data-testid="transfer-sent" className="mb-6 space-y-4 text-sm text-slate-700 dark:text-slate-200">
                <p>已經請 <strong>{transferSent.new_manager_name}</strong> 接手「{transferSent.old_manager_name}」的隊伍。對方接受後才會移轉，你會收到通知。</p>
                {!transferSent.notified && <Notice tone="warn">站內通知沒有送出，請把下面的連結傳給對方。</Notice>}
                <div>
                  <p className="mb-1 text-xs text-slate-500 dark:text-slate-400">也可以把這個連結傳給對方（只有對方本人打得開）：</p>
                  <input readOnly value={`${typeof window !== 'undefined' ? window.location.origin : ''}${transferSent.link}`} onFocus={(e) => e.target.select()} className={`${INPUT} font-mono text-xs`} />
                </div>
              </div>
              <div className="flex gap-3">
                <button onClick={resetTransferModalState} className={`${PRIMARY_BTN} flex-1`}>完成</button>
              </div>
            </>
          )}
        </ModalShell>
      )}

      {/* 鎖定隊伍 */}
      {showFinalizedModal && (
        <ModalShell title="鎖定隊伍" tone="emerald" onClose={() => setShowFinalizedModal(false)}>
          <div className="mb-5 rounded-xl bg-emerald-500/10 p-4 text-sm text-emerald-900 dark:text-emerald-100">
            <p className="mb-2 font-medium">鎖定隊伍會做什麼？</p>
            <ul className="list-inside list-disc space-y-1 opacity-90">
              <li>鎖定所有隊伍，準備選秀</li>
              <li>隱藏「刪除聯盟」與「退出聯盟」按鈕</li>
              <li>成員人數必須是偶數</li>
              <li>需要時可以再解除鎖定</li>
            </ul>
          </div>

          <div className="mb-5 rounded-xl border border-slate-200 p-5 dark:border-white/10">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-lg font-bold text-slate-900 dark:text-white">鎖定隊伍</p>
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  目前 {members.length} 位成員 {members.length % 2 === 0 ? '✓' : '（需要偶數）'}
                </p>
              </div>
              <button
                onClick={() => handleUpdateFinalized(!isFinalized)}
                disabled={updatingFinalized}
                aria-label={isFinalized ? '解除鎖定' : '鎖定隊伍'}
                className={`relative inline-flex h-8 w-16 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${isFinalized ? 'bg-emerald-500' : 'bg-slate-400 dark:bg-slate-600'}`}
              >
                <span className={`inline-block h-6 w-6 transform rounded-full bg-white shadow-lg transition-transform ${isFinalized ? 'translate-x-9' : 'translate-x-1'}`} />
              </button>
            </div>
            {members.length % 2 !== 0 && (
              <Notice tone="warn" className="mt-4">成員人數需要是偶數才能鎖定隊伍。目前：<strong>{members.length}</strong></Notice>
            )}
          </div>

          {updatingFinalized && <p className="mb-4 text-center text-sm text-emerald-600 dark:text-emerald-300">更新狀態中…</p>}

          <div className="flex justify-end">
            <button onClick={() => setShowFinalizedModal(false)} className={PRIMARY_BTN}>關閉</button>
          </div>
        </ModalShell>
      )}

      {/* 刪除聯盟／退出聯盟 */}
      {showDeleteModal && (() => {
        const isCommissioner = currentUserRole === 'Commissioner';
        const confirmText = isCommissioner
          ? 'I agree to delete this league'
          : 'I agree to leave this league';
        const isValid = deleteConfirmText === confirmText;

        return (
          <ModalShell
            title={isCommissioner ? '刪除聯盟' : '退出聯盟'}
            subtitle="這個動作無法復原"
            tone="red"
            onClose={() => { setShowDeleteModal(false); setDeleteConfirmText(''); }}
            disabled={deleting}
          >
            <div className="mb-5 rounded-xl border border-red-300 bg-red-50 p-4 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-100">
              <h3 className="mb-2 font-bold">{isCommissioner ? '以下內容會被永久刪除：' : '你將會：'}</h3>
              <ul className="list-inside list-disc space-y-1.5 text-sm">
                {isCommissioner ? (
                  <>
                    <li>所有聯盟設定與資料</li>
                    <li>所有成員與他們的隊伍</li>
                    <li>所有賽程與紀錄</li>
                    <li>所有數據項目的權重</li>
                  </>
                ) : (
                  <>
                    <li>立刻被移出聯盟</li>
                    <li>無法再查看這個聯盟的資料</li>
                    <li>要重新被邀請才能再加入</li>
                  </>
                )}
              </ul>
            </div>

            <div className="mb-5">
              <label className="mb-2 block text-sm font-bold text-red-700 dark:text-red-300">請完整輸入下面這句英文來確認：</label>
              <div className="mb-3 rounded-lg border border-red-300/60 bg-white p-3 dark:border-red-500/30 dark:bg-slate-900/50">
                <code className="font-mono text-sm text-slate-900 dark:text-white">{confirmText}</code>
              </div>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="在這裡輸入…"
                className={`${INPUT} font-mono`}
                autoFocus
              />
              {deleteConfirmText && !isValid && <p className="mt-2 text-sm text-red-500">內容不一致</p>}
              {isValid && <p className="mt-2 text-sm text-emerald-600 dark:text-emerald-400">✓ 已確認</p>}
            </div>

            <div className="flex gap-3">
              <button onClick={() => { setShowDeleteModal(false); setDeleteConfirmText(''); }} disabled={deleting} className={`${GHOST_BTN} flex-1`}>取消</button>
              <button onClick={handleConfirmDelete} disabled={!isValid || deleting} className={`${DANGER_BTN} flex-1`}>
                {deleting ? (isCommissioner ? '刪除中…' : '退出中…') : (isCommissioner ? '刪除聯盟' : '退出聯盟')}
              </button>
            </div>
          </ModalShell>
        );
      })()}

      {/* 產生選秀順序確認 */}
      {showGenerateConfirmModal && (
        <ModalShell title="要產生選秀順序嗎？" subtitle="這個動作不容易復原" tone="amber" onClose={() => setShowGenerateConfirmModal(false)}>
          <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-5 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
            <p className="leading-relaxed">會隨機為所有隊伍安排選秀順位並準備好選秀看板，產生後選秀會在預定的時間開始。</p>
          </div>
          <div className="flex gap-3">
            <button onClick={() => setShowGenerateConfirmModal(false)} className={`${GHOST_BTN} flex-1`}>取消</button>
            <button onClick={handleGenerateDraftOrder} className={`${PRIMARY_BTN} flex-1`}>確定產生</button>
          </div>
        </ModalShell>
      )}

      {/* 移出成員確認 */}
      {showDeleteMemberModal && memberToDelete && (
        <ModalShell
          title="要移出這位成員嗎？"
          tone="red"
          zIndex="z-[60]"
          maxWidth="max-w-md"
          onClose={() => { setShowDeleteMemberModal(false); setMemberToDelete(null); }}
          disabled={deletingMember}
        >
          <div className="mb-5 rounded-xl border border-red-300 bg-red-50 p-4 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-100">
            <div className="mb-3">
              <p className="font-bold">{memberToDelete.nickname || memberToDelete.managers?.name}</p>
              <p className="text-sm opacity-70">{getRoleLabel(memberToDelete.role)}</p>
            </div>
            <p className="mb-1 text-sm font-medium">這個動作會：</p>
            <ul className="list-inside list-disc space-y-1 text-sm">
              {REMOVE_MEMBER_CONSEQUENCES.map((text) => <li key={text}>{text}</li>)}
            </ul>
          </div>
          <Notice tone="warn" className="mb-5"><strong>注意：</strong>{REMOVE_MEMBER_REINVITE_NOTE}</Notice>
          <div className="flex gap-3">
            <button onClick={() => { setShowDeleteMemberModal(false); setMemberToDelete(null); }} disabled={deletingMember} className={`${GHOST_BTN} flex-1`}>取消</button>
            <button onClick={handleConfirmDeleteMember} disabled={deletingMember} className={`${DANGER_BTN} flex-1`}>
              {deletingMember ? '移出中…' : '移出成員'}
            </button>
          </div>
        </ModalShell>
      )}
    </div>
  );
}

// ── 版面小元件 ─────────────────────────────────────────────

const DANGER_BTN =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-red-500 px-6 py-2.5 text-sm font-bold text-white shadow-lg shadow-red-500/20 transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-50';

const MODAL_TONES = {
  cyan: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300',
  orange: 'bg-orange-500/15 text-orange-600 dark:text-orange-300',
  emerald: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  red: 'bg-red-500/15 text-red-600 dark:text-red-300',
  amber: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
};

function ModalShell({ title, subtitle, tone = 'cyan', maxWidth = 'max-w-lg', zIndex = 'z-50', onClose, disabled = false, children }) {
  return (
    <div className={`fixed inset-0 ${zIndex} flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm`} role="dialog" aria-modal="true">
      <div className={`max-h-[90vh] w-full ${maxWidth} overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-white/10 dark:bg-slate-900 sm:p-6`}>
        <div className="mb-5 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={`h-10 w-1.5 rounded-full ${MODAL_TONES[tone].split(' ')[0].replace('/15', '')}`} />
            <div>
              <h2 className="text-xl font-black text-slate-900 dark:text-white sm:text-2xl">{title}</h2>
              {subtitle && <p className={`text-sm font-medium ${MODAL_TONES[tone].split(' ').slice(1).join(' ')}`}>{subtitle}</p>}
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={disabled}
            aria-label="關閉"
            className="shrink-0 rounded-full p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function SettingsCard({ title, wide = false, children }) {
  return (
    <section className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70 ${wide ? 'lg:col-span-2' : ''}`}>
      <header className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3.5 dark:border-white/10 sm:px-6">
        <span className="h-5 w-1.5 rounded-full bg-cyan-500" />
        <h2 className="text-base font-black text-slate-900 dark:text-white sm:text-lg">{title}</h2>
      </header>
      <div className="p-4 sm:p-6">{children}</div>
    </section>
  );
}

function InfoRow({ label, value }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-slate-100 py-3 last:border-0 dark:border-white/5">
      <span className="text-sm text-slate-500 dark:text-slate-400">{label}</span>
      <span className="text-right text-sm font-semibold text-slate-900 dark:text-white">{value}</span>
    </div>
  );
}

function StatTile({ label, value }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-white/10 dark:bg-white/5">
      <div className="mb-1 text-xs text-slate-500 dark:text-slate-400">{label}</div>
      <div className="font-semibold text-slate-900 dark:text-white">{value}</div>
    </div>
  );
}

function CategoryList({ categories, weights = {}, showWeight, emptyText, pitcher = false }) {
  if (!categories || categories.length === 0) {
    return <div className="py-8 text-center text-sm text-slate-500">{emptyText}</div>;
  }
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
      {categories.map((cat, index) => (
        <div key={index} className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 dark:border-white/10 dark:bg-white/5">
          <span className="text-sm font-medium text-slate-800 dark:text-slate-100"><StatName option={cat} pitcher={pitcher} /></span>
          {showWeight && (
            <span className="text-xs text-slate-500 dark:text-slate-400">權重 <span className="font-bold text-slate-900 dark:text-white">{weights?.[cat] ?? 'N/A'}</span></span>
          )}
        </div>
      ))}
    </div>
  );
}
