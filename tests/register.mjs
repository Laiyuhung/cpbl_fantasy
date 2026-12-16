import { register } from 'node:module'
register('./alias-hooks.mjs', import.meta.url)
// 領域程式用不帶副檔名的相對路徑（'./service'）：讓 node --test 也能直接 import 領域的 index.js
register('./relative-resolver.mjs', import.meta.url)
