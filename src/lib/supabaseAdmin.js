import { createClient } from '@supabase/supabase-js'

// 伺服器端唯一的 Supabase 連線（service role，會略過 RLS）。
// · 只能在伺服器端使用：API route、middleware 以外的伺服器程式、src/lib 裡給 API 用的函式。
//   前端元件請用 '@/lib/supabase'（anon key）。
// · 所有伺服器端程式都從這裡 import，不要在檔案裡自己 createClient，
//   這樣環境變數檢查、連線設定都只有一份。

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !supabaseServiceKey) {
    // Warn but don't crash immediately if env var is missing during build, 
    // but runtime will need it.
    console.warn('Supabase Service Role Key is missing. Admin operations will fail.')
}

const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey || 'placeholder')

export default supabaseAdmin
