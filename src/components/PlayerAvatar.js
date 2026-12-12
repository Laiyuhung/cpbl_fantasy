'use client'
// 球員頭像：不使用照片，用「球隊代表色」辨認球隊。
//   AVATAR_STYLE 可以切換樣式：
//     'jersey'  球衣背面（預設）：球隊色底，上面是「英文姓」、下面是「球隊簡稱（統一、富邦…）」；
//               還沒填英文姓的球員，上面先顯示中文姓名。英文姓放在 player_list.english_last_name（後台「球員管理」填）。
//     'surname' 圓形、只顯示中文姓氏第一個字
//     'icon'    投手 → 棒球、打者 → 球棒、看不出來 → 人形（有些頁面只帶球員名稱與球隊）
//   頭像的高度由呼叫端的 size（例如 h-10）決定，球衣樣式的寬度自動依高度算（約 1.6 倍，名字長會加寬到最多 2.4 倍），所以 size 裡的 w-* 會被忽略。
import { useId } from 'react'
import { usePlayerEnglishName } from '@/lib/client/playerEnglishNames'

const AVATAR_STYLE = 'jersey'

const TEAM_BADGE = {
  '統一獅': 'bg-orange-500 text-white',
  '富邦悍將': 'bg-blue-600 text-white',
  '台鋼雄鷹': 'bg-emerald-600 text-white',
  '味全龍': 'bg-red-600 text-white',
  '樂天桃猿': 'bg-rose-700 text-white',
  '中信兄弟': 'bg-yellow-400 text-slate-900',
}

// 頭像上的球隊簡稱（兩個中文字）
export const TEAM_ABBR = { '統一獅': '統一', '富邦悍將': '富邦', '樂天桃猿': '樂天', '中信兄弟': '中信', '味全龍': '味全', '台鋼雄鷹': '台鋼' }

const PITCHER_POS = ['SP', 'RP', 'P', 'CP']

function roleOf(player) {
  if (!player) return 'unknown'
  if (player.batter_or_pitcher === 'pitcher') return 'pitcher'
  if (player.batter_or_pitcher === 'batter') return 'batter'
  const positions = String(player.position_list || player.position || '').split(/[,\s/]+/).filter(Boolean)
  if (positions.some((p) => PITCHER_POS.includes(p))) return 'pitcher'
  if (positions.length > 0) return 'batter'
  return 'unknown'
}

function Icon({ role }) {
  const common = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', className: 'h-[58%] w-[58%]', 'aria-hidden': true }
  if (role === 'pitcher') {
    // 棒球：圓 + 兩側縫線
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M6.2 5.8c2.6 2.2 2.6 10.2 0 12.4" />
        <path d="M17.8 5.8c-2.6 2.2-2.6 10.2 0 12.4" />
      </svg>
    )
  }
  if (role === 'batter') {
    // 球棒：斜放，握把在左下
    return (
      <svg {...common}>
        <path d="M19.5 4.5c1 1 .6 2.6-.7 3.9l-7.3 7.3-3.2-3.2 7.3-7.3c1.3-1.3 2.9-1.7 3.9-.7z" />
        <path d="M8.3 12.5 5 15.8c-.6.6-.6 1.5 0 2.1l1.1 1.1c.6.6 1.5.6 2.1 0l3.3-3.3" />
        <circle cx="5" cy="19" r="1.2" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <circle cx="12" cy="8" r="3.6" />
      <path d="M4.8 20c.6-3.8 3.4-6 7.2-6s6.6 2.2 7.2 6" />
    </svg>
  )
}

// 估算文字寬度（以字高 em 計）：中日韓字 1em，英文大寫約 0.7em；球衣樣式靠它把字縮到放得下
const CJK = /[⺀-鿿豈-﫿＀-￯]/
const widthEm = (text) => Array.from(text).reduce((sum, ch) => sum + (CJK.test(ch) ? 1 : 0.7), 0) || 1
// 頭像寬度 = 高度 × 比例：短名字用 1.6；名字長就自動加寬（最多 2.4），這樣字不會縮到看不清楚
const ratioFor = (w) => Math.min(2.4, Math.max(1.6, w * 0.3))

