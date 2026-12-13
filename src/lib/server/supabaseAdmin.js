import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { countedFetch } from '@/lib/server/requestStats'

// 伺服器端唯一的 Supabase 連線（service role，會略過 RLS）。
// · 只能在伺服器端使用：加了 'server-only'，被前端元件引用時 build 會直接失敗，避免 service key 外洩。
//   前端元件請用 '@/lib/client/supabase'（anon key）。
// · 所有伺服器端程式都從這裡 import，不要在檔案裡自己 createClient，
//   這樣環境變數檢查、連線設定都只有一份。
// · 第一次實際使用時才建立連線；缺少環境變數就丟出明確的錯誤（不再退回假金鑰把問題藏起來）。
//   這樣 build 階段（沒有金鑰）仍可通過，但執行時漏設會立刻看到原因。

let client = null

function getClient() {
    if (client) return client
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (!url || !key) {
        const missing = [!url && 'NEXT_PUBLIC_SUPABASE_URL', !key && 'SUPABASE_SERVICE_ROLE_KEY'].filter(Boolean).join('、')
        throw new Error(`伺服器沒有設定資料庫連線（缺少 ${missing}）`)
    }
    client = createClient(url, key, { global: { fetch: countedFetch } })
    return client
}

const supabaseAdmin = new Proxy({}, {
    get(_target, prop) {
        const c = getClient()
        const v = c[prop]
        return typeof v === 'function' ? v.bind(c) : v
    },
})

export default supabaseAdmin
