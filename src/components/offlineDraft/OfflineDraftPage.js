'use client'
// 手動登錄選秀（離線登錄，#503／#511 P5）：/league/[leagueId]/draft 在手動登錄聯盟顯示這一頁。
//   管理員／共同管理員：開始登錄 → 依「第 r 輪、第幾順位」逐輪選球員（即時檢查規則）→ 儲存草稿 → 預覽並送出；也可以放棄草稿、調整順位。
//   一般成員：只看到登錄狀態、期限與完成幾隊（決定 5.5）；送出後所有成員都看得到逐輪的選秀結果。
// 逐輪顯示（offlineDraftRounds.js）：每一個順位一列，標示「輪-順位」（2-3＝第 2 輪第 3 個）、「第 n 順位」（overall）、是誰選、選了誰。
// 資料模型不變：草稿內容仍是每隊第 k 位球員（slot = k），「第 r 輪、某隊的順位」就是該隊的第 r 位；儲存、送出、放棄的請求形狀都沒有改。
// 規則與資料庫逐字相同（offlineDraftRules.js）；伺服器以資料庫的檢查為準，違規與版本衝突的內容原樣顯示。
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import PageLoader from '@/components/PageLoader'
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell'
import ConfirmDialog from '@/components/ConfirmDialog'
import DraftOrderEditor from '@/components/league/DraftOrderEditor'
import { notify } from '@/lib/client/notice'
import { getOfflineDraft, startOfflineDraft, saveOfflineDraft, submitOfflineDraft, discardOfflineDraft, getAvailablePlayers } from '@/lib/client/api/offlineDraft'
import { validateOfflineDraft } from '@/lib/shared/offlineDraftRules'
import { gridFromEntries, entriesFromGrid, sameEntries, ownerMap, teamSummaries, violationsByCell, searchPlayers } from '@/lib/shared/offlineDraftEditor'
import { buildRoundView, nextEmptyPick, firstRoundFromView, roundOrdersFromView, roundLabel, overallLabel, syntheticPicks } from '@/lib/shared/offlineDraftRounds'
import { manualDeadlineFromIso } from '@/lib/shared/manualDraftDeadline'
import DeadlineBanner from '@/components/offlineDraft/DeadlineBanner'

const CARD = 'rounded-2xl border border-beige-300/70 bg-beige-100 p-4 shadow-sm dark:border-white/10 dark:bg-slate-900/70 sm:p-6'
const BTN = 'inline-flex min-h-10 items-center justify-center rounded-xl px-4 py-2 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50'
const PRIMARY = `${BTN} bg-cyan-500 text-slate-950 hover:bg-cyan-400`
const GHOST = `${BTN} border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10`
const DANGER = `${BTN} border border-red-500/40 text-red-700 hover:bg-red-500/10 dark:text-red-300`
const MUTED = 'text-slate-600 dark:text-slate-300'
const PICK_GRID = 'grid gap-2 rounded-xl border p-3 sm:grid-cols-[8rem_minmax(0,11rem)_minmax(0,1fr)] sm:items-center sm:gap-3'

const deadlineText = (iso) => (iso ? `${manualDeadlineFromIso(iso)} 23:59` : '未設定')
const lc = (v) => String(v).toLowerCase()

function StatusSummary({ info }) {
  const stateText = info.state === 'submitted' ? '已送出' : info.state === 'draft' ? '登錄中' : '尚未開始'
  return (
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
      <div><dt className={MUTED}>登錄狀態</dt><dd className="font-bold text-slate-900 dark:text-white">{stateText}</dd></div>
      <div>
        <dt className={MUTED}>登錄期限</dt>
        <dd className="font-bold text-slate-900 dark:text-white">{deadlineText(info.deadline)}{info.overdue && info.state !== 'submitted' && <span className="ml-1 text-red-700 dark:text-red-400">（已逾期）</span>}</dd>
      </div>
      <div><dt className={MUTED}>每隊人數</dt><dd className="font-bold text-slate-900 dark:text-white">{info.rounds} 位</dd></div>
      <div><dt className={MUTED}>完成隊數</dt><dd className="font-bold text-slate-900 dark:text-white">{info.state === 'none' ? '—' : `${info.completedTeams ?? 0} / ${info.totalTeams}`}</dd></div>
    </dl>
  )
}

