// 列出「前端公開金鑰（anon）可以直接呼叫」的 public 函式：node supabase/scripts/check-anon-functions.mjs
// 預期是 0 個；有的話印出清單並以 exit 1 結束（可接 CI／健康檢查）。需要 SUPABASE_DB_URL 與 `pg`。
import fs from 'node:fs'
import pg from 'pg'

const url = process.env.SUPABASE_DB_URL || (fs.existsSync('.env.local') ? (fs.readFileSync('.env.local', 'utf8').match(/^SUPABASE_DB_URL=(.*)$/m) || [])[1]?.trim().replace(/^"|"$/g, '') : null)
if (!url) { console.error('缺少 SUPABASE_DB_URL'); process.exit(1) }
const c = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } })
await c.connect()
const { rows } = await c.query(`
  select p.proname, pg_get_function_identity_arguments(p.oid) as args, p.prosecdef
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f'
     and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
   order by 1`)
await c.end()
console.log(`anon／authenticated 可執行的 public 函式：${rows.length} 個`)
for (const r of rows) console.log(`${r.prosecdef ? '[SECURITY DEFINER] ' : ''}${r.proname}(${r.args})`)
process.exit(rows.length ? 1 : 0)
