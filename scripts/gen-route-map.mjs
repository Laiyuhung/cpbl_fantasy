// 產生 docs/architecture/route-map.md：每支 API route 的「所屬領域、存取等級、是否用 withApi、前端呼叫處數」。
//   node scripts/gen-route-map.mjs
// 領域分組見 docs/architecture/domains.md；存取等級是從原始碼推斷（withApi 的 access 選項優先，其次是用到的 require* 函式），
// 以「整個檔案」為單位，同一檔內不同方法等級不同時以最嚴的那個為準——細節請看 tests/route-auth.test.mjs。
import fs from 'node:fs'
import path from 'node:path'

const apiRoot = path.resolve('src/app/api')

// ── 領域對照 ──（url 以 /api/ 之後的部分比對；league/[leagueId]/ 前綴先拿掉）
const LEAGUE_DOMAIN = {
  draft: ['draft', 'draft-picks', 'draft-reset'],
  roster: ['ownership', 'transaction', 'roster', 'acquisitions', 'transactions', 'weekly-ip'],
  matchup: ['matchups'],
  standings: ['standings', 'rankings', 'team-rankings', 'final-standings', 'record-book', 'playoff-matchups', 'playoff-plan', 'finalized'],
  membership: ['member', 'invite', 'invites', 'join', 'join-requests', 'renew-info'],
  leagueRead: ['overview-bootstrap', 'settings-bootstrap', 'roster-bootstrap', 'players-bootstrap', 'status'],
  rating: ['ratings'],
  offlineDraft: ['offline-draft'], // 手動登錄選秀（#503／#511）
  player: ['player-basic', 'player-detail'],
}
const ADMIN_DOMAIN = {
  adminCpbl: ['cpbl-box-games', 'cpbl-schedule', 'cpbl-transactions', 'cpbl-live', 'starting-pitcher', 'starting-lineup', 'stats-entry', 'stats-entry-log', 'players', 'update-matchup-scores'],
  adminLeague: ['leagues', 'managers', 'quota'],
  adminSystem: ['cron-health', 'maintenance', 'notifications-switch', 'renew-switch', 'season-major', 'season-registration', 'schedule-weeks', 'schedule-delay'],
  adminContent: ['announcements', 'feedback', 'photo-privacy'],
}
const TOP_DOMAIN = {
  trade: 'trade', waiver_claims: 'roster', watched: 'roster', draft_timeline: 'draft', 'draft-timeline': 'draft',
  playerStats: 'player', playerslist: 'player', 'player-names': 'player', 'starting-status': 'player',
  history: 'standings', schedule: 'schedule', 'schedule-dates': 'schedule', 'cpbl-schedule': 'schedule',
  'league-settings': 'leagueSettings', 'public-leagues': 'leagueRead', managers: 'membership', invites: 'membership', 'transfer-requests': 'membership',
  login: 'account', logout: 'account', 'logout-all': 'account', register: 'account', 'forgot-password': 'account', 'reset-password': 'account',
  'verify-email': 'account', 'resend-verification': 'account', user: 'account', username: 'account',
  navbar: 'home', home: 'home', announcements: 'home', feedback: 'home', notifications: 'notifications', 'system-settings': 'home',
  ratings: 'rating', cron: 'cron', health: 'cron', create_league_quota: 'membership', 'batting-insert': 'adminCpbl', 'pitching-insert': 'adminCpbl', cpbl: 'adminCpbl',
}
function domainOf(segs) {
  if (segs[0] === 'league' && segs[1] === '[leagueId]') {
    if (segs.length === 2) return 'leagueRead'
    for (const [d, list] of Object.entries(LEAGUE_DOMAIN)) if (list.includes(segs[2])) return d
    return '(未分類)'
  }
  if (segs[0] === 'admin') {
    for (const [d, list] of Object.entries(ADMIN_DOMAIN)) if (list.includes(segs[1])) return d
    return '(未分類)'
  }
  return TOP_DOMAIN[segs[0]] || '(未分類)'
}

// ── 存取等級 ──
// leagueAdminOrSiteAdmin 比 leagueAdmin 寬（多了網站管理員），所以排在它前面
const RANK = ['public', 'session', 'leagueMember', 'leagueAdminOrSiteAdmin', 'leagueAdmin', 'siteAdmin', 'cron']
function accessOf(src, url) {
  const found = new Set()
  // 回應與否決在 trade service 內檢查成員資格，單看 route 只看得到 requireSelf。
  if (url === '/api/trade/respond' || url === '/api/trade/veto') found.add('leagueMember')
  for (const m of src.matchAll(/access:\s*'(\w+)'/g)) found.add(m[1])
  if (/requireSiteAdmin|isSiteAdminFresh/.test(src)) found.add('siteAdmin')
  if (/requireCronSecret|CRON_SECRET/.test(src)) found.add('cron')
  if (/requireLeagueRole|checkLeagueRole/.test(src)) found.add('leagueAdmin')
  if (/requireLeagueMember|requireSelfInLeague|requireLeagueReadable|requireLeagueAccess|checkLeagueMember/.test(src)) found.add('leagueMember')
  if (/requireSelf\b|getSessionUserId/.test(src)) found.add('session')
  if (found.size === 0) return 'public'
  return [...found].sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0]
}