function PlayerPicker({ open, onClose, players, owners, members, onPick }) {
  const [term, setTerm] = useState('')
  useEffect(() => { if (open) setTerm('') }, [open])
  const nameOf = (id) => members.find((m) => m.managerId === id)?.nickname || '其他隊'
  const list = useMemo(() => searchPlayers(players, term, { owners }), [players, term, owners])
  return (
    <ModalShell isOpen={open} onClose={onClose} title="選擇球員" subtitle="可以用姓名或球隊搜尋；已登錄的球員會標示在哪一隊" maxWidth="max-w-lg">
      <input
        autoFocus
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder="搜尋姓名或球隊"
        aria-label="搜尋球員"
        className="mb-3 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-slate-800"
      />
      <ul className="max-h-[50vh] divide-y divide-slate-200 overflow-y-auto dark:divide-white/10">
        {list.map((p) => {
          const owner = owners.get(p.player_id)
          return (
            <li key={p.player_id}>
              <button
                type="button"
                disabled={Boolean(owner)}
                onClick={() => onPick(p.player_id)}
                className="flex min-h-10 w-full items-center justify-between gap-2 px-2 py-2 text-left text-sm hover:bg-cyan-500/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-white">{p.name}</span>
                  <span className={`text-xs ${MUTED}`}>{p.team || ''}</span>
                  {p.identity === 'foreigner' && <span title="外籍球員" className="rounded border border-cyan-500/40 px-1 text-[10px] font-bold text-cyan-800 dark:text-cyan-300">外籍</span>}
                </span>
                {owner && <span className={`text-xs ${MUTED}`}>已登錄在 {nameOf(owner)}</span>}
              </button>
            </li>
          )
        })}
        {list.length === 0 && <li className={`px-2 py-4 text-sm ${MUTED}`}>找不到符合的球員</li>}
      </ul>
    </ModalShell>
  )
}

