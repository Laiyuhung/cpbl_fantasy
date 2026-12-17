const encoder = new TextEncoder()

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

// 固定比較 SHA-256 的 32 bytes，不因 Secret 長度或第一個不同字元提早結束。
async function sameSecret(received, expected) {
  if (typeof received !== 'string') return false
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(received)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ])
  const left = new Uint8Array(a)
  const right = new Uint8Array(b)
  let difference = 0
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i]
  return difference === 0
}

/** Portaly 只提供 URL 欄位時用 ?token=；若可設定自訂標頭，優先用 x-portaly-webhook-secret。 */
export async function handlePortalyWebhook(req, { secret, insertPayment }) {
  if (typeof secret !== 'string' || secret.length < 32) {
    console.error('[portaly-webhook] PORTALY_WEBHOOK_SECRET 未設定或太短')
    return json({ error: 'Webhook unavailable' }, 503)
  }

  const supplied = req.headers.get('x-portaly-webhook-secret') ?? new URL(req.url).searchParams.get('token')
  if (!(await sameSecret(supplied, secret))) return json({ error: 'Unauthorized' }, 401)

  let body
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }

  if (body?.event !== 'paid' && body?.event !== 'order.paid') return json({ message: 'Success' }, 200)
  const data = body.data
  if (!data || typeof data !== 'object') return json({ error: 'Invalid payment data' }, 400)

  try {
    await insertPayment({
      order_id: data.id,
      buyer_email: data.customerData?.email,
      buyer_name: data.customerData?.name,
      product_id: data.productId,
      total_amount: data.amount,
      status: 'PAID',
    })
  } catch (error) {
    console.error('[portaly-webhook] 付款寫入失敗:', error)
    return json({ error: 'Payment processing failed' }, 500)
  }

  return json({ message: 'Success' }, 200)
}
