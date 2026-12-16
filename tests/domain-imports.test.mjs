import test from 'node:test'
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'

const eslint = new ESLint()
const route = 'src/app/api/trade/list/route.js'
const service = 'src/lib/server/domains/trade/service.js'
const repo = 'src/lib/server/domains/trade/repo.js'

async function check(filePath, code, severity, rule = 'architecture/domain-imports') {
  const [result] = await eslint.lintText(code, { filePath })
  assert.equal(result.fatalErrorCount, 0, code)
  const hits = result.messages.filter((m) => m.ruleId === rule)
  assert.deepEqual(hits.map((m) => m.severity), severity ? [severity] : [], filePath + ' ' + code)
}

test('已遷移的 route 和 service 都不能直接連資料庫，repo 可以', async () => {
  for (const path of ['@/lib/server/supabaseAdmin', '@/lib/server/supabaseAdmin.js', '../../../../lib/server/supabaseAdmin']) {
    await check(route, `import db from '${path}'`, 2)
  }
  await check(service, "import db from '../../supabaseAdmin.js'", 2)
  await check(service, "import db from '@/lib/server/supabaseAdmin'", 2)
  await check(service, "require('../../supabaseAdmin')", 2)
  await check(route, "import(`@/lib/server/supabaseAdmin.js`)", 2)
  await check(repo, "import db from '../../supabaseAdmin'", 0)
  await check(route, "import { createClient } from '@supabase/supabase-js'", 2, 'no-restricted-imports')
})

test('跨領域與 route 只能透過 index，同領域 service 可呼叫 repo', async () => {
  await check(route, "import '@/lib/server/domains/trade'", 0)
  await check(route, "import '../../../../lib/server/domains/trade/index.js'", 0)
  await check(route, "import '../../../../lib/server/domains/trade/repo.js'", 2)
  await check(service, "import './repo'", 0)
  await check(service, "import '../roster'", 0)
  await check(service, "export * from '../roster/repo.js'", 2)
  await check(service, "import('@/lib/server/domains/roster/service')", 2)
  await check(service, "import '@/app/api/trade/list/route'", 2)
  await check(repo, "import './service.js'", 2)
})

test('前端直接 fetch API 保持警告等級', async () => {
  await check('src/app/home/page.js', "fetch('/api/home/bootstrap')", 1, 'no-restricted-syntax')
})

test('adminLeague 的 route（#322）也套用領域依賴規則：不能直接連資料庫、只能透過 index', async () => {
  for (const file of ['src/app/api/admin/leagues/route.js', 'src/app/api/admin/leagues/[leagueId]/transfer-manager/route.js', 'src/app/api/admin/managers/route.js', 'src/app/api/admin/quota/history/route.js']) {
    await check(file, "import db from '@/lib/server/supabaseAdmin'", 2)
    await check(file, "import '@/lib/server/domains/adminLeague/repo'", 2)
    await check(file, "import '@/lib/server/domains/adminLeague'", 0)
  }
  // 還沒遷移的其他後台 route 不受影響
  await check('src/app/api/admin/cron-health/route.js', "import db from '@/lib/server/supabaseAdmin'", 0)
})

test('standings 的 route（#318，含歷史賽季）也套用領域依賴規則', async () => {
  for (const file of ['src/app/api/history/route.js', 'src/app/api/history/[leagueId]/matchups/route.js', 'src/app/api/league/[leagueId]/standings/route.js', 'src/app/api/league/[leagueId]/standings/live/route.js']) {
    await check(file, "import db from '@/lib/server/supabaseAdmin'", 2)
    await check(file, "import '@/lib/server/domains/standings/repo'", 2)
    await check(file, "import '@/lib/server/domains/standings'", 0)
  }
})
