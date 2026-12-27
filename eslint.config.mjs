import { dirname, relative, resolve } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

// 以專案相對路徑檢查依賴，讓 @/、相對路徑與有無 .js 得到相同結果。
const domainImports = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const file = context.filename;
    const projectPath = (path) => relative(__dirname, path).replaceAll("\\", "/").replace(/\.js$/, "");
    const domainOf = (path) => /^src\/lib\/server\/domains\/([^/]+)(?:\/(.+))?$/.exec(path);
    const source = domainOf(projectPath(file));

    function check(node) {
      const spec = node?.type === "TemplateLiteral" && !node.expressions.length
        ? node.quasis[0].value.cooked : node?.value;
      if (typeof spec !== "string" || !/^(?:@|\.{1,2})\//.test(spec)) return;
      const target = projectPath(spec.startsWith("@/")
        ? resolve(__dirname, "src", spec.slice(2))
        : resolve(dirname(file), spec));
      const dest = domainOf(target);
      if (target === "src/lib/server/supabaseAdmin" && source?.[2] !== "repo") {
        context.report({ node, message: "已遷移領域只有 repo.js 能直接使用 supabaseAdmin。" });
      } else if (dest && source?.[1] !== dest[1] && dest[2] && dest[2] !== "index") {
        context.report({ node, message: "route 與其他領域只能透過領域的 index.js 呼叫。" });
      } else if (source?.[2] === "repo" && dest?.[1] === source[1] && dest[2] === "service") {
        context.report({ node, message: "repo.js 不可反向依賴 service.js。" });
      } else if (source && target.startsWith("src/app/api/")) {
        context.report({ node, message: "領域程式不可反向依賴 route。" });
      }
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      "CallExpression[callee.name='require']": (node) => check(node.arguments[0]),
    };
  },
};

// 前端已改用 client/api/<領域>.js 的領域：頁面與元件裡再直接 fetch 這些網址就是 error（規範第 5 條）。
// 網址裡的變數（${leagueId} 等）會先換成 :x 再比對；遷移一個領域就在這裡加一行。
const CLIENT_API_DOMAINS = {
  trade: [/^\/api\/trade(?:[/?]|$)/],
  roster: [
    /^\/api\/league\/[^/?]+\/(?:acquisitions|ownership|roster|transaction|transactions|weekly-ip)(?:[/?]|$)/,
    /^\/api\/(?:waiver_claims|watched)(?:[/?]|$)/,
  ],
  draft: [
    /^\/api\/league\/[^/?]+\/(?:draft|draft-picks|draft-reset)(?:[/?]|$)/,
    /^\/api\/draft-timeline(?:[/?]|$)/,
  ],
  matchup: [/^\/api\/league\/[^/?]+\/matchups(?:[/?]|$)/],
  standings: [
    /^\/api\/league\/[^/?]+\/(?:standings|rankings|team-rankings|final-standings|record-book|playoff-matchups|playoff-plan|finalized)(?:[/?]|$)/,
    /^\/api\/history(?:[/?:]|$)/, // 歷史賽季（#318）；`/api/history${query}` 會變成 /api/history:x，也要擋
  ],
  membership: [
    /^\/api\/league\/[^/?]+\/(?:member|invite|invites|join|join-requests|renew-info)(?:[/?]|$)/,
    /^\/api\/(?:managers|invites|create_league_quota|transfer-requests)(?:[/?]|$)/,
  ],
};

const clientFetchDomains = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const urlOf = (node) => {
      if (node?.type === "Literal" && typeof node.value === "string") return node.value;
      if (node?.type === "TemplateLiteral") return node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(":x");
      return null;
    };
    return {
      "CallExpression[callee.name='fetch']"(node) {
        const url = urlOf(node.arguments[0]);
        if (!url || !url.startsWith("/api/")) return;
        for (const [domain, patterns] of Object.entries(CLIENT_API_DOMAINS)) {
          if (patterns.some((re) => re.test(url))) {
            context.report({ node, message: `${domain} 領域的 API 請改用 src/lib/client/api/${domain}.js，不要在頁面裡直接 fetch。` });
            return;
          }
        }
      },
    };
  },
};

