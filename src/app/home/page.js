'use client';

import { useState, useEffect, useRef } from 'react';
import { getMyManagerId } from '@/lib/client/currentUser';
import Link from 'next/link';

import CpblScheduleWidget from '@/components/CpblScheduleWidget';
import { AnnouncementBanner } from '@/components/AnnouncementBanner';
import { getHomeBootstrap, markOnboardingSeen } from '@/lib/client/api/leagueRead';
import OnboardingModal from '@/components/OnboardingModal';
import { onboardingPlan } from '@/lib/shared/onboarding';
import { getCreateLeagueDisabled } from '@/lib/client/systemSettingsClient';
import useCreateCutoff from '@/hooks/useCreateCutoff';
import { fetchManagerLeagues } from '@/lib/client/api/membership';
import { getRoleLabel, ROLE_BADGE_CLASSES } from '@/lib/shared/roles';
import { notify } from '@/lib/client/notice';
import ShareGameButton from '@/components/ShareGameButton';

// ── 聯盟狀態：顯示文字與配色 ─────────────────────────────
const STATUS_META = {
  'pre-draft': { label: '選秀前', dot: 'bg-amber-400', text: 'text-amber-700 dark:text-amber-300' },
  'drafting now': { label: '選秀中', dot: 'bg-amber-400 animate-pulse', text: 'text-amber-700 dark:text-amber-300' },
  'post-draft & pre-season': { label: '季前', dot: 'bg-sky-400', text: 'text-sky-700 dark:text-sky-300' },
  'pre-season': { label: '季前', dot: 'bg-sky-400', text: 'text-sky-700 dark:text-sky-300' },
  'in season': { label: '賽季中', dot: 'bg-emerald-400 animate-pulse', text: 'text-emerald-700 dark:text-emerald-300' },
  'playoffs': { label: '季後賽', dot: 'bg-cyan-400 animate-pulse', text: 'text-cyan-700 dark:text-cyan-300' },
  'post-season': { label: '季後賽', dot: 'bg-cyan-400 animate-pulse', text: 'text-cyan-700 dark:text-cyan-300' },
  'finished': { label: '已結束', dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400' },
};
const UNKNOWN_STATUS = { label: '未知', dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400' };
const ACTIVE_STATUSES = ['in season', 'playoffs', 'post-season', 'drafting now'];

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

const cardClass = 'bg-white border-slate-200 dark:bg-slate-900/70 dark:border-slate-800 border rounded-2xl';
const primaryButtonClass = 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-lg shadow-cyan-500/25';
const disabledButtonClass = 'bg-black/5 text-slate-400 cursor-not-allowed dark:bg-white/10 dark:text-white/40';

// 對戰結果：過去週次是「獲勝／落敗」，進行中是「領先／落後」
function getMatchupVerdict(matchup) {
  const diff = matchup.myScore - matchup.opponentScore;
  if (diff === 0) return { label: '平手', className: 'text-cyan-700 bg-cyan-50 dark:text-cyan-300 dark:bg-cyan-500/10' };
  if (matchup.isPastWeek) {
    return diff > 0
      ? { label: '獲勝', className: 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-500/10' }
      : { label: '落敗', className: 'text-slate-600 bg-slate-100 dark:text-slate-400 dark:bg-slate-800' };
  }
  return diff > 0
    ? { label: '領先', className: 'text-emerald-700 bg-emerald-50 dark:text-emerald-300 dark:bg-emerald-500/10' }
    : { label: '落後', className: 'text-amber-700 bg-amber-50 dark:text-amber-300 dark:bg-amber-500/10' };
}

function formatRecord(stats) {
  return stats ? `${stats.wins}-${stats.losses}-${stats.ties}` : '0-0-0';
}

// ── 小元件 ───────────────────────────────────────────────

function SectionHeading({ children, count }) {
  return (
    <h2 className="flex items-center gap-2.5 text-lg sm:text-xl font-black text-slate-900 dark:text-white tracking-wide">
      <span className="w-1.5 h-5 bg-cyan-500 rounded-full"></span>
      {children}
      {typeof count === 'number' && count > 0 && (
        <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-300">{count}</span>
      )}
    </h2>
  );
}

// 手機版（< sm）總戰績的字級：每個字約 0.6em 寬；三個標籤方塊各保留 58px，扣掉頁面與主視覺的左右邊距、
// 間隙與這格自己的內距後，剩下的寬度除以字數就是最大字級（最大 20px）。字數多或螢幕窄時字會縮小，
// 縮到放不下（< 360px 且 ≥ 6 個字）就改成獨立一整列（見 wideRecord），不省略數字、不裁切。
const RECORD_CHAR_EM = 0.6;
function recordFontStyle(text) {
  const chars = Math.max(String(text).length, 1);
  return { '--rf': `min(20px, calc((100vw - 286px) / ${(chars * RECORD_CHAR_EM).toFixed(1)}))` };
}

// 桌機（sm 以上）四等分的方塊裡，24px 最多放得下 7 個字元；更長（≥ 8，例如 1000-1000）才略縮字級，其餘維持原樣。
function recordSmClass(text) {
  const n = String(text).length;
  return n >= 9 ? 'sm:text-lg' : n >= 8 ? 'sm:text-xl' : 'sm:text-2xl';
}

function StatTile({ label, value, hint, hintOnMobile = false, valueClass = 'text-[20px]', smValueClass = 'sm:text-2xl', valueStyle, tileClass = '', wideOnTiny = false }) {
  return (
    <div className={`rounded-xl bg-white/60 border border-beige-300 px-[8px] py-[8px] text-center backdrop-blur sm:px-4 sm:py-3 sm:text-left dark:bg-white/5 dark:border-white/10 ${wideOnTiny ? 'max-[359px]:col-span-3 max-[359px]:flex max-[359px]:items-baseline max-[359px]:justify-between max-[359px]:px-3 max-[359px]:text-left' : ''} ${tileClass}`}>
      <div className="text-[10px] font-bold tracking-wider text-cyan-800/80 sm:text-[11px] dark:text-cyan-200/70">{label}</div>
      <div style={valueStyle} className={`mt-[4px] flex h-[20px] items-baseline justify-center sm:mt-1 sm:block sm:h-auto ${valueClass} font-black text-slate-900 dark:text-white tabular-nums leading-none whitespace-nowrap ${smValueClass} ${wideOnTiny ? 'max-[359px]:mt-0 max-[359px]:block max-[359px]:h-auto max-[359px]:text-[20px]' : ''}`}><span aria-hidden="true" className="text-[20px] sm:hidden">&#8203;</span>{value}</div>
      {hint && <div className={`mt-[2px] text-[10px] text-slate-500 sm:mt-1 sm:block sm:text-[11px] dark:text-white/50 ${hintOnMobile ? 'block max-[359px]:mt-0 max-[359px]:ml-2' : 'hidden'}`}>{hint}</div>}
    </div>
  );
}

// 計分板的一列：頭像 + 隊名 + 戰績 + 比分；leading 那列有亮條
function ScoreRow({ name, stats, score, leading, dimmed, isMe }) {
  return (
    <div className={`relative flex items-center gap-3 px-3 py-2.5 rounded-lg ${leading ? 'bg-cyan-50 dark:bg-cyan-500/10' : ''}`}>
      {leading && <span className="absolute left-0 top-2 bottom-2 w-1 rounded-full bg-cyan-500"></span>}
      <span className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-sm font-black ${isMe
        ? 'bg-gradient-to-br from-cyan-400 to-sky-600 text-white'
        : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-200'}`}>
        {(name || '?').charAt(0).toUpperCase()}
      </span>
      <div className="min-w-0 flex-1">
        <div className={`truncate text-sm sm:text-base font-bold ${dimmed ? 'text-slate-500 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
          {name}
          {isMe && <span className="ml-1.5 align-middle text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-700 dark:text-cyan-300">我</span>}
        </div>
        <div className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
          <span className="font-mono">{formatRecord(stats)}</span>
          {stats?.rank ? <span className="ml-2">第 {stats.rank} 名</span> : null}
        </div>
      </div>
      <span className={`shrink-0 text-2xl sm:text-3xl font-black tabular-nums ${dimmed ? 'text-slate-400 dark:text-slate-600' : 'text-slate-900 dark:text-white'}`}>
        {score}
      </span>
    </div>
  );
}

function LeagueCard({ league }) {
  const status = STATUS_META[league.status] || UNKNOWN_STATUS;
  const matchup = league.matchup;
  const verdict = matchup ? getMatchupVerdict(matchup) : null;
  const myLead = matchup ? matchup.myScore - matchup.opponentScore : 0;

  return (
    <Link
      href={`/league/${league.league_id}`}
      className={`group flex flex-col ${cardClass} overflow-hidden transition-all duration-300 hover:-translate-y-0.5 hover:border-cyan-500/60 dark:hover:border-cyan-500/50 hover:shadow-xl hover:shadow-cyan-500/10`}
    >
      {/* 標題列 */}
      <div className="flex items-center justify-between gap-3 px-4 sm:px-5 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="min-w-0">
          <h3 className="truncate text-base sm:text-lg font-black text-slate-900 group-hover:text-cyan-600 dark:text-white dark:group-hover:text-cyan-300 transition-colors">
            {league.league_name}
            {league.season_year && <span className="ml-2 align-middle text-xs font-bold text-slate-400 dark:text-slate-500">{league.season_year}</span>}
          </h3>
          {league.role && (
            <span className={`inline-block mt-0.5 text-[11px] font-bold px-1.5 py-px rounded border ${ROLE_BADGE_CLASSES[league.role] || ROLE_BADGE_CLASSES.member}`}>
              {getRoleLabel(league.role)}
            </span>
          )}
        </div>
        <span className={`shrink-0 flex items-center gap-1.5 text-xs font-bold ${status.text}`}>
          <span className={`w-2 h-2 rounded-full ${status.dot}`}></span>
          {status.label}
        </span>
      </div>

      {/* 內容 */}
      <div className="flex-1 px-2 sm:px-3 py-3">
        {league.status === 'pre-draft' ? (
          <div className="flex items-center gap-3 px-2 py-3">
            <span className="shrink-0 w-10 h-10 rounded-xl bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300 flex items-center justify-center">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            </span>
            <div>
              <div className="text-[11px] font-bold tracking-wider text-slate-500">選秀時間</div>
              <div className="text-base font-black text-slate-900 dark:text-white">
                {league.draft_time ? new Date(league.draft_time).toLocaleString('zh-TW', {
                  month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false
                }) : '尚未設定'}
              </div>
            </div>
          </div>
        ) : matchup ? (
          <div className="space-y-1">
            <ScoreRow name={league.nickname} stats={league.stats} score={matchup.myScore} leading={myLead > 0} dimmed={myLead < 0 && matchup.isPastWeek} isMe />
            <ScoreRow name={matchup.opponentName} stats={matchup.opponentStats} score={matchup.opponentScore} leading={myLead < 0} dimmed={myLead > 0 && matchup.isPastWeek} />
          </div>
        ) : (
          <div className="px-2 py-5 text-center text-sm text-slate-500">等待球季開始…</div>
        )}
      </div>

      {/* 底部 */}
      <div className="flex items-center justify-between px-4 sm:px-5 py-2.5 text-xs border-t border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/40">
        <span className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
          {matchup?.week ? <span>第 {matchup.week} 週</span> : <span>{league.nickname}</span>}
          {verdict && <span className={`font-bold px-2 py-0.5 rounded ${verdict.className}`}>{verdict.label}</span>}
        </span>
        <span className="flex items-center gap-1 font-bold text-cyan-600 dark:text-cyan-300 opacity-70 group-hover:opacity-100 transition-opacity">
          進入聯盟
          <svg className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
        </span>
      </div>
    </Link>
  );
}

function LinkCard({ href, title, subtitle, icon, external = true }) {
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="group flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors bg-slate-50 border-slate-200 hover:border-cyan-500/60 hover:bg-white dark:bg-slate-800/40 dark:border-slate-800 dark:hover:border-cyan-500/50 dark:hover:bg-slate-800/70"
    >
      <span className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center bg-cyan-500/10 text-cyan-600 dark:text-cyan-300">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-slate-900 dark:text-white">{title}</span>
        <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{subtitle}</span>
      </span>
      <svg className="shrink-0 w-4 h-4 text-slate-400 group-hover:text-cyan-500 transition-colors" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
      </svg>
    </a>
  );
}

// 點一下把文字複製到剪貼簿（例如聯絡信箱）：不開信件程式，手機與沒設定郵件軟體的電腦也能用
function CopyCard({ text, title, hint, icon }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // 不支援剪貼簿 API（舊瀏覽器、非 https）：用暫時的輸入框選取後複製
      try {
        const el = document.createElement('textarea');
        el.value = text;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        ok = document.execCommand('copy');
        document.body.removeChild(el);
      } catch { ok = false; }
    }
    if (ok) {
      notify({ type: 'success', title: '已複製信箱', message: text });
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    } else {
      notify({ type: 'error', title: '無法自動複製', message: `請手動複製：${text}` }, 8000);
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      data-testid="copy-card"
      title={`複製 ${text}`}
      className="group flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors bg-slate-50 border-slate-200 hover:border-cyan-500/60 hover:bg-white dark:bg-slate-800/40 dark:border-slate-800 dark:hover:border-cyan-500/50 dark:hover:bg-slate-800/70"
    >
      <span className="shrink-0 w-9 h-9 rounded-lg flex items-center justify-center bg-cyan-500/10 text-cyan-600 dark:text-cyan-300">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-slate-900 dark:text-white">{title}</span>
        <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{text}</span>
        <span className={`block text-[11px] ${copied ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-slate-400 dark:text-slate-500'}`}>{copied ? '已複製 ✓' : hint}</span>
      </span>
      <svg className={`shrink-0 w-4 h-4 transition-colors ${copied ? 'text-emerald-500' : 'text-slate-400 group-hover:text-cyan-500'}`} fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
        {copied
          ? <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          : <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />}
      </svg>
    </button>
  );
}

// 主視覺右側的棒球場內野線稿
function DiamondArt() {
  return (
    <svg className="pointer-events-none absolute -right-10 -bottom-16 hidden sm:block w-[340px] h-[340px] text-cyan-700/10 dark:text-cyan-300/10" viewBox="0 0 200 200" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M100 20 L180 100 L100 180 L20 100 Z" />
      <path d="M100 55 L145 100 L100 145 L55 100 Z" />
      <circle cx="100" cy="100" r="9" />
      <path d="M20 100 A113 113 0 0 1 180 100" />
      <rect x="94" y="14" width="12" height="12" transform="rotate(45 100 20)" />
      <rect x="174" y="94" width="12" height="12" transform="rotate(45 180 100)" />
      <rect x="14" y="94" width="12" height="12" transform="rotate(45 20 100)" />
    </svg>
  );
}

// ── 頁面 ─────────────────────────────────────────────────

export default function HomePage() {
  const [leagues, setLeagues] = useState([])
  const [loading, setLoading] = useState(true)
  const [isGuest, setIsGuest] = useState(false)
  const [userName, setUserName] = useState('')
  const [showWeekRule, setShowWeekRule] = useState(false)
  const [createLeagueDisabled, setCreateLeagueDisabled] = useState(false)
  const [announcements, setAnnouncements] = useState(null)
  const [scheduleDate, setScheduleDate] = useState(null)
  const [scheduleGames, setScheduleGames] = useState(null)
  const [onboardingSeen, setOnboardingSeen] = useState(null) // true／false／null（不知道：舊版 API、欄位還沒建）
  const [onboardingDismissed, setOnboardingDismissed] = useState(false) // 這次先關掉（沒按「開始使用」，下次還會出現）

  useEffect(() => {
    const loadLegacyHomeData = async () => {
      const userId = getMyManagerId() || null;

      if (!userId) {
        setIsGuest(true);
      } else {
        setIsGuest(false);
        const leaguesData = await fetchManagerLeagues(userId);
        setLeagues(leaguesData);
      }

      const disabled = await getCreateLeagueDisabled();
      setCreateLeagueDisabled(disabled);
      // Let AnnouncementBanner perform its own fetch in legacy mode.
      setAnnouncements(null);
      setScheduleDate(null);
      setScheduleGames(null);
    };

    const fetchHomeBootstrap = async () => {
      try {
        const data = await getHomeBootstrap();
        setIsGuest(Boolean(data.isGuest));
        setUserName(data.user?.name || '');
        setLeagues(data.leagues || []);
        setCreateLeagueDisabled(Boolean(data.createLeagueDisabled));
        setAnnouncements(data.announcements || []);
        setScheduleDate(data.scheduleDate || null);
        setScheduleGames(data.scheduleGames || []);
        setOnboardingSeen(typeof data.user?.onboarding_seen === 'boolean' ? data.user.onboarding_seen : null);
      } catch (error) {
        await loadLegacyHomeData();
      } finally {
        setLoading(false);
      }
    };

    fetchHomeBootstrap();
  }, []);

  const canCreateLeague = !createLeagueDisabled && !isGuest;

  // 第一次登入的新手引導：按「開始使用」或點進教學才記錄為看過；記錄失敗靜默重試一次，不擋使用
  const onboarding = onboardingPlan({ isGuest, onboardingSeen, leagueCount: leagues.length });
  const handleOnboardingSeen = () => {
    setOnboardingSeen(true);
    markOnboardingSeen().catch(() => markOnboardingSeen().catch(() => {}));
  };
  // 建立／續開截止後收掉「建立新聯盟」，過了最晚可選開始計分日再收掉「加入公開聯盟」（#507）
  const { hideCreate, hideJoin } = useCreateCutoff();

  // 主視覺的個人數據
  const activeCount = leagues.filter(l => ACTIVE_STATUSES.includes(l.status)).length;
  const ranks = leagues.map(l => l.stats?.rank).filter(Boolean);
  const bestRank = ranks.length ? Math.min(...ranks) : null;
  const totals = leagues.reduce((acc, l) => ({
    wins: acc.wins + (l.stats?.wins || 0),
    losses: acc.losses + (l.stats?.losses || 0),
    ties: acc.ties + (l.stats?.ties || 0),
  }), { wins: 0, losses: 0, ties: 0 });

  const recordText = `${totals.wins}-${totals.losses}`;
  const wideRecord = recordText.length >= 6; // 極窄螢幕（< 360px）放不下時，總戰績獨立一列

  const today = new Date();
  const todayLabel = `${today.getMonth() + 1}月${today.getDate()}日 週${WEEKDAYS[today.getDay()]}`;

  return (
    <div className="relative min-h-screen bg-slate-100 dark:bg-slate-950 transition-colors">
      {!loading && onboarding.show && !onboardingDismissed && (
        <OnboardingModal steps={onboarding.steps} joined={onboarding.joined} onSeen={handleOnboardingSeen} onDismiss={() => setOnboardingDismissed(true)} />
      )}
      {/* 背景格線 */}
      <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,#b39f7425_1px,transparent_1px),linear-gradient(to_bottom,#b39f7425_1px,transparent_1px)] dark:bg-[linear-gradient(to_right,#1e293b40_1px,transparent_1px),linear-gradient(to_bottom,#1e293b40_1px,transparent_1px)] bg-[size:40px_40px]"></div>

      <div className="relative max-w-[1500px] mx-auto px-[16px] sm:px-8 py-5 sm:py-8">
        {!loading && <AnnouncementBanner initialAnnouncements={announcements} />}

        {/* ── 主視覺：淺色模式是米色、深色模式是深色的「轉播面板」── */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-beige-200 via-beige-100 to-beige-50 border border-beige-300 shadow-xl shadow-amber-900/10 dark:from-slate-900 dark:via-slate-900 dark:to-cyan-950 dark:border-slate-800 dark:shadow-slate-900/20 mb-8">
          <div className="pointer-events-none absolute -top-24 -left-16 hidden sm:block w-80 h-80 rounded-full bg-cyan-400/10 dark:bg-cyan-500/20 blur-3xl"></div>
          <DiamondArt />

          <div className="relative p-[16px] sm:p-9">
            {loading ? (
              <div className="h-28 flex items-center">
                <div className="w-8 h-8 border-4 border-cyan-400 border-t-transparent rounded-full animate-spin"></div>
              </div>
            ) : isGuest ? (
              <div className="max-w-2xl">
                <p className="text-xs font-bold tracking-[0.2em] text-cyan-700 dark:text-cyan-300">CPBL FANTASY</p>
                <h1 className="mt-2 text-2xl sm:mt-3 sm:text-5xl font-black text-slate-900 dark:text-white leading-tight">
                  打造你的<span className="text-cyan-700 dark:text-cyan-300">中職夢幻球隊</span>
                </h1>
                <p className="mt-2 line-clamp-2 text-sm sm:mt-4 sm:line-clamp-none sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                  選秀、排陣容、交易、Waiver 競標，以中華職棒真實賽事數據計分，與好友一同征戰整個球季。
                </p>
                <div className="mt-4 grid grid-cols-2 gap-2 sm:mt-6 sm:flex sm:flex-wrap sm:gap-3">
                  <Link href="/register" className={`text-center font-bold py-2.5 px-4 sm:px-6 rounded-xl transition-all ${primaryButtonClass}`}>
                    免費註冊
                  </Link>
                  <Link href="/login" className="text-center font-bold py-2.5 px-4 sm:px-6 rounded-xl transition-all bg-white/60 hover:bg-white text-slate-800 border border-beige-300 dark:bg-white/10 dark:hover:bg-white/15 dark:text-white dark:border-white/15">
                    登入
                  </Link>
                </div>
                <ul className="mt-7 hidden flex-wrap gap-x-6 gap-y-2 text-sm sm:flex text-slate-600 dark:text-slate-300">
                  {['即時線上選秀', '每日排先發', '每週對戰計分', '聯盟自訂規則'].map(item => (
                    <li key={item} className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-cyan-700 dark:text-cyan-300" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 sm:gap-6">
                <div className="min-w-0">
                  <p className="text-xs font-bold tracking-[0.2em] text-cyan-700 dark:text-cyan-300">{todayLabel}</p>
                  <h1 className="mt-1 text-2xl sm:mt-2 sm:text-4xl font-black text-slate-900 dark:text-white truncate">
                    嗨，{userName || '玩家'}
                  </h1>
                  <p className="mt-1 truncate text-sm sm:mt-2 sm:whitespace-normal text-slate-600 dark:text-slate-300">
                    {leagues.length === 0
                      ? (hideJoin ? '你還沒有加入任何聯盟，本賽季已停止加入。' : '你還沒有加入任何聯盟。')
                      : activeCount > 0
                        ? `你有 ${activeCount} 個聯盟正在進行中，記得排好今天的先發。`
                        : '目前沒有進行中的聯盟，下個球季見。'}
                  </p>

                  {(!hideCreate || !hideJoin) && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 sm:mt-5 sm:gap-2.5">
                      {!hideCreate && (
                        <Link
                          href={canCreateLeague ? '/create_league' : '#'}
                          onClick={(e) => { if (!canCreateLeague) e.preventDefault(); }}
                          title={createLeagueDisabled ? '管理員目前暫停開放建立聯盟' : ''}
                          data-testid="home-create-league"
                          className={`flex min-h-10 shrink-0 items-center gap-2 font-bold py-2 px-4 rounded-xl text-sm transition-all sm:min-h-0 ${canCreateLeague ? primaryButtonClass : disabledButtonClass}`}
                        >
                          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v12m6-6H6" /></svg>
                          建立新聯盟
                        </Link>
                      )}
                      {!hideJoin && (
                        <Link href="/public_league" data-testid="home-join-public" className="flex min-h-10 shrink-0 items-center gap-2 font-bold py-2 px-3 rounded-xl text-xs sm:min-h-0 sm:py-2 sm:px-4 sm:text-sm transition-all bg-white/60 hover:bg-white text-slate-800 border border-beige-300 dark:bg-white/10 dark:hover:bg-white/15 dark:text-white dark:border-white/15">
                          加入公開聯盟
                        </Link>
                      )}
                    </div>
                  )}
                </div>

                <div className={`grid grid-cols-[repeat(3,minmax(0,1fr))_auto] ${wideRecord ? 'max-[359px]:grid-cols-3' : ''} gap-[8px] sm:grid-cols-4 sm:gap-3 lg:w-[520px] shrink-0`}>
                  <StatTile label="我的聯盟" value={leagues.length} />
                  <StatTile label="進行中" value={activeCount} />
                  <StatTile label="最佳名次" value={bestRank ? `第 ${bestRank}` : '—'} valueClass={bestRank >= 100 ? 'text-[12px]' : 'text-[16px]'} />
                  <StatTile label="總戰績" value={recordText} hint={totals.ties ? `${totals.ties} 和` : '勝-敗'} hintOnMobile={totals.ties > 0} valueClass="text-[length:var(--rf)]" valueStyle={recordFontStyle(recordText)} smValueClass={recordSmClass(recordText)} wideOnTiny={wideRecord} />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ── 主要內容 ── */}
        <div className="flex flex-col lg:flex-row lg:items-start gap-8">
          {/* 左：我的聯盟 */}
          <div className="flex-1 min-w-0">
            <div className="mb-4">
              <SectionHeading count={leagues.length}>我的聯盟</SectionHeading>
            </div>

            {loading ? (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {[0, 1].map(i => (
                  <div key={i} className={`${cardClass} h-44 animate-pulse`}></div>
                ))}
              </div>
            ) : leagues.length === 0 ? (
              <div className="text-center py-12 px-6 rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40">
                <div className="w-12 h-12 mx-auto mb-3 rounded-2xl bg-cyan-500/10 text-2xl flex items-center justify-center">⚾</div>
                <p className="text-slate-600 dark:text-slate-300 font-bold">
                  {isGuest ? '登入後就能看到你的聯盟' : '你還沒有加入任何聯盟'}
                </p>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {isGuest ? '聯盟對戰、名次和今日戰況都會顯示在這裡。' : (hideJoin ? '本賽季已停止建立與加入聯盟（最晚開始計分日已過），請等下個賽季開放。' : '請朋友把聯盟的邀請連結傳給你，或等下個球季自己開一個。')}
                </p>
                {isGuest && (
                  <Link href="/login" className={`inline-block mt-5 font-bold py-2 px-6 rounded-xl transition-all ${primaryButtonClass}`}>
                    前往登入
                  </Link>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {leagues.map((league) => (
                  <LeagueCard key={league.league_id} league={league} />
                ))}
              </div>
            )}
          </div>

          {/* 右：賽程與連結 */}
          <aside className="w-full lg:w-[360px] shrink-0 lg:sticky lg:top-6 space-y-6">
            <div>
              <div className="mb-4">
                <SectionHeading>中職賽程</SectionHeading>
              </div>
              <CpblScheduleWidget initialDate={scheduleDate} initialGames={scheduleGames} />

              <div className="mt-3">
                <button
                  onClick={() => setShowWeekRule(prev => !prev)}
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

            <div>
              <div className="mb-4">
                <SectionHeading>社群與支援</SectionHeading>
              </div>
              <div className="space-y-2">
                <LinkCard
                  href="https://discord.gg/7T5KPshXg"
                  title="Discord 群組"
                  subtitle="找人組聯盟、回報問題"
                  icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" /></svg>}
                />
                <LinkCard
                  href="https://portaly.cc/cpblfantasy"
                  title="贊助支持"
                  subtitle="portaly.cc/cpblfantasy"
                  icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" /></svg>}
                />
                <ShareGameButton variant="card" />
                <CopyCard
                  text="fantasycpbl@gmail.com"
                  title="意見回饋"
                  hint="點一下複製信箱"
                  icon={<svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>}
                />
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  )
}
