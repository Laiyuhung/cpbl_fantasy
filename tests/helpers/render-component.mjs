// 測試用：把一個 React 元件（src 底下的 .js，內含 JSX）用 esbuild 打包後在 Node 裡以 react-dom/server 渲染成 HTML 字串。
// repo 的單元測試沒有 DOM，也沒有 JSX 轉譯；這個小工具讓「元件在某組 props 下會不會畫出某個東西」可以直接用 node:test 驗證，
// 不用靠比對原始碼字串（重構不會誤報，拿掉判斷就會失敗）。只渲染第一次（沒有 effect、沒有事件），適合驗證條件顯示與屬性。
//   const { render } = await loadRenderer('components/league/JoinBlockGuard.js', { stubs: { '@/x/y': 'export const f = () => {}' } })
//   const html = render({ blocked: true, ... })
// esbuild 不是 package.json 的直接相依，而是 wrangler／@opennextjs/cloudflare（devDependencies）帶進來的；npm ci 之後一定在。
// 打包時 react 與 react-dom 一起打進去（不用外部解析），輸出成暫存的 CJS 檔再載入。
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src')

/**
 * relPath：相對於 src 的元件檔，例如 'components/league/DraftOrderEditor.js'。
 * stubs：{ '@/lib/client/api/draft': '模組原始碼字串' }，用來替換會碰網路或瀏覽器的模組。
 */
export async function loadRenderer(relPath, { stubs = {} } = {}) {
  const esbuild = require('esbuild')
  const entry = path.join(SRC, relPath).replace(/\\/g, '/')
  const result = await esbuild.build({
    stdin: {
      contents: `import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Component from ${JSON.stringify(entry)}
export function render(props) { return renderToStaticMarkup(React.createElement(Component, props)) }`,
      resolveDir: SRC,
      loader: 'js',
    },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    loader: { '.js': 'jsx' },
    logLevel: 'silent',
    plugins: [{
      name: 'src-alias',
      setup(build) {
        build.onResolve({ filter: /^@\// }, (args) => {
          if (Object.hasOwn(stubs, args.path)) return { path: args.path, namespace: 'stub' }
          const base = path.join(SRC, args.path.slice(2))
          for (const candidate of [base, `${base}.js`, `${base}.mjs`, path.join(base, 'index.js')]) {
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return { path: candidate }
          }
          return { errors: [{ text: `找不到模組 ${args.path}` }] }
        })
        build.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: stubs[args.path], loader: 'js' }))
      },
    }],
  })
  const file = path.join(os.tmpdir(), `render-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.cjs`)
  fs.writeFileSync(file, result.outputFiles[0].text)
  try {
    return createRequire(file)(file)
  } finally {
    fs.rmSync(file, { force: true })
  }
}
