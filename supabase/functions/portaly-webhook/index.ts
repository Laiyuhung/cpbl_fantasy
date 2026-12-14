import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

Deno.serve(async (req) => {
  try {
    const body = await req.json()
    console.log("收到原始資料:", body) // 方便你在 Logs 裡除錯

    const { event, data } = body

    // 根據你提供的 JSON，事件名稱可能是 'paid'
    if (event === 'paid' || event === 'order.paid') {
      const supabase = createClient(
        Deno.env.get('SUPABASE_URL')!,
        Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
      )

      // 根據你給的範例 JSON 結構解析
      const { error } = await supabase
        .from('portaly_payments')
        .insert({
          order_id: data.id,                // 範例裡是 data.id
          buyer_email: data.customerData?.email, // 範例裡在 customerData 下
          buyer_name: data.customerData?.name,
          product_id: data.productId,       // 範例裡直接在 data 下
          total_amount: data.amount,        // 範例裡是 data.amount
          status: 'PAID'
        })

      if (error) {
        console.error("資料庫寫入失敗:", error)
        throw error
      }
    }

    return new Response(JSON.stringify({ message: "Success" }), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    })

  } catch (err) {
    console.error("發生錯誤:", err.message)
    return new Response(JSON.stringify({ error: err.message }), {
      status: 400,
      headers: { "Content-Type": "application/json" }
    })
  }
})
