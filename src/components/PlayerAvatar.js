'use client'
// 球員頭像：不使用照片，用「球隊代表色」辨認球隊。
//   目前顯示姓氏（AVATAR_STYLE = 'surname'）；要改回圖示就把它改成 'icon'：
//   投手 → 棒球、打者 → 球棒、看不出來 → 人形（有些頁面只帶球員名稱與球隊）
const AVATAR_STYLE = 'surname'

const TEAM_BADGE = {
  '統一獅': 'bg-orange-500 text-white',
  '富邦悍將': 'bg-blue-600 text-white',
  '台鋼雄鷹': 'bg-emerald-600 text-white',
  '味全龍': 'bg-red-600 text-white',
  '樂天桃猿': 'bg-rose-700 text-white',
  '中信兄弟': 'bg-yellow-400 text-slate-900',
}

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

export default function PlayerAvatar({ player, size = 'h-10 w-10', textSize = 'text-sm', className = '' }) {
  const tone = TEAM_BADGE[player?.team] || 'bg-slate-600 text-white'
  const label = [player?.name, player?.team].filter(Boolean).join('・')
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