// 各隊進度（依第 1 輪順位排列）：點隊伍會捲到該隊下一個還沒填的順位
function TeamProgress({ order, summaries, rounds, foreignLimit, onJump }) {
  return (
    <div className={CARD} data-testid="team-progress">
      <h2 className="mb-2 text-sm font-black text-slate-900 dark:text-white">各隊進度</h2>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {order.map((t, i) => {
          const sum = summaries[t.managerId] || { count: 0, foreign: 0 }
          const done = sum.count === rounds
          return (
            <li key={t.managerId}>
              <button
                type="button"
                onClick={() => onJump(t.managerId)}
                aria-label={`${t.nickname}：${sum.count}/${rounds} 位，跳到下一個空的順位`}
                className={`w-full rounded-xl border px-2 py-1.5 text-left text-xs transition-colors hover:bg-cyan-500/10 ${done ? 'border-emerald-600/50 bg-emerald-500/10' : 'border-slate-300 bg-white/60 dark:border-white/15 dark:bg-white/5'}`}
              >
                <span className="block truncate text-sm font-black text-slate-900 dark:text-white">{t.nickname}</span>
                <span className={`block ${MUTED}`}>1-{i + 1}</span>
                <span className={`block ${done ? 'font-bold text-emerald-800 dark:text-emerald-300' : MUTED}`}>人數 {sum.count}/{rounds}・外籍 {sum.foreign}{foreignLimit !== null && foreignLimit !== undefined ? `/${foreignLimit}` : ''}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function PlayerText({ p, player }) {
  if (!p.playerId) return <span className="text-slate-500 dark:text-slate-400">選擇球員</span>
  if (!player) return <span>這位球員目前不可選</span>
  return <span>{player.name}（{player.team || '—'}）{player.identity === 'foreigner' ? '・外籍' : ''}</span>
}

// 一個順位一列：幾之幾、總第幾順位、是誰選、選誰
function PickRow({ pick, sum, rounds, foreignLimit, player, errors, onOpen, onClear }) {
  const bad = errors.length > 0
  return (
    <li
      id={`pick-${pick.pickNumber}`}
      data-testid="pick-row"
      data-pick={pick.pickNumber}
      data-round={pick.round}
      className={`${PICK_GRID} ${bad ? 'border-red-500 bg-red-500/5' : 'border-beige-300 bg-white/60 dark:border-white/10 dark:bg-white/5'}`}
    >
      <div>
        <p data-testid="pick-round-label" className="text-sm font-black text-slate-900 dark:text-white">{roundLabel(pick)}</p>
        <p data-testid="pick-overall-label" className={`text-xs ${MUTED}`}>{overallLabel(pick)}</p>
      </div>
      <div className="min-w-0">
        <p data-testid="pick-team" className="truncate text-sm font-bold text-slate-900 dark:text-white">{pick.nickname}</p>
        <p className={`text-xs ${MUTED}`}>人數 {sum.count}/{rounds}・外籍 {sum.foreign}{foreignLimit !== null && foreignLimit !== undefined ? `/${foreignLimit}` : ''}</p>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`選擇球員：${pick.nickname} ${roundLabel(pick)}`}
          className={`min-h-10 min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-left text-sm ${bad ? 'border-red-500 text-red-700 dark:text-red-300' : 'border-slate-300 text-slate-800 dark:border-white/15 dark:text-slate-100'}`}
        >
          <span className="block truncate"><PlayerText p={pick} player={player} /></span>
        </button>
        {pick.playerId && <button type="button" aria-label={`清除 ${pick.nickname} 第 ${pick.round} 輪`} onClick={onClear} className={`${GHOST} shrink-0 px-3`}>清除</button>}
      </div>
      {bad && <p role="alert" className="text-xs font-semibold text-red-700 dark:text-red-300 sm:col-span-3">{errors.join('；')}</p>}
    </li>
  )
}

// 逐輪唯讀結果（已送出）：輪、順位、總順位、隊伍、球員
function RoundResults({ view, players }) {
  return (
    <div className="space-y-4" data-testid="round-results">
      {view.map((r) => (
        <section key={r.round} aria-labelledby={`result-round-${r.round}`} className={CARD}>
          <header className="mb-3 flex items-baseline justify-between gap-2">
            <h2 id={`result-round-${r.round}`} className="font-black text-slate-900 dark:text-white">第 {r.round} 輪</h2>
            <span className={`text-xs ${MUTED}`}>{r.size} 個順位</span>
          </header>
          <ol className="space-y-2">
            {r.picks.map((p) => {
              const pl = p.playerId ? players?.[p.playerId] : null
              return (
                <li key={p.pickNumber} data-testid="result-row" className={`${PICK_GRID} border-beige-300 bg-white/60 dark:border-white/10 dark:bg-white/5`}>
                  <div>
                    <p className="text-sm font-black text-slate-900 dark:text-white">{roundLabel(p)}</p>
                    <p className={`text-xs ${MUTED}`}>{overallLabel(p)}</p>
                  </div>
                  <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{p.nickname}</p>
                  <p className="min-w-0 truncate text-sm text-slate-800 dark:text-slate-100">{pl ? `${pl.name}（${pl.team || '—'}）${pl.identity === 'foreigner' ? '・外籍' : ''}` : '—'}</p>
                </li>
              )
            })}
          </ol>
        </section>
      ))}
    </div>
  )
}

export default function OfflineDraftPage({ leagueId }) {
  const [info, setInfo] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [players, setPlayers] = useState([])
  const [grid, setGrid] = useState({})
  const [saved, setSaved] = useState([])
  const [serverViolations, setServerViolations] = useState([])
  const [picking, setPicking] = useState(null) // { managerId, index }：index ＝ slot - 1
  const [busy, setBusy] = useState('')
  const [showPreview, setShowPreview] = useState(false)
  const [understood, setUnderstood] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [conflictNote, setConflictNote] = useState('')

  const members = useMemo(() => (info?.teams || []).map(({ managerId, nickname }) => ({ managerId, nickname })), [info])
  const playersById = useMemo(() => Object.fromEntries(players.map((p) => [p.player_id, p])), [players])

  // keepGrid：只更新籤表與狀態，不動畫面上的填寫（調整順位後用；填寫依「隊伍＋第幾位」保留，不受順位影響）
  const applyInfo = useCallback((data, { keepGrid = false } = {}) => {
    setInfo(data)
    if (!keepGrid && data?.isAdmin && data.state === 'draft') {
      const teamMembers = (data.teams || []).map(({ managerId, nickname }) => ({ managerId, nickname }))
      setGrid(gridFromEntries(data.entries, teamMembers, data.rounds))
      setSaved(data.entries || [])
      setServerViolations([])
    }
  }, [])

  const load = useCallback(async (opts) => {
    try {
      setLoadError('')
      applyInfo(await getOfflineDraft(leagueId), opts)
    } catch (e) {
      setLoadError(e.message || '讀取登錄狀態失敗')
    }
  }, [leagueId, applyInfo])

  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (!info?.isAdmin || info.state !== 'draft' || players.length > 0) return
    getAvailablePlayers().then((d) => setPlayers(d.players || [])).catch((e) => notify({ type: 'error', title: '讀取球員失敗', message: e.message }))
  }, [info, players.length])

  const entries = useMemo(() => entriesFromGrid(grid, members), [grid, members])
  const dirty = info?.state === 'draft' && !sameEntries(entries, saved)
  useEffect(() => {
    if (!dirty) return undefined
    const onBeforeUnload = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  // 逐輪視圖：籤表（draft_picks）＋目前畫面上的填寫。已送出時籤表自帶球員。籤表讀不到（不應發生）就用備用順位，並在畫面提醒。
  const noPicks = info?.state === 'draft' && info.isAdmin && !(info.picks?.length > 0)
  const pickList = useMemo(() => {
    if (!info) return []
    if (info.picks?.length > 0) return info.picks
    return noPicks ? syntheticPicks(members, info.rounds) : []
  }, [info, noPicks, members])
  const view = useMemo(() => buildRoundView({ picks: pickList, teams: members, entries: info?.state === 'draft' ? entries : [], rounds: info?.rounds }), [pickList, members, entries, info?.state, info?.rounds])
  const firstRound = useMemo(() => firstRoundFromView(view), [view])

  // 畫面上的即時檢查：球員資料還沒載入時不檢查可選與外籍（等資料庫判斷）
  const players4rules = useMemo(() => {
    const map = {}
    for (const e of entries) map[e.playerId] = playersById[e.playerId] ? { available: true, identity: playersById[e.playerId].identity } : (players.length > 0 ? null : { available: true, identity: 'local' })
    return map
  }, [entries, playersById, players.length])
  const limits = { foreignerActive: info?.foreignerActiveLimit ?? null, foreignerOnTeam: info?.foreignerOnTeamLimit ?? null }
  const localViolations = useMemo(() => (info?.state === 'draft' ? validateOfflineDraft({ rounds: info.rounds, members, entries, players: players4rules, limits, mode: 'draft' }) : []), [info, members, entries, players4rules, limits.foreignerActive, limits.foreignerOnTeam]) // eslint-disable-line react-hooks/exhaustive-deps
  const submitViolations = useMemo(() => (info?.state === 'draft' ? validateOfflineDraft({ rounds: info.rounds, members, entries, players: players4rules, limits, mode: 'submit' }) : []), [info, members, entries, players4rules, limits.foreignerActive, limits.foreignerOnTeam]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = violationsByCell(serverViolations.length > 0 && !dirty ? serverViolations : localViolations)
  const owners = useMemo(() => ownerMap(grid, members), [grid, members])
  const summaries = useMemo(() => teamSummaries(grid, members, playersById), [grid, members, playersById])
  const nameOf = useCallback((id) => members.find((m) => lc(m.managerId) === lc(id))?.nickname || '未知玩家', [members])

  // 頁面頂端彙整所有違規（每一條也會標在對應的順位列）
  const allMessages = useMemo(() => {
    const out = [...shown.other]
    for (const [id, msgs] of Object.entries(shown.teams)) msgs.forEach((m) => out.push(m))
    for (const [k, msgs] of Object.entries(shown.cells)) {
      const [id, slot] = k.split(':')
      msgs.forEach((m) => out.push(`${nameOf(id)} 第 ${slot} 輪：${m}`))
    }
    return out
  }, [shown, nameOf])

  const handleRpcError = async (e, fallbackTitle) => {
    const code = e?.data?.code
    if (code === 'VIOLATIONS') {
      setServerViolations(e.data.violations || [])
      notify({ type: 'error', title: fallbackTitle, message: e.message })
      return
    }
    if (code === 'REVISION_CONFLICT' || code === 'DRAFT_REPLACED') {
      setConflictNote(code === 'REVISION_CONFLICT'
        ? '其他管理員已經更新了草稿，已載入最新版本。你剛才沒有儲存的內容沒有保留，請重新確認。'
        : '這份草稿已被放棄或重新開始，已載入目前的狀態。')
      await load()
      return
    }
    notify({ type: 'error', title: fallbackTitle, message: e?.message })
  }

  const onStart = async () => {
    setBusy('start')
    try {
      await startOfflineDraft(leagueId)
      notify({ type: 'success', title: '已開始登錄' })
      await load()
    } catch (e) {
      notify({ type: 'error', title: '開始登錄失敗', message: e.message })
    } finally { setBusy('') }
  }

  const onSave = async () => {
    setBusy('save')
    setConflictNote('')
    try {
      const r = await saveOfflineDraft(leagueId, { draftId: info.draftId, revision: info.revision, entries })
      setInfo((prev) => ({ ...prev, revision: r.revision }))
      setSaved(entries)
      setServerViolations([])
      notify({ type: 'success', title: '草稿已儲存' })
    } catch (e) {
      await handleRpcError(e, '儲存失敗')
    } finally { setBusy('') }
  }

  const onSubmit = async () => {
    setBusy('submit')
    try {
      await submitOfflineDraft(leagueId, { draftId: info.draftId, revision: info.revision })
      setShowPreview(false)
      notify({ type: 'success', title: '選秀結果已送出' })
      await load()
    } catch (e) {
      setShowPreview(false)
      await handleRpcError(e, '送出失敗')
    } finally { setBusy(''); setUnderstood(false) }
  }

  const onDiscard = async () => {
    setBusy('discard')
    try {
      await discardOfflineDraft(leagueId, { draftId: info.draftId, revision: info.revision })
      setConfirmDiscard(false)
      notify({ type: 'success', title: '草稿已放棄' })
      await load()
    } catch (e) {
      setConfirmDiscard(false)
      await handleRpcError(e, '放棄草稿失敗')
    } finally { setBusy('') }
  }

  const setCell = (managerId, index, playerId) => setGrid((g) => ({ ...g, [managerId]: g[managerId].map((v, i) => (i === index ? playerId : v)) }))

  // 點「各隊進度」的隊伍：捲到該隊下一個空的順位並聚焦選擇按鈕
  const jumpToTeam = (managerId) => {
    const next = nextEmptyPick(view, managerId)
    if (!next) { notify({ type: 'success', title: `${nameOf(managerId)} 已經填滿` }); return }
    const el = document.getElementById(`pick-${next.pickNumber}`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.querySelector('button')?.focus({ preventScroll: true })
  }

  if (loadError) return <div className={`${CARD} mx-auto my-6 max-w-3xl text-sm text-red-700 dark:text-red-300`}>{loadError}</div>
  if (!info) return <PageLoader text="載入登錄狀態…" />

  const header = (
    <div className={CARD}>
      <DeadlineBanner info={info} className="mb-4" />
      <h1 className="mb-1 text-xl font-black text-slate-900 dark:text-white">手動登錄選秀</h1>
      <p className={`mb-4 text-sm ${MUTED}`}>這個聯盟的選秀在線下進行，由管理員把結果登錄到網站。送出後選秀就完成，陣容會直接建立。</p>
      <StatusSummary info={info} />
    </div>
  )

  if (info.state === 'submitted') {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        {header}
        <div className={CARD}>
          <p className="mb-3 text-sm text-slate-700 dark:text-slate-200">選秀結果已經登錄完成，以下是逐輪的選秀結果。</p>
          <Link href={`/league/${leagueId}/roster`} className={PRIMARY}>到陣容頁查看</Link>
        </div>
        {view.length > 0 && <RoundResults view={view} players={info.players} />}
      </div>
    )
  }

  if (!info.isAdmin) {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        {header}
        <div className={`${CARD} text-sm text-slate-700 dark:text-slate-200`}>
          {info.state === 'draft' ? '管理員正在登錄選秀結果，完成後會通知你。' : '管理員還沒有開始登錄選秀結果。'}
        </div>
      </div>
    )
  }

  if (info.state === 'none') {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        {header}
        <div className={CARD}>
          <p className="mb-3 text-sm text-slate-700 dark:text-slate-200">
            開始登錄前要先在聯盟設定鎖定隊伍名單。開始後會隨機產生第 1 輪順序（決定 Waiver 順位），隊伍數、名單配置與外籍上限會鎖定，直到送出或放棄草稿。
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} disabled={busy === 'start' || info.pastHardStop} onClick={onStart}>{busy === 'start' ? '處理中…' : '開始登錄'}</button>
            <Link href={`/league/${leagueId}/league_settings`} className={GHOST}>到聯盟設定</Link>
          </div>
        </div>
      </div>
    )
  }

  // ── 管理員、草稿中：逐輪編輯器 ──
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
      {header}
      {conflictNote && <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">{conflictNote}</div>}
      {noPicks && <div role="alert" data-testid="no-picks-note" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">找不到選秀順位（籤表是空的），目前先照隊伍順序顯示每一輪；請重新整理，或放棄草稿後重新開始登錄。</div>}
      <div className={`${CARD} flex flex-wrap items-center gap-2`}>
        <button type="button" className={PRIMARY} disabled={!dirty || localViolations.length > 0 || Boolean(busy)} onClick={onSave}>{busy === 'save' ? '儲存中…' : '儲存草稿'}</button>
        <button type="button" className={GHOST} disabled={dirty || Boolean(busy) || info.pastHardStop} onClick={() => setShowPreview(true)}>預覽並送出</button>
        <button type="button" className={DANGER} disabled={Boolean(busy)} onClick={() => setConfirmDiscard(true)}>放棄草稿</button>
        <span className={`text-xs ${MUTED}`}>
          {dirty ? (localViolations.length > 0 ? `有 ${localViolations.length} 個問題，修正後才能儲存` : '有尚未儲存的變更') : '已儲存'}
          ；依實際選秀的輪次與順位填寫，選秀紀錄才會與現實一致（2-3＝第 2 輪第 3 個順位）；第 1 輪的順位決定 Waiver 順位。不會自動儲存。
        </span>
      </div>
      {allMessages.length > 0 && (
        <div role="alert" data-testid="violation-summary" className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-800 dark:text-red-200">
          <p className="mb-1 font-bold">有 {allMessages.length} 個問題：</p>
          <ul className="list-disc pl-5">{allMessages.map((m, i) => <li key={`${i}-${m}`}>{m}</li>)}</ul>
        </div>
      )}

      {firstRound.length > 0 && !noPicks && (
        <div className={CARD} data-testid="offline-order-card">
          <p className={`mb-3 text-xs ${MUTED}`}>第 1 輪的順位決定選後的 Waiver 順位。調整順位不會影響已填的球員（填寫依隊伍與輪次保留），畫面上尚未儲存的填寫也會保留。</p>
          <DraftOrderEditor
            leagueId={leagueId}
            firstRound={firstRound}
            rounds={roundOrdersFromView(view)}
            orderType={info.draftOrderType}
            decided={Boolean(info.orderDecided)}
            canEdit={Boolean(info.isAdmin) && info.state === 'draft'}
            onSaved={() => load({ keepGrid: true })}
          />
        </div>
      )}

      <TeamProgress order={firstRound.map((t) => ({ managerId: t.manager_id, nickname: t.nickname }))} summaries={summaries} rounds={info.rounds} foreignLimit={limits.foreignerActive} onJump={jumpToTeam} />

      <div className="space-y-4" data-testid="round-list">
        {view.map((r) => (
          <section key={r.round} aria-labelledby={`round-${r.round}`} data-testid={`round-${r.round}`} className={CARD}>
            <header className="mb-3 flex items-baseline justify-between gap-2">
              <h2 id={`round-${r.round}`} className="font-black text-slate-900 dark:text-white">第 {r.round} 輪</h2>
              <span data-testid={`round-${r.round}-progress`} className={`text-xs ${MUTED}`}>完成 {r.filled}/{r.size}</span>
            </header>
            <ol className="space-y-2">
              {r.picks.map((p) => (
                <PickRow
                  key={p.pickNumber}
                  pick={p}
                  sum={summaries[p.managerId] || { count: 0, foreign: 0 }}
                  rounds={info.rounds}
                  foreignLimit={limits.foreignerActive}
                  player={p.playerId ? playersById[p.playerId] : null}
                  errors={shown.cells[`${lc(p.managerId)}:${p.slot}`] || []}
                  onOpen={() => setPicking({ managerId: p.managerId, index: p.slot - 1 })}
                  onClear={() => setCell(p.managerId, p.slot - 1, null)}
                />
              ))}
            </ol>
          </section>
        ))}
      </div>

      <PlayerPicker
        open={Boolean(picking)}
        onClose={() => setPicking(null)}
        players={players}
        owners={owners}
        members={members}
        onPick={(playerId) => { setCell(picking.managerId, picking.index, playerId); setPicking(null) }}
      />

      <ModalShell
        isOpen={showPreview}
        onClose={() => { if (busy !== 'submit') { setShowPreview(false); setUnderstood(false) } }}
        title="預覽並送出"
        subtitle="送出後選秀就完成，無法再修改"
        maxWidth="max-w-3xl"
        footer={(
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" className={MODAL_GHOST_BTN} disabled={busy === 'submit'} onClick={() => { setShowPreview(false); setUnderstood(false) }}>返回</button>
            <button type="button" className={MODAL_PRIMARY_BTN} disabled={!understood || submitViolations.length > 0 || busy === 'submit'} onClick={onSubmit}>{busy === 'submit' ? '送出中…' : '確認送出'}</button>
          </div>
        )}
      >
        {submitViolations.length > 0 ? (
          <div className="mb-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-200">
            <p className="mb-1 font-bold">還有 {submitViolations.length} 個問題，不能送出：</p>
            <ul className="list-disc pl-5">{submitViolations.map((v, i) => <li key={i}>{v.message}</li>)}</ul>
          </div>
        ) : (
          <p className="mb-3 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-200">每隊人數、外籍上限、重複球員都通過檢查。送出時伺服器會再檢查一次。</p>
        )}
        <h3 className="mb-1 font-bold text-slate-900 dark:text-white">逐輪選秀結果</h3>
        <div className="mb-4 space-y-3" data-testid="preview-rounds">
          {view.map((r) => (
            <div key={r.round}>
              <p className="mb-1 text-sm font-bold text-slate-900 dark:text-white">第 {r.round} 輪</p>
              <ol className="space-y-0.5 text-sm text-slate-700 dark:text-slate-200">
                {r.picks.map((p) => (
                  <li key={p.pickNumber} data-testid="preview-pick">
                    <span className={MUTED}>{roundLabel(p)}・{overallLabel(p)}・</span>
                    <span className="font-semibold">{p.nickname}</span>：{p.playerId ? (playersById[p.playerId]?.name || '這位球員目前不可選') : '（空）'}
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
        <h3 className="mb-1 font-bold text-slate-900 dark:text-white">各隊名單</h3>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {members.map((m) => (
            <div key={m.managerId}>
              <p className="mb-1 text-sm font-bold text-slate-900 dark:text-white">{m.nickname}</p>
              <ol className="list-decimal pl-5 text-sm text-slate-700 dark:text-slate-200">
                {(grid[m.managerId] || []).map((pid, i) => <li key={i}>{pid ? (playersById[pid]?.name || '這位球員目前不可選') : '（空）'}</li>)}
              </ol>
            </div>
          ))}
        </div>
        <label className="mt-4 flex min-h-10 items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-100">
          <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
          我了解送出後無法修改
        </label>
      </ModalShell>

      <ConfirmDialog open={confirmDiscard} title="放棄草稿" confirmText="確定放棄" tone="danger" busy={busy === 'discard'} onConfirm={onDiscard} onCancel={() => setConfirmDiscard(false)}>
        草稿內容與第 1 輪順序都會刪除，之後可以重新開始登錄，也可以再次解除鎖定隊伍名單。
      </ConfirmDialog>
    </div>
  )
}
