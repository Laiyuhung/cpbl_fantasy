// 讓「純 node」也能跑會匯入 src/lib/server/* 的腳本。
// 那些模組開頭是 `import 'server-only'`：在 Next.js 裡由打包工具處理，用 node 直接跑時要加 `--conditions=react-server`，否則一匯入就丟錯。
// 這支檔案必須是腳本「第一個」import（副作用寫在模組最上層）：沒有帶 --conditions=react-server 就用同一個 node 與同樣的引數加上旗標重跑一次，
// 然後以子程序的結束碼結束；這樣舊的排程設定（只寫 `node scripts\cpbl-ingest.mjs`）不用改也能繼續跑。
import { spawnSync } from 'node:child_process'

const has = (s) => String(s || '').includes('react-server')
if (!process.execArgv.some(has) && !has(process.env.NODE_OPTIONS)) {
  const r = spawnSync(process.execPath, ['--conditions=react-server', ...process.execArgv, process.argv[1], ...process.argv.slice(2)], { stdio: 'inherit' })
  process.exit(r.status ?? 1)
}