// ── 前端呼叫處數 ──
const clientFiles = []
for (const dir of ['src/app', 'src/components', 'src/hooks', 'src/lib/client']) {
  ;(function walk(d) {
    if (!fs.existsSync(d)) return
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f)
      if (fs.statSync(p).isDirectory()) { if (path.resolve(p) !== apiRoot) walk(p) } else if (/\.(js|jsx)$/.test(f)) clientFiles.push(fs.readFileSync(p, 'utf8'))
    }
  })(dir)
}
function callerCount(url) {
  const esc = url.split('/').map((seg) => (/^\[.+\]$/.test(seg) ? '(?:\\$\\{[^}]*\\}|[^/\'"`?]+)' : seg.replace(/[.*+?^${}()|\\]/g, '\\$&'))).join('/')
  const re = new RegExp(`${esc}(?=['"\`?/]|$)`)
  return clientFiles.filter((s) => re.test(s)).length
}

// ── 掃描 ──
const rows = []
;(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f)
    if (fs.statSync(p).isDirectory()) walk(p)
    else if (f === 'route.js') {
      const src = fs.readFileSync(p, 'utf8')
      const rel = path.relative(apiRoot, path.dirname(p)).replace(/\\/g, '/')
      const segs = rel === '' ? [] : rel.split('/')
      const url = '/api' + (rel ? '/' + rel : '')
      const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((m) =>
        new RegExp(`export\\s+(async\\s+)?function\\s+${m}\\b|export\\s+const\\s+${m}\\b|export\\s*\\{[^}]*\\b${m}\\b`).test(src))
      // 舊網址轉接（export { POST } from '@/app/api/…/route'）：存取等級與 withApi 看被轉接的那支
      const target = /from\s+'@\/app\/api\/(.+?)\/route'/.exec(src)
      const impl = target ? fs.readFileSync(path.join(apiRoot, target[1], 'route.js'), 'utf8') : src
      rows.push({ url, methods, domain: domainOf(segs), access: accessOf(impl, url), withApi: /withApi\(/.test(impl), callers: callerCount(url) })
    }
  }
})(apiRoot)
rows.sort((a, b) => a.domain.localeCompare(b.domain) || a.url.localeCompare(b.url))

const byDomain = new Map()
for (const r of rows) { if (!byDomain.has(r.domain)) byDomain.set(r.domain, []); byDomain.get(r.domain).push(r) }
const ACCESS_ZH = { public: '公開', session: '登入', leagueMember: '聯盟成員', leagueAdmin: '聯盟管理員', leagueAdminOrSiteAdmin: '聯盟管理員或站台管理員', siteAdmin: '站台管理員', cron: '排程' }

let md = `# API route 對領域的對照表\n\n> 由 \`node scripts/gen-route-map.mjs\` 自動產生（共 ${rows.length} 支），請不要手動修改；領域與規則見 [domains.md](domains.md)。\n`
md += `> 存取等級是從原始碼推斷（withApi 的 \`access\` 優先，其次是用到的 \`require*\` 函式），以整個檔案為單位取最嚴的一個；逐方法的檢查見 \`tests/route-auth.test.mjs\`。\n`
md += `> 「前端呼叫處」是 src/app（不含 api）、components、hooks、lib/client 中引用這個網址的檔案數。\n\n`
const withApiCount = rows.filter((r) => r.withApi).length
md += `**withApi 已套用：${withApiCount} / ${rows.length}**\n\n## 各領域支數\n\n| 領域 | 支數 | 已用 withApi |\n|---|---|---|\n`
for (const [d, list] of byDomain) md += `| ${d} | ${list.length} | ${list.filter((r) => r.withApi).length} |\n`
md += '\n'
for (const [d, list] of byDomain) {
  md += `## ${d}（${list.length}）\n\n| 網址 | 方法 | 存取 | withApi | 前端呼叫處 |\n|---|---|---|---|---|\n`
  for (const r of list) md += `| \`${r.url}\` | ${r.methods.join(', ') || '—'} | ${ACCESS_ZH[r.access]} | ${r.withApi ? '✓' : ''} | ${r.callers} |\n`
  md += '\n'
}
fs.mkdirSync('docs/architecture', { recursive: true })
fs.writeFileSync('docs/architecture/route-map.md', md.trimEnd() + '\n')
console.log(`已寫入 docs/architecture/route-map.md（${rows.length} 支 route、${byDomain.size} 個領域）`)
if (byDomain.has('(未分類)')) console.log('未分類：\n' + byDomain.get('(未分類)').map((r) => '  ' + r.url).join('\n'))
