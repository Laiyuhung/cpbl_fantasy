'use client'
// 手動登錄選秀（離線登錄，#503／#511 P5）：/league/[leagueId]/draft 在手動登錄聯盟顯示這一頁。
//   管理員／共同管理員：開始登錄 → 逐隊逐格選球員（即時檢查規則）→ 儲存草稿 → 預覽並送出；也可以放棄草稿。
//   一般成員：只看到登錄狀態、期限與完成幾隊（決定 5.5）。
// 規則與資料庫逐字相同（offlineDraftRules.js）；伺服器以資料庫的檢查為準，違規與版本衝突的內容原樣顯示。
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import PageLoader from '@/components/PageLoader'
import ModalShell, { MODAL_PRIMARY_BTN, MODAL_GHOST_BTN } from '@/components/ModalShell'
import ConfirmDialog from '@/components/ConfirmDialog'
import { notify } from '@/lib/client/notice'
import { getOfflineDraft, startOfflineDraft, saveOfflineDraft, submitOfflineDraft, discardOfflineDraft, getAvailablePlayers } from '@/lib/client/api/offlineDraft'
import { validateOfflineDraft } from '@/lib/shared/offlineDraftRules'
import { gridFromEntries, entriesFromGrid, sameEntries, ownerMap, teamSummaries, violationsByCell, searchPlayers } from '@/lib/shared/offlineDraftEditor'
import { manualDeadlineFromIso } from '@/lib/shared/manualDraftDeadline'
import DeadlineBanner from '@/components/offlineDraft/DeadlineBanner'

const CARD = 'rounded-2xl border border-beige-300/70 bg-beige-100 p-4 shadow-sm dark:border-white/10 dark:bg-slate-900/70 sm:p-6'
const BTN = 'inline-flex min-h-10 items-center justify-center rounded-xl px-4 py-2 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-50'
const PRIMARY = `${BTN} bg-cyan-500 text-slate-950 hover:bg-cyan-400`
const GHOST = `${BTN} border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-white/5 dark:text-slate-200 dark:hover:bg-white/10`
const DANGER = `${BTN} border border-red-500/40 text-red-700 hover:bg-red-500/10 dark:text-red-300`

const deadlineText = (iso) => (iso ? `${manualDeadlineFromIso(iso)} 23:59` : '未設定')

function StatusSummary({ info }) {
  const stateText = info.state === 'submitted' ? '已送出' : info.state === 'draft' ? '登錄中' : '尚未開始'
  return (
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
      <div><dt className="text-slate-500 dark:text-slate-400">登錄狀態</dt><dd className="font-bold text-slate-900 dark:text-white">{stateText}</dd></div>
      <div>
        <dt className="text-slate-500 dark:text-slate-400">登錄期限</dt>
        <dd className="font-bold text-slate-900 dark:text-white">{deadlineText(info.deadline)}{info.overdue && info.state !== 'submitted' && <span className="ml-1 text-red-600 dark:text-red-400">（已逾期）</span>}</dd>
      </div>
      <div><dt className="text-slate-500 dark:text-slate-400">每隊人數</dt><dd className="font-bold text-slate-900 dark:text-white">{info.rounds} 位</dd></div>
      <div><dt className="text-slate-500 dark:text-slate-400">完成隊數</dt><dd className="font-bold text-slate-900 dark:text-white">{info.state === 'none' ? '—' : `${info.completedTeams ?? 0} / ${info.totalTeams}`}</dd></div>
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
                  <span className="text-xs text-slate-500 dark:text-slate-400">{p.team || ''}</span>
                  {p.identity === 'foreigner' && <span title="外籍球員" className="rounded border border-cyan-500/40 px-1 text-[10px] font-bold text-cyan-700 dark:text-cyan-300">外籍</span>}
                </span>
                {owner && <span className="text-xs text-slate-500 dark:text-slate-400">已登錄在 {nameOf(owner)}</span>}
              </button>
            </li>
          )
        })}
        {list.length === 0 && <li className="px-2 py-4 text-sm text-slate-500">找不到符合的球員</li>}
      </ul>
    </ModalShell>
  )
}

