// 讓 node --test 能解析專案的 '@/' 路徑別名（對應 src/）
import { pathToFileURL, fileURLToPath } from 'node:url'
import fs from 'node:fs'
import path from 'node:path'
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
export async function resolve(specifier, context, next) {
  if (specifier.startsWith('@/')) {
    const base = path.join(SRC, specifier.slice(2))
    for (const c of [base, base + '.js', path.join(base, 'index.js')]) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return next(pathToFileURL(c).href, context)
    }
  }
  if (specifier === 'next/server') return next('next/server.js', context)
  if (specifier === 'next/headers') return next('next/headers.js', context)
  return next(specifier, context)
}
