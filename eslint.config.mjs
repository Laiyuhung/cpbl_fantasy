import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals"),
  {
    // 伺服器端一律用 '@/lib/server/supabaseAdmin'，前端用 '@/lib/client/supabase'，不要在其他檔案自己 createClient
    files: ["src/**/*.js"],
    ignores: ["src/lib/client/supabase.js", "src/lib/server/supabaseAdmin.js"],
    rules: {
      // 用到沒 import 的名稱（例如重構時漏補 import）要在 lint 就擋下，不能等到執行時才 ReferenceError（add-drop 曾因此回 500）
      "no-undef": "error",
      "no-restricted-imports": ["error", {
        paths: [{
          name: "@supabase/supabase-js",
          importNames: ["createClient"],
          message: "請改用 '@/lib/server/supabaseAdmin'（伺服器端）或 '@/lib/client/supabase'（前端）。",
        }],
      }],
    },
  },
  // ── 領域的依賴方向（規範：docs/architecture/domains.md）──
  // 1. 已遷移領域的 route（目前：trade）不直接碰資料庫，只能 import 領域的 index.js
  {
    files: ["src/app/api/trade/**/*.js"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [
          { name: "@/lib/server/supabaseAdmin", message: "已遷移到領域的 route 不直接用 supabaseAdmin，請呼叫 '@/lib/server/domains/<領域>' 的函式。" },
          { name: "@supabase/supabase-js", importNames: ["createClient"], message: "請改用領域的 repo。" },
        ],
        patterns: [
          { group: ["@/lib/server/domains/*/*"], message: "route 只能 import 領域的 index（'@/lib/server/domains/<領域>'），不能直接用它的 service／repo。" },
        ],
      }],
    },
  },
  // 2. 領域之間只能透過對方的 index.js，不能直接 import 對方的 service／repo
  {
    files: ["src/lib/server/domains/**/*.js"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "@supabase/supabase-js", importNames: ["createClient"], message: "請改用 '@/lib/server/supabaseAdmin'。" }],
        patterns: [
          { group: ["@/lib/server/domains/*/*", "../*/repo", "../*/repo.js", "../*/service", "../*/service.js"], message: "跨領域只能 import 對方的 index（'@/lib/server/domains/<領域>'）。" },
        ],
      }],
    },
  },
  // 3. 前端頁面與元件不要自己寫 fetch('/api/...')，改用 src/lib/client 的 API 模組（先警告；某個領域的頁面都改完後再升為 error）
  {
    files: ["src/app/**/*.js", "src/components/**/*.js", "src/hooks/**/*.js"],
    ignores: ["src/app/api/**"],
    rules: {
      "no-restricted-syntax": ["warn",
        { selector: "CallExpression[callee.name='fetch'][arguments.0.type='Literal'][arguments.0.value=/^\\x2fapi\\x2f/]", message: "請改用 src/lib/client 的 API 模組（apiFetch／領域 client），不要在頁面裡直接寫 fetch('/api/...')。" },
        { selector: "CallExpression[callee.name='fetch'][arguments.0.type='TemplateLiteral'][arguments.0.quasis.0.value.raw=/^\\x2fapi\\x2f/]", message: "請改用 src/lib/client 的 API 模組（apiFetch／領域 client），不要在頁面裡直接寫 fetch('/api/...')。" },
      ],
    },
  },
];

export default eslintConfig;