const eslintConfig = [
  // 建置輸出與暫存驗證用的打包檔不是原始碼，不要掃（否則 `eslint .` 會出現數百筆來自 .next／demo-media 的訊息）；.wt_* 是開發時放在專案內的 git worktree（各有自己的一份 src）
  { ignores: [".next/**", ".open-next/**", ".wrangler/**", "demo-media/**", "node_modules/**", ".wt_*/**"] },
  ...compat.extends("next/core-web-vitals"),
  {
    // 伺服器端一律用 '@/lib/server/supabaseAdmin'，前端用 '@/lib/client/supabase'，不要在其他檔案自己 createClient
    files: ["src/**/*.js"],
    ignores: ["src/lib/client/supabase.js", "src/lib/server/supabaseAdmin.js"],
    rules: {
      // 用到沒 import 的名稱（例如重構時漏補 import）要在 lint 就擋下，不能等到執行時才 ReferenceError（add-drop 曾因此回 500）
      "no-undef": "error",
      // 不要把除錯用的 console.log 留在正式程式碼（使用者的瀏覽器開發者工具看得到）；console.error／warn 可以。真的需要的診斷請用只在開發環境輸出的 debugLog
      "no-console": ["error", { allow: ["error", "warn"] }],
      // effect／memo 的相依陣列少列變數會用到舊值或漏更新（#408 已清到 0 個）。刻意不列的要用 eslint-disable-next-line 並寫明原因
      "react-hooks/exhaustive-deps": "error",
      // 不要用瀏覽器內建的 alert／confirm（手機 PWA 上樣式不一致、長文字被截斷、不能套用主題）：要確認用 useConfirm（@/lib/client/useConfirm），提示用 notify（@/lib/client/notice）
      "no-alert": "error",
      "no-restricted-imports": ["error", {
        paths: [{
          name: "@supabase/supabase-js",
          importNames: ["createClient"],
          message: "請改用 '@/lib/server/supabaseAdmin'（伺服器端）或 '@/lib/client/supabase'（前端）。",
        }, {
          // push／replace 要先通知換頁進度條（點了卡片、按鈕後才有「已經點到了」的回饋）
          name: "next/navigation",
          importNames: ["useRouter"],
          message: "請改用 import { useRouter } from '@/lib/client/navigation'（行為相同，多了換頁進度條）。",
        }],
      }],
    },
  },
  // ── 領域的依賴方向（規範：docs/architecture/domains.md）──
  // 1–2. 已遷移的 route 與各領域共用同一份依賴規則，保留全域 createClient 限制。
  {
    files: [
      "src/app/api/trade/**/*.js",
      // adminLeague（#322）：後台聯盟與經理管理的 10 支 route
      "src/app/api/admin/leagues/**/*.js",
      "src/app/api/admin/managers/**/*.js",
      "src/app/api/admin/quota/**/*.js",
      "src/lib/server/domains/**/*.js",
      // membership（#319）：成員、邀請、加入申請、續開、建立聯盟額度、接手隊伍請求
      "src/app/api/league/*/{member,invite,invites,join,join-requests,renew-info}/**/*.js",
      "src/app/api/invites/**/*.js", "src/app/api/managers/**/*.js", "src/app/api/create_league_quota/**/*.js", "src/app/api/transfer-requests/**/*.js",
      // leagueRead／player（#320）
      "src/app/api/league/*/route.js", "src/app/api/league/*/{overview,settings,roster,players}-bootstrap/**/*.js",
      "src/app/api/league/*/player-{basic,detail}/**/*.js", "src/app/api/public-leagues/**/*.js",
      "src/app/api/playerStats/**/*.js", "src/app/api/playerslist/**/*.js", "src/app/api/player-names/**/*.js", "src/app/api/starting-status/**/*.js",
      // adminCpbl（#321）：已遷移的 route 與呼叫它的排程入口
      "src/app/api/admin/cpbl-box-games/**/*.js", "src/app/api/admin/cpbl-live/**/*.js",
      "src/app/api/cpbl/**/*.js", "src/app/api/cron/cpbl-ingest/**/*.js",
      "src/app/api/admin/cpbl-schedule/**/*.js", "src/app/api/admin/cpbl-transactions/**/*.js",
      "src/app/api/admin/players/**/*.js", "src/app/api/admin/starting-lineup/**/*.js", "src/app/api/admin/starting-pitcher/**/*.js",
      "src/app/api/admin/stats-entry/**/*.js", "src/app/api/admin/stats-entry-log/**/*.js", "src/app/api/admin/update-matchup-scores/**/*.js",
      "src/app/api/batting-insert/**/*.js", "src/app/api/pitching-insert/**/*.js",
      // standings（#318）：排名、季後賽、紀錄簿與歷史賽季
      "src/app/api/league/*/{standings,rankings,team-rankings,final-standings,record-book,playoff-matchups,playoff-plan,finalized}/**/*.js",
      "src/app/api/history/**/*.js",
    ],
    plugins: { architecture: { rules: { "domain-imports": domainImports } } },
    rules: { "architecture/domain-imports": "error" },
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
  // 4. 已遷移的領域（CLIENT_API_DOMAINS）升為 error：頁面、元件、hook 都不能再直接 fetch 這些網址
  //    後台（src/app/admin、components/admin）另外遷移，暫時只受上面的警告規則
  {
    files: ["src/app/**/*.js", "src/components/**/*.js", "src/hooks/**/*.js"],
    ignores: ["src/app/api/**", "src/app/admin/**", "src/components/admin/**"],
    plugins: { "client-api": { rules: { "domain-fetch": clientFetchDomains } } },
    rules: { "client-api/domain-fetch": "error" },
  },
];

export default eslintConfig;