export default function OfflineDraftPage({ leagueId }) {
  const [info, setInfo] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [players, setPlayers] = useState([])
  const [grid, setGrid] = useState({})
  const [saved, setSaved] = useState([])
  const [serverViolations, setServerViolations] = useState([])
  const [picking, setPicking] = useState(null) // { managerId, index }
  const [busy, setBusy] = useState('')
  const [showPreview, setShowPreview] = useState(false)
  const [understood, setUnderstood] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [conflictNote, setConflictNote] = useState('')

  const members = useMemo(() => (info?.teams || []).map(({ managerId, nickname }) => ({ managerId, nickname })), [info])
  const playersById = useMemo(() => Object.fromEntries(players.map((p) => [p.player_id, p])), [players])

  const applyInfo = useCallback((data) => {
    setInfo(data)
    if (data?.isAdmin && data.state === 'draft') {
      const teamMembers = (data.teams || []).map(({ managerId, nickname }) => ({ managerId, nickname }))
      setGrid(gridFromEntries(data.entries, teamMembers, data.rounds))
      setSaved(data.entries || [])
      setServerViolations([])
    }
  }, [])

  const load = useCallback(async () => {
    try {
      setLoadError('')
      applyInfo(await getOfflineDraft(leagueId))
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

  if (loadError) return <div className={`${CARD} mx-auto my-6 max-w-3xl text-sm text-red-700 dark:text-red-300`}>{loadError}</div>
  if (!info) return <PageLoader text="載入登錄狀態…" />

  const header = (
    <div className={CARD}>
      <DeadlineBanner info={info} className="mb-4" />
      <h1 className="mb-1 text-xl font-black text-slate-900 dark:text-white">手動登錄選秀</h1>
      <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">這個聯盟的選秀在線下進行，由管理員把結果登錄到網站。送出後選秀就完成，陣容會直接建立。</p>
      <StatusSummary info={info} />
      {info.pastHardStop && info.state === 'draft' && <p className="mt-3 text-sm font-bold text-red-700 dark:text-red-300">已經到了開始計分日的前 1 天，不能再送出登錄，請聯絡網站管理員。</p>}
    </div>
  )

  if (info.state === 'submitted') {
    return (
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        {header}
        <div className={CARD}>
          <p className="mb-3 text-sm text-slate-700 dark:text-slate-200">選秀結果已經登錄完成。</p>
          <Link href={`/league/${leagueId}/roster`} className={PRIMARY}>到陣容頁查看</Link>
        </div>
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
            <button type="button" className={PRIMARY} disabled={busy === 'start'} onClick={onStart}>{busy === 'start' ? '處理中…' : '開始登錄'}</button>
            <Link href={`/league/${leagueId}/league_settings`} className={GHOST}>到聯盟設定</Link>
          </div>
        </div>
      </div>
    )
  }

  // ── 管理員、草稿中：編輯器 ──
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      {header}
      {conflictNote && <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">{conflictNote}</div>}
      <div className={`${CARD} flex flex-wrap items-center gap-2`}>
        <button type="button" className={PRIMARY} disabled={!dirty || localViolations.length > 0 || Boolean(busy)} onClick={onSave}>{busy === 'save' ? '儲存中…' : '儲存草稿'}</button>
        <button type="button" className={GHOST} disabled={dirty || Boolean(busy) || info.pastHardStop} onClick={() => setShowPreview(true)}>預覽並送出</button>
        <button type="button" className={DANGER} disabled={Boolean(busy)} onClick={() => setConfirmDiscard(true)}>放棄草稿</button>
        <span className="text-xs text-slate-500 dark:text-slate-400">
          {dirty ? (localViolations.length > 0 ? `有 ${localViolations.length} 個問題，修正後才能儲存` : '有尚未儲存的變更') : '已儲存'}
          ；第幾位＝第幾輪，只知道最後名單也可以任意排列。不會自動儲存。
        </span>
      </div>
      {shown.other.length > 0 && <ul className="text-sm text-red-700 dark:text-red-300">{shown.other.map((m) => <li key={m}>{m}</li>)}</ul>}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {members.map((m) => {
          const sum = summaries[m.managerId] || { count: 0, foreign: 0 }
          return (
            <section key={m.managerId} className={CARD} aria-label={m.nickname}>
              <header className="mb-2 flex items-baseline justify-between gap-2">
                <h2 className="font-black text-slate-900 dark:text-white">{m.nickname}</h2>
                <span className="text-xs text-slate-600 dark:text-slate-300">人數 {sum.count}/{info.rounds}・外籍 {sum.foreign}{limits.foreignerActive !== null ? `/${limits.foreignerActive}` : ''}</span>
              </header>
              {(shown.teams[m.managerId] || []).map((msg) => <p key={msg} className="mb-1 text-xs font-semibold text-red-700 dark:text-red-300">{msg}</p>)}
              <ol className="space-y-1">
                {(grid[m.managerId] || []).map((playerId, i) => {
                  const p = playerId ? playersById[playerId] : null
                  const errs = shown.cells[`${m.managerId}:${i + 1}`] || []
                  return (
                    <li key={i} className="flex items-center gap-2">
                      <span className="w-12 shrink-0 text-xs text-slate-500 dark:text-slate-400">第 {i + 1} 位</span>
                      <button
                        type="button"
                        onClick={() => setPicking({ managerId: m.managerId, index: i })}
                        className={`min-h-10 flex-1 rounded-lg border px-2 py-1.5 text-left text-sm ${errs.length ? 'border-red-500 text-red-700 dark:text-red-300' : 'border-slate-300 text-slate-800 dark:border-white/15 dark:text-slate-100'}`}
                      >
                        {playerId ? (p ? `${p.name}（${p.team || '—'}）${p.identity === 'foreigner' ? '・外籍' : ''}` : '這位球員目前不可選') : <span className="text-slate-400">選擇球員</span>}
                      </button>
                      {playerId && <button type="button" aria-label={`清除第 ${i + 1} 位`} onClick={() => setCell(m.managerId, i, null)} className={`${GHOST} px-3`}>清除</button>}
                      {errs.length > 0 && <span className="sr-only">{errs.join('；')}</span>}
                    </li>
                  )
                })}
              </ol>
              {Object.entries(shown.cells).filter(([k]) => k.startsWith(`${m.managerId}:`)).map(([k, msgs]) => (
                <p key={k} className="mt-1 text-xs text-red-700 dark:text-red-300">第 {k.split(':')[1]} 位：{msgs.join('；')}</p>
              ))}
            </section>
          )
        })}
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {members.map((m) => (
            <div key={m.managerId}>
              <h3 className="mb-1 font-bold text-slate-900 dark:text-white">{m.nickname}</h3>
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
