# Portaly webhook 驗證

這支 Edge Function 用 `--no-verify-jwt` 部署，但每筆請求都必須通過 `PORTALY_WEBHOOK_SECRET`。沒有設定或短於 32 字元時會回 503；未帶或帶錯 Secret 時回 401。這些情況都不會讀取付款內容或寫入 `portaly_payments`。

正式啟用前，用密碼管理器產生至少 32 字元的隨機字串，存成 Supabase Edge Function Secret `PORTALY_WEBHOOK_SECRET`。若 Portaly 後台可設定自訂標頭，使用 `x-portaly-webhook-secret`。若只能填 webhook URL，使用 `https://<project-ref>.supabase.co/functions/v1/portaly-webhook?token=<URL 編碼後的 Secret>`。不要把 Secret 提交到 Git、貼進 issue，或輸出到日誌。

這是目前舊版 `paid`／`order.paid` webhook 的共享密鑰驗證。日後若改用 Portaly Payment API 的簽章 webhook，應依實際事件格式與簽章文件改為驗證原始請求內容、時間戳與簽章，並測試訂單查證及重送處理。
