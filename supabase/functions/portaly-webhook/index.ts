import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { handlePortalyWebhook } from './handler.js'

// 這支函式以 --no-verify-jwt 部署；每筆請求都必須先通過 webhook Secret。
Deno.serve((req) => handlePortalyWebhook(req, {
  secret: Deno.env.get('PORTALY_WEBHOOK_SECRET'),
  insertPayment: async (payment) => {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    )
    const { error } = await supabase.from('portaly_payments').insert(payment)
    if (error) throw error
  },
}))
