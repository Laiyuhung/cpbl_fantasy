'use client'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { playoffTieText } from '@/lib/shared/tieNoteText'
import { playoffConfigText } from '@/lib/shared/playoffConfigText'
import GuideHelpLink from '@/components/GuideHelpLink'

// 季後賽＋排名賽對戰圖（樹狀）：資料來自資料庫函式 playoff_plan（就算還沒開打也有完整賽程，種子沒定案時用即時排名預測）。
// 每個場次的兩邊：已確定 → 種子＋名稱；還沒確定 → 「G3 的勝者」「組內第 1 高種子」之類的來源說明。
// 場次之間用連線串起來：實線＝勝者晉級、虛線＝敗者降組。名字過長一律截斷（滑鼠移上去看全名）。

// 找出每個場次兩邊的來源場次（上一輪），用來畫連線與排版
function buildLinks(nodes) {
  const byKey = {}
  nodes.forEach((n) => { byKey[n.key] = n })
  const links = []
  nodes.forEach((n) => {
    if (n.round <= 1) return
    const slots = n.kind === 'bye' ? [n.a] : [n.a, n.b]
    slots.forEach((slot) => {
      if (!slot) return
      let from = null
      let type = 'W'
      const [t, k] = String(slot.ref || '').split(':')
      if ((t === 'W' || t === 'L') && byKey[k]) {
        from = byKey[k]
        type = t
      } else if (slot.sd != null) {
        const prev = nodes.find((p) => p.round === n.round - 1 && (p.a?.sd === slot.sd || (p.kind === 'match' && p.b?.sd === slot.sd)))
        if (prev) {
          from = prev
          type = prev.kind === 'bye' || prev.winner_sd === slot.sd ? 'W' : 'L'
        }
      }
      if (from) links.push({ from: from.key, to: n.key, type })
    })
  })
  return links
}

