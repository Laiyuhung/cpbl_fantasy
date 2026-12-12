'use client'
// 交易提案的「數據比較」步驟：把雙方要交換的球員，依選到的數據區間（今天、近 7 天、球季…）並排列出，
// 每一邊有合計，最後一列是「收到 − 給出」的差異（對你有利的綠色、不利的紅色）。只讀、不會寫入任何資料。
import Dropdown from '@/components/Dropdown'
import { useEffect, useMemo, useRef, useState } from 'react'
import { extractStatAbbr, formatStatDisplayValue } from '@/lib/shared/statDisplayFormat'
import PlayerAvatar from '@/components/PlayerAvatar'
import { errMsg } from '@/lib/client/clientError'

// 球員欄：跟球員頁外層一樣——頭像＋球員名＋球隊簡稱＋守位＋狀態徽章（NA／DR／NR、洋將 F）
const TEAM_ABBR = { 統一獅: 'UL', 富邦悍將: 'FG', 樂天桃猿: 'RM', 中信兄弟: 'B', 味全龍: 'W', 台鋼雄鷹: 'TSG' }
const TEAM_TONE = {
  統一獅: 'text-orange-500 dark:text-orange-400',
  富邦悍將: 'text-blue-600 dark:text-blue-400',
  台鋼雄鷹: 'text-green-600 dark:text-green-400',
  味全龍: 'text-red-600 dark:text-red-400',
  樂天桃猿: 'text-rose-600 dark:text-rose-400',
  中信兄弟: 'text-yellow-600 dark:text-yellow-500',
}
function PlayerCell({ p }) {
  const status = String(p.real_life_status || '').toUpperCase()
  const tag = status === 'MINOR' ? ['NA', 'border-yellow-500/30 bg-yellow-500/15 text-yellow-700 dark:text-yellow-300']
    : status === 'DEREGISTERED' ? ['DR', 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300']
    : status === 'UNREGISTERED' ? ['NR', 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300'] : null
  const pos = p.position_list || p.position
  return (
    <div className="flex items-center gap-2.5">
      <PlayerAvatar player={p} size="h-9 w-9" textSize="text-sm" />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="whitespace-nowrap text-sm font-bold text-slate-900 dark:text-slate-100">{p.name || '未知球員'}</span>
          {p.team && <span className={`text-[11px] font-bold ${TEAM_TONE[p.team] || 'text-slate-500'}`}>{TEAM_ABBR[p.team] || p.team}</span>}
          {pos && <span className="text-[11px] text-slate-500 dark:text-slate-400">{pos}</span>}
        </div>
        {(tag || (p.identity && p.identity !== 'local')) && (
          <div className="mt-0.5 flex items-center gap-1">
            {tag && <span className={`rounded border px-1.5 py-0 text-[10px] font-bold ${tag[1]}`}>{tag[0]}</span>}
            {p.identity && p.identity !== 'local' && <span className="flex h-4 w-4 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/15 text-[10px] font-bold text-cyan-700 dark:text-cyan-300" title="洋將">F</span>}
          </div>
        )}
      </div>
    </div>
  )
}

export const TRADE_COMPARE_WINDOWS = [
  ['2027 Season', '2027 球季'],
  ['2027 Spring Training', '2027 春訓'],
  ['2026 Season', '2026 球季'],
  ['Last 30 Days', '近 30 天'],
  ['Last 14 Days', '近 14 天'],
  ['Last 7 Days', '近 7 天'],
  ['Yesterday', '昨天'],
  ['Today', '今天'],
]

// 越低越好的項目（差異的顏色要反過來）
const LOWER_BETTER = new Set(['K', 'CS', 'GIDP', 'ERA', 'WHIP', 'BB/9', 'H/9', 'L', 'BB', 'H', 'ER', 'RA', 'HR', 'OBPA', 'HBP', 'IBB', 'RL', 'HLD_NONE'])
const BATTER_LOWER = new Set(['K', 'CS', 'GIDP'])
const PITCHER_LOWER = new Set(['ERA', 'WHIP', 'BB/9', 'H/9', 'L', 'BB', 'H', 'ER', 'RA', 'HR', 'OBPA', 'HBP', 'IBB', 'RL'])

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const hasPlayed = (row) => !!row && ['gp', 'ab', 'pa', 'app', 'out', 'tbf'].some((k) => num(row[k]) > 0)

// 合計：計次型的直接加；比率型要用組成項目重新算（不能把 AVG 相加）
function totalFor(rows, isBatter) {
  const played = rows.filter(hasPlayed)
  const sum = (k) => played.reduce((a, r) => a + num(r[k]), 0)
  const t = {}
  if (isBatter) {
    ;['gp', 'ab', 'r', 'h', 'hr', 'rbi', 'sb', 'cs', 'k', 'bb', 'hbp', 'sf', 'sh', 'gidp', '1b', '2b', '3b', 'tb', 'xbh', 'pa', 'cyc', 'fp'].forEach((k) => { t[k] = sum(k) })
    const obpDen = t.ab + t.bb + t.hbp + t.sf
    t.avg = t.ab > 0 ? t.h / t.ab : null
    t.obp = obpDen > 0 ? (t.h + t.bb + t.hbp) / obpDen : null
    t.slg = t.ab > 0 ? t.tb / t.ab : null
    t.ops = t.obp !== null && t.slg !== null ? t.obp + t.slg : null
  } else {
    ;['app', 'gs', 'w', 'l', 'sv', 'hld', 'sv+hld', 'k', 'bb', 'h', 'hr', 'er', 'ra', 'ibb', 'hbp', 'qs', 'cg', 'sho', 'nh', 'pg', 'rw', 'rl', 'rapp', 'tbf', 'pc', 'out', 'fp'].forEach((k) => { t[k] = sum(k) })
    const ip = t.out / 3
    t.ip = t.out > 0 ? Math.floor(t.out / 3) + (t.out % 3) / 10 : 0 // 9.1 = 9 又 1/3 局
    // 0 局：有失分／被上壘就是無限大（INF），什麼都沒有就是沒有資料（-）；BB 為 0 時 K/BB 也是 INF（跟全站一致）
    t.era = ip > 0 ? (t.er * 9) / ip : (t.er > 0 ? 'INF' : null)
    t.whip = ip > 0 ? (t.bb + t.h) / ip : (t.bb + t.h > 0 ? 'INF' : null)
    t['k/9'] = ip > 0 ? (t.k * 9) / ip : null
    t['bb/9'] = ip > 0 ? (t.bb * 9) / ip : null
    t['h/9'] = ip > 0 ? (t.h * 9) / ip : null
    t['k/bb'] = t.bb > 0 ? t.k / t.bb : (t.k > 0 ? 'INF' : null)
    t['win%'] = t.w + t.l > 0 ? t.w / (t.w + t.l) : null
    t.obpa = t.tbf > 0 ? (t.h + t.bb + t.hbp) / t.tbf : null
  }
  return t
}

const keyOf = (cat) => extractStatAbbr(cat).toLowerCase()

export default function TradeStatsCompare({ leagueId, myNick, theirNick, myPlayers, theirPlayers }) {
  const [win, setWin] = useState('2027 Season')
  const [cats, setCats] = useState({ batter: [], pitcher: [], fp: false })
  const [data, setData] = useState({}) // { [window]: { bat: Map, pit: Map } }
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const inflight = useRef({})

  // 聯盟的計分項目（決定要顯示哪些欄）
  useEffect(() => {
    let off = false
    fetch(`/api/league-settings?league_id=${encodeURIComponent(leagueId)}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        if (off || !j?.data) return
        setCats({
          batter: j.data.batter_stat_categories || [],
          pitcher: j.data.pitcher_stat_categories || [],
          fp: j.data.scoring_type === 'Head-to-Head Fantasy Points',
        })
      })
      .catch(() => {})
    return () => { off = true }
  }, [leagueId])

  // 取目前區間的數據（每個區間只抓一次；伺服器端本來就有快取）
  useEffect(() => {
    if (data[win] || inflight.current[win]) return
    inflight.current[win] = true
    setLoading(true); setErr('')
    const q = `time_window=${encodeURIComponent(win)}&league_id=${encodeURIComponent(leagueId)}`
    Promise.all([
      fetch(`/api/playerStats/batting-summary?${q}`).then((r) => r.json()),
      fetch(`/api/playerStats/pitching-summary?${q}`).then((r) => r.json()),
    ]).then(([b, p]) => {
      if (!b?.success || !p?.success) throw new Error(b?.error || p?.error || '讀取數據失敗')
      const toMap = (rows) => new Map((rows || []).map((r) => [String(r.player_id), r]))
      setData((d) => ({ ...d, [win]: { bat: toMap(b.stats), pit: toMap(p.stats) } }))
    }).catch((e) => setErr(errMsg(e, '讀取數據失敗')))
      .finally(() => { inflight.current[win] = false; setLoading(false) })
  }, [win, data, leagueId])

  const cur = data[win]
  const forced = (list, abbr, full) => (list.some((c) => extractStatAbbr(c) === abbr) ? list : [full, ...list])
  const batCats = useMemo(() => {
    const base = forced(cats.batter, 'AB', 'At Bats (AB)')
    return cats.fp ? ['Fantasy Points (FP)', ...base] : base
  }, [cats])
  const pitCats = useMemo(() => {
    const base = forced(cats.pitcher, 'IP', 'Innings Pitched (IP)')
    return cats.fp ? ['Fantasy Points (FP)', ...base] : base
  }, [cats])

  const sections = useMemo(() => {
    if (!cur) return []
    // 打者還是投手：看球員有沒有出現在打擊或投球數據裡；兩邊都沒有（這個區間完全沒出賽）就看守位字串
    const isPitcherOf = (p) => {
      const id = String(p.player_id)
      if (cur.pit.has(id)) return true
      if (cur.bat.has(id)) return false
      if (p.batter_or_pitcher) return String(p.batter_or_pitcher).toLowerCase() === 'pitcher'
      return /(^|[\s,])(SP|RP|P)([\s,]|$)/.test(String(p.position_list || p.position || ''))
    }
    const build = (isBatter) => {
      const map = isBatter ? cur.bat : cur.pit
      const pick = (list) => list.filter((p) => isPitcherOf(p) !== isBatter).map((p) => ({ p, row: map.get(String(p.player_id)) || {} }))
      return { isBatter, mine: pick(myPlayers), theirs: pick(theirPlayers) }
    }
    return [build(true), build(false)].filter((s) => s.mine.length + s.theirs.length > 0)
  }, [cur, myPlayers, theirPlayers])

  const cell = (row, cat, played) => {
    if (!played) return '-'
    const v = row[keyOf(cat)]
    return formatStatDisplayValue(v, cat)
  }
  const totalCell = (t, cat, any) => {
    if (!any) return '-'
    const v = t[keyOf(cat)]
    if (v === null || v === undefined) return '-'
    return formatStatDisplayValue(v, cat)
  }
  const diffCell = (tGet, tGive, cat, isBatter) => {
    const k = keyOf(cat)
    const a = tGet[k], b = tGive[k]
    // 任一邊是 INF／沒資料就不算差異
    if (typeof a !== 'number' || typeof b !== 'number' || !Number.isFinite(a) || !Number.isFinite(b)) return { text: '-', tone: '' }
    const d = a - b
    const abbr = extractStatAbbr(cat)
    const rate = ['AVG', 'OBP', 'SLG', 'OPS', 'OBPA', 'WIN%'].includes(abbr)
    const dec = rate ? 3 : ['ERA', 'WHIP', 'K/9', 'BB/9', 'H/9', 'K/BB', 'FP'].includes(abbr) ? 2 : (abbr === 'IP' ? 1 : 0)
    if (Math.abs(d) < Math.pow(10, -(dec + 1))) return { text: '0', tone: 'text-slate-400' }
    const lower = (isBatter ? BATTER_LOWER : PITCHER_LOWER).has(abbr)
    const good = lower ? d < 0 : d > 0
    let body
    if (abbr === 'IP') {
      // 局數用 9.1 的寫法，差異直接換成出局數再轉回來
      const o1 = Math.round(Math.floor(a) * 3 + (a - Math.floor(a)) * 10)
      const o2 = Math.round(Math.floor(b) * 3 + (b - Math.floor(b)) * 10)
      const od = Math.abs(o1 - o2)
      body = `${Math.floor(od / 3)}.${od % 3}`
    } else {
      body = Math.abs(d).toFixed(dec)
      if (rate) body = body.replace(/^0\./, '.')
    }
    const sign = abbr === 'IP' ? ((a - b) >= 0 ? '+' : '−') : d > 0 ? '+' : '−'
    return { text: `${sign}${body}`, tone: good ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400' }
  }

  const th = 'whitespace-nowrap px-2 py-1.5 text-center text-[11px] font-bold text-slate-600 dark:text-slate-300'
  const td = 'whitespace-nowrap px-2 py-1.5 text-center font-mono text-xs text-slate-800 dark:text-slate-100'
  const stickyCell = 'sticky left-0 z-[1] min-w-[13rem] bg-inherit px-3 py-1.5 text-left'

  const renderGroup = (label, tone, entries, categories, isBatter, total) => (
    <>
      <tr className="bg-beige-100 dark:bg-slate-800/60">
        <td colSpan={categories.length + 1} className={`px-3 py-1 text-[11px] font-black tracking-wider ${tone}`}><div className="max-w-[16rem] truncate sm:max-w-[28rem]" title={label}>{label}</div></td>
      </tr>
      {entries.map(({ p, row }) => {
        const played = hasPlayed(row)
        return (
          <tr key={p.player_id} className="border-b border-slate-100 bg-white dark:border-white/5 dark:bg-slate-900">
            <td className={stickyCell}><PlayerCell p={p} /></td>
            {categories.map((c) => <td key={c} className={td}>{cell(row, c, played)}</td>)}
          </tr>
        )
      })}
      <tr className="border-b border-slate-200 bg-beige-100 font-black dark:border-white/10 dark:bg-slate-800/60">
        <td className={`${stickyCell} text-xs text-slate-900 dark:text-white`}>合計</td>
        {categories.map((c) => <td key={c} className={`${td} font-black`}>{totalCell(total, c, entries.length > 0)}</td>)}
      </tr>
    </>
  )

  return (
    <div className="space-y-3" data-testid="trade-compare">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 text-xs text-slate-600 [overflow-wrap:anywhere] dark:text-slate-400">
          <span className="font-bold text-cyan-700 dark:text-cyan-300">給出</span>：{myNick}（{myPlayers.length} 位）
          <span className="mx-1.5">⇌</span>
          <span className="font-bold text-sky-700 dark:text-sky-300">收到</span>：{theirNick}（{theirPlayers.length} 位）
        </p>
        <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300">
          數據區間
          <Dropdown
            value={win}
            onChange={(e) => setWin(e.target.value)}
            data-testid="trade-compare-window"
            className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:border-cyan-500 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 dark:border-white/10 dark:bg-slate-800 dark:text-white"
          >
            {TRADE_COMPARE_WINDOWS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </Dropdown>
        </label>
      </div>

      {err && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">{err}</div>}
      {!cur && !err && (
        <div className="flex min-h-[160px] flex-col items-center justify-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-cyan-500 border-t-transparent" />
          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">載入數據中…</div>
        </div>
      )}
      {cur && sections.map(({ isBatter, mine, theirs }) => {
        const categories = isBatter ? batCats : pitCats
        const tGive = totalFor(mine.map((e) => e.row), isBatter)
        const tGet = totalFor(theirs.map((e) => e.row), isBatter)
        const hasBoth = mine.length > 0 && theirs.length > 0
        return (
          <div key={isBatter ? 'bat' : 'pit'} className={`overflow-hidden rounded-xl border border-slate-200 dark:border-white/10 ${loading ? 'opacity-60' : ''}`} data-testid={isBatter ? 'trade-compare-batters' : 'trade-compare-pitchers'}>
            <div className="border-b border-slate-200 bg-beige-200 px-3 py-1.5 text-xs font-black tracking-wider text-slate-700 dark:border-white/10 dark:bg-slate-800 dark:text-slate-200">{isBatter ? '打者' : '投手'}</div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-beige-200 dark:border-white/10 dark:bg-slate-800">
                    <th className={`${th} sticky left-0 z-[2] min-w-[13rem] bg-beige-200 text-left dark:bg-slate-800`}>球員</th>
                    {categories.map((c) => <th key={c} className={th}>{extractStatAbbr(c)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {renderGroup(`給出 · ${myNick}`, 'text-cyan-700 dark:text-cyan-300', mine, categories, isBatter, tGive)}
                  {renderGroup(`收到 · ${theirNick}`, 'text-sky-700 dark:text-sky-300', theirs, categories, isBatter, tGet)}
                  {hasBoth && (
                    <tr className="bg-beige-200 dark:bg-slate-800">
                      <td className={`${stickyCell} text-xs font-black text-slate-900 dark:text-white`}>差異（收到 − 給出）</td>
                      {categories.map((c) => {
                        const d = diffCell(tGet, tGive, c, isBatter)
                        return <td key={c} className={`${td} font-black ${d.tone}`} data-testid="trade-diff">{d.text}</td>
                      })}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}
      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        合計裡的 AVG、OPS、ERA、WHIP 等比率是用雙方加總的組成項目重新計算的，不是平均。綠色代表對你有利、紅色不利（ERA、WHIP、K（打者）等越低越好的項目已反過來算）。沒出賽的球員顯示「-」，不計入合計。
      </p>
    </div>
  )
}
