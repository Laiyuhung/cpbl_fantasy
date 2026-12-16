import { withApi } from '@/lib/server/handler'
import { listRealTransactions, importRealTransactions } from '@/lib/server/domains/adminCpbl'

// 後台升降登錄（real_life_transactions）。只有網站管理員。
//   GET  ?date=YYYY-MM-DD                      → { date, count, records }
//   POST { text, date?, batchMode? }           → { inserted, skipped, dates, warnings, batchMode }
//        沒有任何一行有效時回 400，附 { warnings }
export const GET = withApi(async (request) => listRealTransactions(new URL(request.url).searchParams.get('date')),
  { access: 'siteAdmin', label: 'cpbl-transactions GET', showRaw: true })

export const POST = withApi(async (request) => importRealTransactions(await request.json()),
  { access: 'siteAdmin', label: 'cpbl-transactions POST', showRaw: true })