function BracketTree({ nodes, renderCard }) {
  const boxRef = useRef(null)
  const cardRefs = useRef({})
  const [paths, setPaths] = useState([])
  const [size, setSize] = useState({ w: 0, h: 0 })

  const links = useMemo(() => buildLinks(nodes), [nodes])

  // 每一欄依「來源場次在上一欄的平均位置」排序，連線才不會亂交叉
  const columns = useMemo(() => {
    const rounds = [...new Set(nodes.map((n) => n.round))].sort((a, b) => a - b)
    const cols = []
    const pos = {}
    rounds.forEach((r, ci) => {
      let list = nodes.filter((n) => n.round === r).map((n, i) => ({ n, i }))
      if (ci > 0) {
        list = list.map(({ n, i }) => {
          const src = links.filter((l) => l.to === n.key && pos[l.from] != null).map((l) => pos[l.from])
          return { n, i, w: src.length ? src.reduce((a, b) => a + b, 0) / src.length : i }
        })
        list.sort((x, y) => x.w - y.w || x.i - y.i)
      }
      list.forEach(({ n }, idx) => { pos[n.key] = idx })
      cols.push({ round: r, items: list.map((x) => x.n) })
    })
    return cols
  }, [nodes, links])

  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return undefined
    const calc = () => {
      const b = box.getBoundingClientRect()
      const out = []
      links.forEach((l, idx) => {
        const s = cardRefs.current[l.from]
        const t = cardRefs.current[l.to]
        if (!s || !t) return
        const sr = s.getBoundingClientRect()
        const tr = t.getBoundingClientRect()
        out.push({ id: idx, type: l.type, x1: sr.right - b.left, y1: sr.top + sr.height / 2 - b.top, x2: tr.left - b.left, y2: tr.top + tr.height / 2 - b.top })
      })
      setPaths(out)
      setSize({ w: box.scrollWidth, h: box.scrollHeight })
    }
    calc()
    const ro = new ResizeObserver(calc)
    ro.observe(box)
    return () => ro.disconnect()
  }, [links, columns])

  return (
    <div className="overflow-x-auto pb-2">
      <div ref={boxRef} className="relative flex min-w-max gap-14">
        <svg className="pointer-events-none absolute left-0 top-0" width={size.w} height={size.h} aria-hidden="true">
          {paths.map((p) => {
            const xm = p.x1 + (p.x2 - p.x1) / 2
            return (
              <path
                key={p.id}
                d={`M ${p.x1} ${p.y1} H ${xm} V ${p.y2} H ${p.x2}`}
                fill="none"
                strokeWidth="1.5"
                strokeLinejoin="round"
                stroke={p.type === 'W' ? '#06b6d4' : '#94a3b8'}
                strokeOpacity={p.type === 'W' ? 0.6 : 0.7}
                strokeDasharray={p.type === 'W' ? undefined : '4 3'}
              />
            )
          })}
        </svg>
        {columns.map((col) => (
          <div key={col.round} className="relative z-[1] flex w-60 shrink-0 flex-col">
            <div className="mb-3 text-center text-xs font-black tracking-widest text-slate-500 dark:text-slate-400">第 {col.round} 輪</div>
            <div className="flex flex-1 flex-col justify-around gap-4">
              {col.items.map((nd) => (
                <div key={nd.key} ref={(el) => { cardRefs.current[nd.key] = el }}>
                  {renderCard(nd)}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function PlayoffBracket({ plan, myManagerId, className = 'mt-10' }) {
  const nodes = useMemo(() => (Array.isArray(plan?.nodes) ? plan.nodes : []), [plan])
  const seeds = useMemo(() => (Array.isArray(plan?.seeds) ? plan.seeds : []), [plan])

  const gameNo = useMemo(() => {
    const map = {}
    let n = 0
    nodes.forEach((nd) => { if (nd.kind === 'match') map[nd.key] = ++n })
    return map
  }, [nodes])

  if (!plan?.enabled) return null

  const projected = !!plan.projected
  const seedInfo = (sd) => seeds[sd - 1] || null
  const nameOf = (sd) => seedInfo(sd)?.nickname || '—'
  const isMine = (sd) => !!myManagerId && String(seedInfo(sd)?.manager_id) === String(myManagerId)
  const truncated = (plan.finals || []).some((f) => f.truncated)

  // 還沒確定的那一邊：G3 勝＝第 3 場的勝者；重新排種時下一輪要等上一輪打完才知道誰對誰，所以列出所有可能的來源（G1/G2 勝）
  const refText = (slot) => {
    const [t, k] = String(slot?.ref || '').split(':')
    if (t === 'W') return `G${gameNo[k] ?? '?'} 勝`
    if (t === 'L') return `G${gameNo[k] ?? '?'} 敗`
    if (t === 'R') {
      const cands = Array.isArray(slot.cands) ? slot.cands : []
      const types = cands.map((c) => (c.sd != null ? 'S' : String(c.ref || '').split(':')[0]))
      const one = (c) => (c.sd != null ? `#${c.sd}` : `G${gameNo[String(c.ref).split(':')[1]] ?? '?'}`)
      if (cands.length && types.every((x) => x === 'W')) return `${cands.map(one).join('/')} 勝`
      if (cands.length && types.every((x) => x === 'L')) return `${cands.map(one).join('/')} 敗`
      if (cands.length) return cands.map((c) => (c.sd != null ? one(c) : `${one(c)} ${String(c.ref).startsWith('L') ? '敗' : '勝'}`)).join(' 或 ')
    }
    return '待定'
  }

  const seedChip = (sd) => (
    <span className="shrink-0 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-black text-slate-600 dark:bg-slate-700 dark:text-slate-200">#{sd}</span>
  )

  const side = (slot, score, isWinner, done) => {
    const known = slot?.sd != null
    const text = known ? nameOf(slot.sd) : refText(slot)
    return (
      <div className={`flex items-center gap-2 px-3 py-2 ${isWinner ? 'bg-cyan-500/10' : ''} ${known && isMine(slot.sd) ? 'ring-1 ring-inset ring-amber-400/60' : ''}`}>
        {known && seedChip(slot.sd)}
        <span
          title={text}
          className={`min-w-0 flex-1 truncate text-sm ${known ? (isWinner ? 'font-black text-cyan-700 dark:text-cyan-300' : (done ? 'font-bold text-slate-400 dark:text-slate-500' : 'font-bold text-slate-800 dark:text-slate-100')) : 'font-semibold italic text-slate-400 dark:text-slate-500'} ${known && projected ? 'italic' : ''}`}
        >
          {text}
        </span>
        {score !== undefined && score !== null && (
          <span className={`shrink-0 font-mono text-base font-black tabular-nums ${isWinner ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-600 dark:text-slate-300'}`}>
            {Number(score).toFixed(Number.isInteger(Number(score)) ? 0 : 1)}
          </span>
        )}
      </div>
    )
  }

  const renderCard = (nd) => {
    if (nd.kind === 'bye') {
      const text = nd.a?.sd != null ? nameOf(nd.a.sd) : refText(nd.a)
      return (
        <div className="overflow-hidden rounded-xl border border-dashed border-slate-300 bg-white/70 dark:border-white/10 dark:bg-slate-800/40">
          <div className="flex items-center gap-2 px-3 py-2">
            {nd.a?.sd != null && seedChip(nd.a.sd)}
            <span title={text} className="min-w-0 flex-1 truncate text-sm font-bold text-slate-500 dark:text-slate-400">{text}</span>
            <span className="shrink-0 text-[10px] font-black tracking-widest text-slate-400">輪空</span>
          </div>
        </div>
      )
    }
    const done = nd.winner_sd != null
    const aWin = done && nd.winner_sd === nd.a?.sd
    const bWin = done && nd.winner_sd === nd.b?.sd
    // 週還沒開始就不顯示 0 分；沒有週別資料（phase 為空）時維持有分數就顯示
    const showScore = nd.phase !== 'upcoming'
    const md = (s) => { const m = String(s || '').match(/^\d{4}-(\d{2})-(\d{2})/); return m ? `${Number(m[1])}/${Number(m[2])}` : '' }
    const phaseChip = {
      upcoming: ['未開始', 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'],
      live: ['進行中', 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'],
      ended: [done ? '已結束' : '結算中', 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'],
    }[nd.phase]
    return (
      <div data-testid="bracket-match" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-800/60">
        <div className={`flex items-center justify-between gap-2 border-b px-3 py-1 text-[10px] font-black tracking-wider ${nd.trk === 'P' ? 'border-cyan-100 bg-cyan-50 text-cyan-700 dark:border-cyan-400/10 dark:bg-cyan-500/10 dark:text-cyan-300' : 'border-slate-100 bg-slate-50 text-slate-500 dark:border-white/5 dark:bg-white/5 dark:text-slate-400'}`}>
          <span className="min-w-0 truncate" title={nd.label}>{nd.label}</span>
          <span className="shrink-0">G{gameNo[nd.key]}{nd.tiebreak || nd.tb_reason ? ' · 平手' : ''}</span>
        </div>
        {(nd.ws || phaseChip) && (
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-3 py-1 text-[10px] font-bold text-slate-400 dark:border-white/5 dark:text-slate-500">
            <span className="min-w-0 truncate">第 {nd.week} 週{nd.ws ? ` · ${md(nd.ws)}–${md(nd.we)}` : ''}</span>
            {phaseChip && <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-black ${phaseChip[1]}`}>{phaseChip[0]}</span>}
          </div>
        )}
        {side(nd.a, showScore ? nd.score_a : null, aWin, done)}
        <div className="border-t border-slate-100 dark:border-white/5" />
        {side(nd.b, showScore ? nd.score_b : null, bWin, done)}
        {nd.tb_reason && (
          <div data-testid="playoff-tie-reason" className="border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-semibold leading-snug text-amber-800 dark:border-amber-400/20 dark:bg-amber-500/10 dark:text-amber-200">
            平手判定：{playoffTieText(nd.tb_reason)}
          </div>
        )}
      </div>
    )
  }

  return (
    <section className={`${className} overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/60`} data-testid="playoff-bracket">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-4 dark:border-white/10 sm:px-6">
        <h2 className="text-xl font-black tracking-widest text-slate-900 dark:text-white">季後賽對戰圖</h2>
        <GuideHelpLink topic="playoffBracket" />
        <span className="rounded-full border border-sky-300/50 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-black tracking-widest text-sky-700 dark:text-sky-200">{plan.reseed ? '重新排種' : '固定種子'}</span>
        {projected && <span className="rounded-full border border-amber-300/60 bg-amber-500/10 px-2.5 py-0.5 text-[10px] font-black tracking-widest text-amber-700 dark:text-amber-300">預測種子（依即時戰績，例行賽結束後定案）</span>}
        <span title={plan.config || undefined} className="ml-auto text-xs font-bold text-slate-400">{playoffConfigText(plan.config)}</span>
      </div>

      {nodes.length === 0 ? (
        <div className="px-6 py-12 text-center text-sm text-slate-400">尚無季後賽賽程（聯盟人數不足或沒有季後賽週）。</div>
      ) : (
        <div className="p-4 sm:p-6">
          <BracketTree nodes={nodes} renderCard={renderCard} />
        </div>
      )}

      {truncated && (
        <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500 dark:border-white/10 dark:text-slate-400 sm:px-6">
          排名賽的週數不夠打完，沒打完的名次依例行賽排名決定。
        </div>
      )}
    </section>
  )
}
