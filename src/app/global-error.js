'use client'

// 連根 layout 都壞掉時的最後一道防線（取代 layout，所以要自己輸出 html／body）。
// layout 與全域樣式都不能用：只用行內樣式、不連資料庫，也不印出任何技術細節。
const box = { minHeight: '100vh', margin: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, background: '#0f172a', color: '#fff', fontFamily: 'system-ui, -apple-system, "Noto Sans TC", "Microsoft JhengHei", sans-serif' }
const card = { width: '100%', maxWidth: 560, textAlign: 'center', borderRadius: 24, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(15,23,42,0.7)', padding: 40, boxShadow: '0 20px 40px rgba(0,0,0,0.4)' }
const primary = { display: 'inline-block', border: 'none', cursor: 'pointer', borderRadius: 12, background: '#06b6d4', color: '#020617', padding: '10px 24px', fontSize: 14, fontWeight: 700, textDecoration: 'none' }
const ghost = { display: 'inline-block', borderRadius: 12, border: '1px solid rgba(255,255,255,0.2)', color: '#e2e8f0', padding: '10px 20px', fontSize: 14, fontWeight: 600, textDecoration: 'none' }

export default function GlobalError({ reset }) {
  return (
    <html lang="zh-Hant">
      <body style={box}>
        <div style={card}>
          <h1 style={{ margin: '0 0 12px', fontSize: 30, fontWeight: 900 }}>網站發生錯誤</h1>
          <p style={{ margin: '0 0 24px', color: '#cbd5e1' }}>很抱歉，網站暫時無法顯示。請按「重新整理」再試一次，或稍後再回來。</p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" onClick={() => reset()} style={primary}>重新整理</button>
            <a href="/home" style={ghost}>回首頁</a>
          </div>
        </div>
      </body>
    </html>
  )
}