// 拿掉 size 裡的寬度（含 sm: 之類的響應式寬度），球衣樣式的寬度由高度和比例決定
const stripWidth = (size) => String(size || '').split(/\s+/).filter((t) => t && !/^(?:[a-z0-9-]+:)*!?w-/.test(t)).join(' ')

// 名字估計寬度超過這個值（約 9 個英文字母），就改成像球衣背面那樣沿著「倒 U 字」弧線排列
const ARCH_FROM = 6.5
const ARCH_RATIO = 2.2
const ARCH_PATH = 'M 22 66 Q 110 2 198 66'

function ArchPlate({ top, w, abbr, tone, className, size, label, player, english }) {
  const pathId = `pa-arc-${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const fs = Math.min(30, 150 / w)
  const len = Math.min(150, w * fs * 1.04)
  return (
    <div
      className={`pa-plate ${stripWidth(size)} ${tone} ${className} inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-lg shadow-inner`}
      title={label}
      aria-label={label}
      data-testid="player-avatar"
      data-team={player?.team || ''}
      data-english={english ? '1' : '0'}
      data-arch="1"
      style={{ aspectRatio: ARCH_RATIO }}
    >
      <svg viewBox={`0 0 ${ARCH_RATIO * 100} 100`} className="h-full w-full" aria-hidden="true">
        <defs><path id={pathId} d={ARCH_PATH} fill="none" /></defs>
        <text fill="currentColor" fontWeight="900" fontSize={fs} textAnchor="middle" letterSpacing="0.5">
          <textPath href={`#${pathId}`} startOffset="50%" textLength={len} lengthAdjust="spacingAndGlyphs">{top}</textPath>
        </text>
        {abbr && <text className="pa-arch-abbr" x="110" y="92" fill="currentColor" fontWeight="800" fontSize="22" textAnchor="middle" letterSpacing="1.5" opacity="0.92">{abbr}</text>}
      </svg>
    </div>
  )
}

export default function PlayerAvatar({ player, size = 'h-10 w-10', textSize = 'text-sm', className = '' }) {
  const english = usePlayerEnglishName(player)
  const tone = TEAM_BADGE[player?.team] || 'bg-slate-600 text-white'
  const abbr = TEAM_ABBR[player?.team] || ''
  const label = [english ? `${english.toUpperCase()}（${player?.name || ''}）` : player?.name, player?.team].filter(Boolean).join('・')

  if (AVATAR_STYLE === 'jersey') {
    const top = english ? english.toUpperCase() : String(player?.name || '?').trim()
    const w = widthEm(top)
    if (w > ARCH_FROM) return <ArchPlate {...{ top, w, abbr, tone, className, size, label, player, english }} />
    const ratio = ratioFor(w)
    return (
      <div
        className={`pa-plate ${stripWidth(size)} ${tone} ${className} inline-flex shrink-0 select-none flex-col items-center justify-center gap-[3%] overflow-hidden rounded-lg shadow-inner`}
        title={label}
        aria-label={label}
        data-testid="player-avatar"
        data-team={player?.team || ''}
        data-english={english ? '1' : '0'}
        style={{ '--w': w, '--r': ratio, aspectRatio: ratio }}
      >
        <span className="pa-name">{top}</span>
        {abbr && <span className="pa-abbr">{abbr}</span>}
      </div>
    )
  }

  return (
    <div
      className={`${size} ${tone} ${className} ${AVATAR_STYLE === 'surname' ? `${textSize} font-black` : ''} flex shrink-0 select-none items-center justify-center rounded-full shadow-inner`}
      title={label}
      aria-label={label}
      data-testid="player-avatar"
      data-team={player?.team || ''}
    >
      {AVATAR_STYLE === 'surname' ? String(player?.name || '?').trim().charAt(0) : <Icon role={roleOf(player)} />}
    </div>
  )
}
