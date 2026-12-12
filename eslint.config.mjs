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
      "no-restricted-imports": ["error", {
        paths: [{
          name: "@supabase/supabase-js",
          importNames: ["createClient"],
          message: "請改用 '@/lib/server/supabaseAdmin'（伺服器端）或 '@/lib/client/supabase'（前端）。",
        }],
      }],
    },
  },
];

export default eslintConfig;
