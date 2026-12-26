/**
 * Base de Projetos (Blueprint v3.3) — Modos "Novo Projeto" e "Atualizar Projeto",
 * 8 peças independentes, orçamento de tokens e gerador de script inicial (.py).
 */

import { slugify } from "./utils.js";

const BP_STORAGE_KEY = "ai_center_blueprint_v2";
const BP_BASE_STORAGE_KEY = "ai_center_blueprint_base_v2";
const BP_BACKUP_KEY = "ai_center_blueprint_v2_backup";
const FETCH_TIMEOUT_MS = 5000;

const STARTER_TOKENS_CSS = "/* ==========================================================================\n   __PROJECT_NAME__ · Design Tokens (9 Temas, WCAG AA, Modo Vidro) · Design Tokens (9 Temas, Escala Tipográfica, Contraste AA)\n   ========================================================================== */\n\n:root,\nhtml[data-theme=\"amoled\"] {\n  --font-system: \"Inter\", system-ui, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif;\n  --font-serif: Georgia, \"Iowan Old Style\", \"Palatino Linotype\", serif;\n  --font-mono: \"JetBrains Mono\", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;\n  --font: var(--font-system);\n\n  --fs-xs: 0.72rem;\n  --fs-sm: 0.8rem;\n  --fs-md: 0.9rem;\n\n  --ease: cubic-bezier(0.25, 1, 0.5, 1);\n  --ease-spring: cubic-bezier(0.22, 1, 0.36, 1);\n  --sidebar-width: 264px;\n  --sidebar-rail: 70px;\n\n  --radius-sm: 8px;\n  --radius-md: 12px;\n  --radius-lg: 16px;\n  --radius-xl: 20px;\n\n  /* Padrão: Meia-Noite (AMOLED) */\n  --bg-page: #000000;\n  --bg-surface: #0b0d12;\n  --bg-surface-alt: #13161f;\n  --bg-hover: #1c202d;\n  --sidebar-base: #06080c;\n\n  --border-color: rgba(255, 255, 255, 0.085);\n  --border-strong: rgba(255, 255, 255, 0.18);\n\n  --text-primary: #f8fafc;\n  --text-secondary: #b4bece;\n  --text-muted: #76839a;\n\n  --glow-1: rgba(37, 99, 235, 0.08);\n  --glow-2: rgba(56, 189, 248, 0.05);\n  --sidebar-glow: var(--accent);\n\n  --accent: #2563eb;\n  --accent-hover: color-mix(in srgb, var(--accent) 84%, #ffffff);\n  --accent-text: color-mix(in srgb, var(--accent) 72%, #ffffff);\n  --accent-soft: color-mix(in srgb, var(--accent) 16%, transparent);\n  --accent-border: color-mix(in srgb, var(--accent) 52%, transparent);\n  --accent-contrast: #ffffff;\n\n  --success: #4ade80;\n  --success-fill: #22c55e;\n  --success-soft: rgba(34, 197, 94, 0.14);\n\n  --warning: #fbbf24;\n  --warning-fill: #f59e0b;\n  --warning-soft: rgba(245, 158, 11, 0.14);\n\n  --danger: #f87171;\n  --danger-fill: #ef4444;\n  --danger-soft: rgba(239, 68, 68, 0.14);\n\n  --star-color: #f59e0b;\n\n  --shadow-sm: 0 2px 12px rgba(0, 0, 0, 0.32);\n  --shadow-md: 0 18px 46px rgba(0, 0, 0, 0.62);\n\n  --select-chevron: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\");\n\n  scrollbar-color: var(--border-strong) transparent;\n}\n\n/* ==================== TEMAS ESCUROS ==================== */\nhtml[data-theme=\"dark\"] {\n  --bg-page: #090b13;\n  --bg-surface: #11141f;\n  --bg-surface-alt: #181c2b;\n  --bg-hover: #21273b;\n  --sidebar-base: #0d1019;\n  --border-color: rgba(148, 163, 184, 0.14);\n  --border-strong: rgba(148, 163, 184, 0.28);\n  --text-primary: #eef2ff;\n  --text-secondary: #9aa7c2;\n  --text-muted: #6c7894;\n  --glow-1: rgba(56, 189, 248, 0.10);\n  --glow-2: rgba(99, 102, 241, 0.08);\n  --sidebar-glow: #38bdf8;\n}\n\nhtml[data-theme=\"nord\"] {\n  --bg-page: #1e232e;\n  --bg-surface: #252b38;\n  --bg-surface-alt: #2e3440;\n  --bg-hover: #3b4252;\n  --sidebar-base: #212632;\n  --border-color: rgba(216, 222, 233, 0.12);\n  --border-strong: rgba(216, 222, 233, 0.24);\n  --text-primary: #eceff4;\n  --text-secondary: #b9c3d4;\n  --text-muted: #8492aa;\n  --glow-1: rgba(136, 192, 208, 0.10);\n  --glow-2: rgba(129, 161, 193, 0.08);\n  --sidebar-glow: #88c0d0;\n}\n\nhtml[data-theme=\"dracula\"] {\n  --bg-page: #21222c;\n  --bg-surface: #282a36;\n  --bg-surface-alt: #343746;\n  --bg-hover: #44475a;\n  --sidebar-base: #242631;\n  --border-color: rgba(248, 248, 242, 0.12);\n  --border-strong: rgba(189, 147, 249, 0.30);\n  --text-primary: #f8f8f2;\n  --text-secondary: #c4c9df;\n  --text-muted: #8b94bd;\n  --glow-1: rgba(189, 147, 249, 0.12);\n  --glow-2: rgba(255, 121, 198, 0.08);\n  --sidebar-glow: #bd93f9;\n}\n\nhtml[data-theme=\"forest\"] {\n  --bg-page: #101c17;\n  --bg-surface: #162620;\n  --bg-surface-alt: #1d3129;\n  --bg-hover: #253f35;\n  --sidebar-base: #12201a;\n  --border-color: rgba(167, 243, 208, 0.12);\n  --border-strong: rgba(167, 243, 208, 0.25);\n  --text-primary: #ecfdf5;\n  --text-secondary: #a7c7b9;\n  --text-muted: #6f9484;\n  --glow-1: rgba(52, 211, 153, 0.10);\n  --glow-2: rgba(16, 185, 129, 0.07);\n  --sidebar-glow: #34d399;\n}\n\nhtml[data-theme=\"espresso\"] {\n  --bg-page: #1d1612;\n  --bg-surface: #271e19;\n  --bg-surface-alt: #322720;\n  --bg-hover: #40322a;\n  --sidebar-base: #211914;\n  --border-color: rgba(253, 230, 138, 0.12);\n  --border-strong: rgba(253, 230, 138, 0.24);\n  --text-primary: #faf3ea;\n  --text-secondary: #cbb9a7;\n  --text-muted: #98826e;\n  --glow-1: rgba(245, 158, 11, 0.10);\n  --glow-2: rgba(217, 119, 6, 0.07);\n  --sidebar-glow: #f59e0b;\n}\n\n/* ==================== TEMAS CLAROS (ANTI-BRILHO + CONTRASTE AA) ==================== */\nhtml:not(.dark-mode) {\n  --bg-page: #e3eaf6;\n  --bg-surface: #f1f5fc;\n  --bg-surface-alt: #e6eef9;\n  --bg-hover: #d8e3f4;\n  --sidebar-base: #ebf0f9;\n\n  --border-color: rgba(15, 23, 42, 0.12);\n  --border-strong: rgba(15, 23, 42, 0.24);\n\n  --text-primary: #131c2e;\n  --text-secondary: #3d4d66;\n  --text-muted: #526075;\n\n  --glow-1: rgba(37, 99, 235, 0.09);\n  --glow-2: rgba(14, 165, 233, 0.07);\n\n  --accent-hover: color-mix(in srgb, var(--accent) 84%, #000000);\n  --accent-text: color-mix(in srgb, var(--accent) 84%, #0f172a);\n  --accent-soft: color-mix(in srgb, var(--accent) 13%, transparent);\n  --accent-border: color-mix(in srgb, var(--accent) 36%, transparent);\n\n  --success: #15803d;\n  --success-fill: #16a34a;\n  --success-soft: rgba(22, 163, 74, 0.13);\n\n  --warning: #b45309;\n  --warning-fill: #d97706;\n  --warning-soft: rgba(217, 119, 6, 0.14);\n\n  --danger: #b91c1c;\n  --danger-fill: #dc2626;\n  --danger-soft: rgba(220, 38, 38, 0.12);\n\n  --star-color: #d97706;\n\n  --shadow-sm: 0 2px 10px rgba(15, 23, 42, 0.06);\n  --shadow-md: 0 18px 42px rgba(15, 23, 42, 0.16);\n\n  --select-chevron: url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2343536d' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\");\n  --sidebar-glow: #2563eb;\n}\n\nhtml[data-theme=\"sepia\"] {\n  --bg-page: #ebe2d0;\n  --bg-surface: #f6efe0;\n  --bg-surface-alt: #ede3cf;\n  --bg-hover: #e1d4bc;\n  --sidebar-base: #f0e7d5;\n  --border-color: rgba(68, 51, 32, 0.14);\n  --border-strong: rgba(68, 51, 32, 0.26);\n  --text-primary: #2a2015;\n  --text-secondary: #52412e;\n  --text-muted: #695742;\n  --glow-1: rgba(180, 83, 9, 0.09);\n  --glow-2: rgba(217, 119, 6, 0.06);\n  --sidebar-glow: #b45309;\n}\n\nhtml[data-theme=\"mint\"] {\n  --bg-page: #dfeee7;\n  --bg-surface: #eff7f3;\n  --bg-surface-alt: #e3f1ea;\n  --bg-hover: #d3e7dd;\n  --sidebar-base: #e7f3ed;\n  --border-color: rgba(15, 52, 42, 0.12);\n  --border-strong: rgba(15, 52, 42, 0.24);\n  --text-primary: #102a23;\n  --text-secondary: #315248;\n  --text-muted: #4a6b61;\n  --glow-1: rgba(13, 148, 136, 0.10);\n  --glow-2: rgba(16, 185, 129, 0.07);\n  --sidebar-glow: #0d9488;\n}\n\n/* ==================== CORES DE DESTAQUE (ACCENTS) ==================== */\nhtml[data-accent=\"blue\"]    { --accent: #2563eb; }\nhtml[data-accent=\"cyan\"]    { --accent: #0ea5e9; }\nhtml[data-accent=\"violet\"]  { --accent: #7c3aed; }\nhtml[data-accent=\"emerald\"] { --accent: #10b981; }\nhtml[data-accent=\"amber\"]   { --accent: #d97706; }\nhtml[data-accent=\"rose\"]    { --accent: #e11d48; }\n\n/* ==================== TIPOGRAFIA, ESCALA & CANTOS ==================== */\nhtml[data-font-family=\"system\"] { --font: var(--font-system); }\nhtml[data-font-family=\"serif\"]  { --font: var(--font-serif); }\nhtml[data-font-family=\"mono\"]   { --font: var(--font-mono); }\n\nhtml[data-font-scale=\"small\"]  { font-size: 14.5px; }\nhtml[data-font-scale=\"normal\"] { font-size: 16px; }\nhtml[data-font-scale=\"large\"]  { font-size: 17.5px; }\n\nhtml[data-radius=\"sharp\"] {\n  --radius-sm: 4px;\n  --radius-md: 6px;\n  --radius-lg: 9px;\n  --radius-xl: 12px;\n}\n\nhtml[data-radius=\"round\"] {\n  --radius-sm: 11px;\n  --radius-md: 16px;\n  --radius-lg: 22px;\n  --radius-xl: 26px;\n}\n\n/* ==================== BASE GLOBAL ==================== */\n*,\n*::before,\n*::after {\n  box-sizing: border-box;\n  scrollbar-width: thin;\n}\n\nhtml,\nbody {\n  margin: 0;\n  padding: 0;\n  background-color: var(--bg-page);\n}\n\n@media (min-width: 900px) {\n  html {\n    scrollbar-gutter: stable;\n  }\n}\n\nbody {\n  min-height: 100dvh;\n  font-family: var(--font);\n  font-size: var(--fs-md);\n  line-height: 1.5;\n  color: var(--text-primary);\n  background: var(--bg-page);\n  -webkit-font-smoothing: antialiased;\n  transition: background-color 0.22s ease, color 0.22s ease;\n}\n\nhtml:not([data-theme=\"amoled\"]) body {\n  background:\n    radial-gradient(64rem 28rem at 14% -8%, var(--glow-1), transparent 65%),\n    radial-gradient(56rem 26rem at 88% -6%, var(--glow-2), transparent 65%),\n    var(--bg-page);\n}\n\nh1, h2, h3, h4, p { margin: 0; }\nbutton, input, select, textarea { font: inherit; color: inherit; }\na { color: var(--accent-text); text-decoration: none; }\n::selection { background: var(--accent); color: var(--accent-contrast); }\n:focus-visible { outline: 2px solid var(--accent-text); outline-offset: 2px; }\n\n.svg-sprite { position: absolute; width: 0; height: 0; overflow: hidden; }\n.icon { width: 1.12em; height: 1.12em; flex-shrink: 0; }\n.icon-flip { transform: rotate(180deg); }\n.icon-flip-v { transform: rotate(180deg); }\n\nhtml.dark-mode .when-light,\nhtml:not(.dark-mode) .when-dark { display: none; }\n.theme-icon { display: inline-flex; align-items: center; }\n\nkbd {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  padding: 0.1rem 0.42rem;\n  font-family: var(--font-mono);\n  font-size: var(--fs-xs);\n  font-weight: 600;\n  color: var(--text-muted);\n  background: var(--bg-surface-alt);\n  border: 1px solid var(--border-color);\n  border-radius: 5px;\n  line-height: 1.25;\n}\n\n.hidden { display: none !important; }\n\nhtml[data-motion=\"reduced\"] *,\nhtml[data-motion=\"reduced\"] *::before,\nhtml[data-motion=\"reduced\"] *::after {\n  animation: none !important;\n  transition: none !important;\n  scroll-behavior: auto !important;\n}\n\n@media (prefers-reduced-motion: reduce) {\n  *, *::before, *::after {\n    animation: none !important;\n    transition: none !important;\n    scroll-behavior: auto !important;\n  }\n}\n\n/* ==================== MODO VIDRO / BLUR OPCIONAL ==================== */\nbody.glass-cards .card,\nbody.glass-cards .panel,\nbody.glass-cards .modal-dialog {\n  background: color-mix(in srgb, var(--bg-surface) 78%, transparent);\n  backdrop-filter: blur(12px);\n}\n\n/* ==================== CAMADAS Z-INDEX & DURAÇÕES ==================== */\n:root {\n  --dur-fast: 140ms;\n  --dur-base: 200ms;\n  --dur-slow: 280ms;\n  --z-base: 1;\n  --z-raised: 5;\n  --z-sticky: 20;\n  --z-sidebar: 40;\n  --z-dropdown: 65;\n  --z-modal: 70;\n  --z-toast: 90;\n  --z-tooltip: 95;\n  --z-splash: 120;\n}\n";
const STARTER_MANAGE_PY = "#!/usr/bin/env python3\n\"\"\"\n__PROJECT_NAME__ — CLI Local Seguro (manage.py)\nComandos:\n    python3 manage.py serve [--port 8095] [--no-open]\n    python3 manage.py validate\n    python3 manage.py deploy -m \"(v0.1) feat(init): estrutura inicial\"\n\"\"\"\n\nfrom __future__ import annotations\n\nimport argparse\nimport errno\nimport functools\nimport http.server\nimport json\nimport platform\nimport posixpath\nimport re\nimport socket\nimport socketserver\nimport subprocess\nimport sys\nimport urllib.parse\nimport webbrowser\nfrom pathlib import Path\n\nROOT_DIR = Path(__file__).resolve().parent\nALLOWED_SERVE_FILES = {\"/index.html\", \"/manifest.webmanifest\", \"/manifest.json\", \"/sw.js\"}\nALLOWED_SERVE_PREFIXES = (\"/css/\", \"/js/\", \"/data/\", \"/assets/\")\nDEPLOY_PATHS = (\n    \"index.html\",\n    \"manifest.webmanifest\",\n    \"sw.js\",\n    \"css\",\n    \"js\",\n    \"data\",\n    \"assets\",\n    \"README.md\",\n    \"AGENTS.md\",\n    \"PROJECT_STATE.md\",\n    \".gitignore\",\n    \".nojekyll\",\n)\nSAFE_HOST_RE = re.compile(r\"^(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::\\d{1,5})?$\", re.IGNORECASE)\n\n\nclass LocalThreadingServer(socketserver.ThreadingTCPServer):\n    allow_reuse_address = platform.system() != \"Windows\"\n    daemon_threads = True\n\n    def server_bind(self) -> None:\n        if platform.system() == \"Windows\" and hasattr(socket, \"SO_EXCLUSIVEADDRUSE\"):\n            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)\n        super().server_bind()\n\n\nclass SafeStaticHandler(http.server.SimpleHTTPRequestHandler):\n    def _valid_host(self) -> bool:\n        return bool(SAFE_HOST_RE.match((self.headers.get(\"Host\") or \"\").strip()))\n\n    def _allowed_path(self) -> bool:\n        raw = urllib.parse.urlsplit(self.path).path\n        norm = posixpath.normpath(urllib.parse.unquote(raw))\n        if norm == \"/\":\n            return True\n        if any(seg.startswith(\".\") for seg in norm.split(\"/\") if seg):\n            return False\n        if norm in ALLOWED_SERVE_FILES:\n            return True\n        return any(norm.startswith(p) and not norm.endswith(\"/\") for p in ALLOWED_SERVE_PREFIXES)\n\n    def _guard(self) -> bool:\n        if not self._valid_host():\n            self.send_error(403, \"Forbidden Host\")\n            return False\n        if not self._allowed_path():\n            self.send_error(403, \"Forbidden Path\")\n            return False\n        return True\n\n    def do_GET(self) -> None:\n        if self._guard():\n            super().do_GET()\n\n    def do_HEAD(self) -> None:\n        if self._guard():\n            super().do_HEAD()\n\n    def list_directory(self, path):  # noqa: ANN001, ANN201\n        self.send_error(403, \"Directory listing disabled\")\n        return None\n\n    def end_headers(self) -> None:\n        self.send_header(\"Cache-Control\", \"no-store, no-cache, must-revalidate, max-age=0\")\n        self.send_header(\"X-Content-Type-Options\", \"nosniff\")\n        super().end_headers()\n\n\ndef cmd_serve(args: argparse.Namespace) -> None:\n    handler = functools.partial(SafeStaticHandler, directory=str(ROOT_DIR))\n    for offset in range(50):\n        port = args.port + offset\n        try:\n            httpd = LocalThreadingServer((\"127.0.0.1\", port), handler)\n            break\n        except OSError as exc:\n            if exc.errno in (errno.EADDRINUSE, 10048, 10013):\n                continue\n            raise\n    else:\n        sys.exit(\"[ERRO] Nenhuma porta livre encontrada.\")\n\n    url = f\"http://127.0.0.1:{port}\"\n    with httpd:\n        print(f\"[__PROJECT_SLUG__] Servidor local seguro ativo em {url}\")\n        if not args.no_open:\n            webbrowser.open(url)\n        try:\n            httpd.serve_forever()\n        except KeyboardInterrupt:\n            print(\"\\n[OK] Servidor encerrado.\")\n\n\ndef cmd_validate(_args: argparse.Namespace) -> None:\n    errors = []\n    data_dir = ROOT_DIR / \"data\"\n    if data_dir.exists():\n        for jf in sorted(data_dir.glob(\"*.json\")):\n            try:\n                json.loads(jf.read_text(encoding=\"utf-8\"))\n            except Exception as exc:\n                errors.append(f\"{jf.name}: {exc}\")\n    if errors:\n        for e in errors:\n            print(f\"[ERRO] {e}\")\n        sys.exit(1)\n    print(\"[OK] Validação concluída sem erros.\")\n\n\ndef run_git(git_args: list[str]) -> subprocess.CompletedProcess:\n    return subprocess.run([\"git\", *git_args], cwd=str(ROOT_DIR), text=True, capture_output=True)\n\n\ndef cmd_deploy(args: argparse.Namespace) -> None:\n    cmd_validate(args)\n    if not (ROOT_DIR / \".git\").exists():\n        sys.exit(\"[ERRO] Repositório Git não inicializado.\")\n    branch = run_git([\"rev-parse\", \"--abbrev-ref\", \"HEAD\"]).stdout.strip()\n    if not branch or branch == \"HEAD\":\n        sys.exit(\"[ERRO] HEAD solto (detached HEAD). Faz checkout de um branch primeiro.\")\n    targets = [p for p in DEPLOY_PATHS if (ROOT_DIR / p).exists()]\n    run_git([\"add\", \"--all\", \"--\", *targets])\n    if run_git([\"diff\", \"--cached\", \"--name-only\"]).stdout.strip():\n        res = run_git([\"commit\", \"-m\", args.message])\n        if res.returncode != 0:\n            sys.exit(res.stderr.strip())\n        print(f\"[OK] Commit criado em {branch}: {args.message}\")\n    res_push = run_git([\"push\", \"-u\", \"origin\", branch])\n    if res_push.returncode != 0:\n        sys.exit(res_push.stderr.strip())\n    print(f\"[OK] Push concluído para origin/{branch}.\")\n\n\ndef main() -> None:\n    parser = argparse.ArgumentParser(description=__PROJECT_NAME_DESC__)\n    sub = parser.add_subparsers(dest=\"cmd\", required=True)\n    p_s = sub.add_parser(\"serve\")\n    p_s.add_argument(\"--port\", type=int, default=8095)\n    p_s.add_argument(\"--no-open\", action=\"store_true\")\n    p_s.set_defaults(func=cmd_serve)\n    p_v = sub.add_parser(\"validate\")\n    p_v.set_defaults(func=cmd_validate)\n    p_d = sub.add_parser(\"deploy\")\n    p_d.add_argument(\"-m\", \"--message\", required=True)\n    p_d.set_defaults(func=cmd_deploy)\n    args = parser.parse_args()\n    args.func(args)\n\n\nif __name__ == \"__main__\":\n    main()\n";

let defaultBlueprint = null;
let defaultBlueprintSerialized = "";
let bpState = {
  version: "3.3.0",
  core: { id: "core", name: "Base Obrigatória", icon: "#i-cpu", shortDesc: "", content: "" },
  profiles: [],
  modules: [],
  updatePresets: [],
  selection: {
    mode: "new", // "new" | "update"
    profileId: "webapp-pwa",
    moduleIds: [],
    updateModuleIds: ["themes-design", "animations"],
    projectName: "",
    projectGoal: "",
    updateProjectName: "",
    updateNotes: "",
    targetToolId: "",
    previewTab: "prompt", // "prompt" | "rules"
  },
  customBlocks: {},
};

const listeners = new Set();
const storageErrorListeners = new Set();

export function onBlueprintStorageError(fn) {
  storageErrorListeners.add(fn);
  return () => storageErrorListeners.delete(fn);
}

function notifyStorageError(err) {
  for (const fn of storageErrorListeners) fn(err);
}

function notify(meta = null) {
  for (const fn of listeners) fn(getBlueprintState(), meta);
}

export function subscribeBlueprint(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getBlueprintState() {
  return bpState;
}

export function estimateTokens(text = "") {
  const clean = String(text || "").trim();
  if (!clean) return 0;
  return Math.ceil(clean.length / 3.8);
}

export function getTokenBudgetMeta(tokens) {
  if (tokens <= 650) return { level: "light", label: "Muito curto", icon: "#i-zap" };
  if (tokens <= 1250) return { level: "balanced", label: "Tamanho ideal", icon: "#i-check" };
  return { level: "heavy", label: "Mais longo", icon: "#i-alert-triangle" };
}

function applyCustomOverrides(baseData, customBlocks = {}) {
  const merged = structuredClone(baseData);
  const overrideBlock = (blk) => {
    const ov = customBlocks && customBlocks[blk.id];
    if (!ov || typeof ov !== "object") return blk;
    return {
      ...blk,
      name: typeof ov.name === "string" && ov.name.trim() ? ov.name.trim() : blk.name,
      shortDesc: typeof ov.shortDesc === "string" ? ov.shortDesc.trim() : blk.shortDesc,
      content: typeof ov.content === "string" && ov.content.trim() ? ov.content.trim() : blk.content,
    };
  };

  merged.core = overrideBlock(merged.core);
  merged.profiles = (merged.profiles || []).map(overrideBlock);
  merged.modules = (merged.modules || []).map(overrideBlock);
  merged.updatePresets = Array.isArray(merged.updatePresets) ? merged.updatePresets : [];
  return merged;
}

function normalizeSelection(rawSel, data) {
  const profileIds = new Set((data.profiles || []).map((p) => p.id));
  const moduleIdsSet = new Set((data.modules || []).map((m) => m.id));
  const fallbackProfile = data.profiles?.[0]?.id || "webapp-pwa";
  const profileId = rawSel && profileIds.has(rawSel.profileId) ? rawSel.profileId : fallbackProfile;
  const profile = (data.profiles || []).find((p) => p.id === profileId);

  const rawMods = Array.isArray(rawSel?.moduleIds)
    ? rawSel.moduleIds.filter((id) => moduleIdsSet.has(id))
    : (profile?.defaultModules || []).filter((id) => moduleIdsSet.has(id));

  const rawUpdateMods = Array.isArray(rawSel?.updateModuleIds)
    ? rawSel.updateModuleIds.filter((id) => moduleIdsSet.has(id))
    : ["themes-design", "animations"].filter((id) => moduleIdsSet.has(id));

  return {
    mode: rawSel?.mode === "update" ? "update" : "new",
    profileId,
    moduleIds: Array.from(new Set(rawMods)),
    updateModuleIds: Array.from(new Set(rawUpdateMods)),
    projectName: typeof rawSel?.projectName === "string" ? rawSel.projectName : "",
    projectGoal: typeof rawSel?.projectGoal === "string" ? rawSel.projectGoal : "",
    updateProjectName: typeof rawSel?.updateProjectName === "string" ? rawSel.updateProjectName : "",
    updateNotes: typeof rawSel?.updateNotes === "string" ? rawSel.updateNotes : "",
    targetToolId: typeof rawSel?.targetToolId === "string" ? rawSel.targetToolId : "",
    previewTab: rawSel?.previewTab === "rules" ? "rules" : "prompt",
  };
}

function saveBlueprintBaseLocal(baseData) {
  if (!baseData) return false;
  try {
    const serialized = JSON.stringify(baseData);
    if (serialized === defaultBlueprintSerialized) return true;
    localStorage.setItem(BP_BASE_STORAGE_KEY, serialized);
    defaultBlueprintSerialized = serialized;
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar base offline do Blueprint:", err);
    notifyStorageError(err);
    return false;
  }
}

function readCachedBlueprintBase(legacyFallback = null) {
  try {
    const raw = localStorage.getItem(BP_BASE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.core && Array.isArray(parsed.profiles) && Array.isArray(parsed.modules)) {
        defaultBlueprintSerialized = raw;
        return parsed;
      }
    }
  } catch {
    // ignora
  }
  if (legacyFallback?.core && Array.isArray(legacyFallback.profiles) && Array.isArray(legacyFallback.modules)) {
    return legacyFallback;
  }
  return null;
}

function saveBlueprintLocal() {
  try {
    const payload = {
      version: bpState.version,
      selection: bpState.selection,
      customBlocks: bpState.customBlocks,
    };
    localStorage.setItem(BP_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch (err) {
    console.warn("[AI Center] Falha ao guardar Blueprint em localStorage:", err);
    notifyStorageError(err);
    return false;
  }
}

function readCachedBlueprint() {
  let raw = null;
  try {
    raw = localStorage.getItem(BP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    if (raw) {
      try {
        localStorage.setItem(BP_BACKUP_KEY, raw);
      } catch {
        // ignora
      }
    }
    return null;
  }
}

async function fetchRepoBlueprint() {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
  try {
    const res = await fetch("data/blueprint.json", {
      cache: "no-cache",
      signal: controller?.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || !data.core || !Array.isArray(data.profiles) || !Array.isArray(data.modules)) {
      throw new Error("Estrutura de data/blueprint.json inválida.");
    }
    return data;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function hydrateFromBase(baseData, savedPayload) {
  const customBlocks =
    savedPayload && savedPayload.customBlocks && typeof savedPayload.customBlocks === "object"
      ? savedPayload.customBlocks
      : {};
  const merged = applyCustomOverrides(baseData, customBlocks);
  const selection = normalizeSelection(savedPayload?.selection, merged);
  bpState = {
    version: merged.version || "3.3.0",
    core: merged.core,
    profiles: merged.profiles,
    modules: merged.modules,
    updatePresets: merged.updatePresets,
    selection,
    customBlocks,
  };
}

export async function initBlueprint() {
  const cached = readCachedBlueprint();
  const cachedBase = readCachedBlueprintBase(cached?.cachedBase);
  if (cachedBase) {
    defaultBlueprint = cachedBase;
    if (cached?.cachedBase) {
      saveBlueprintBaseLocal(cachedBase);
    }
    hydrateFromBase(cachedBase, cached);
    if (cached?.cachedBase) {
      saveBlueprintLocal();
    }
    notify();
    fetchRepoBlueprint()
      .then((repoBp) => {
        const nextSerialized = JSON.stringify(repoBp);
        if (nextSerialized === defaultBlueprintSerialized) return;
        defaultBlueprint = repoBp;
        saveBlueprintBaseLocal(repoBp);
        hydrateFromBase(repoBp, {
          selection: bpState.selection,
          customBlocks: bpState.customBlocks,
        });
        saveBlueprintLocal();
        notify();
      })
      .catch(() => {
        // mantém cache offline
      });
    return bpState;
  }

  try {
    defaultBlueprint = await fetchRepoBlueprint();
    saveBlueprintBaseLocal(defaultBlueprint);
    hydrateFromBase(defaultBlueprint, cached);
    saveBlueprintLocal();
    notify();
  } catch (err) {
    console.warn("[AI Center] Falha ao carregar data/blueprint.json:", err);
  }
  return bpState;
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== BP_STORAGE_KEY || !event.newValue) return;
    const synced = readCachedBlueprint();
    const base = defaultBlueprint || readCachedBlueprintBase(synced?.cachedBase);
    if (base && synced) {
      hydrateFromBase(base, synced);
      notify({ source: "storage" });
    }
  });
}

export function setBlueprintMode(mode) {
  const nextMode = mode === "update" ? "update" : "new";
  if (bpState.selection.mode === nextMode) return;
  bpState.selection = {
    ...bpState.selection,
    mode: nextMode,
    previewTab: "prompt",
  };
  saveBlueprintLocal();
  notify();
}

export function selectBlueprintProfile(profileId) {
  const profile = bpState.profiles.find((p) => p.id === profileId);
  if (!profile) return;
  bpState.selection = {
    ...bpState.selection,
    profileId: profile.id,
    moduleIds: Array.from(new Set(profile.defaultModules || [])),
  };
  saveBlueprintLocal();
  notify();
}

export function toggleBlueprintModule(moduleId) {
  const key = bpState.selection.mode === "update" ? "updateModuleIds" : "moduleIds";
  const current = new Set(bpState.selection[key] || []);
  if (current.has(moduleId)) current.delete(moduleId);
  else current.add(moduleId);
  bpState.selection = {
    ...bpState.selection,
    [key]: Array.from(current),
  };
  saveBlueprintLocal();
  notify();
}

export function applyUpdatePreset(moduleIds = []) {
  const valid = new Set(bpState.modules.map((m) => m.id));
  bpState.selection = {
    ...bpState.selection,
    mode: "update",
    updateModuleIds: Array.from(new Set(moduleIds.filter((id) => valid.has(id)))),
  };
  saveBlueprintLocal();
  notify();
}

export function updateBlueprintMeta(patch, { silent = false } = {}) {
  bpState.selection = { ...bpState.selection, ...patch };
  saveBlueprintLocal();
  if (!silent) notify();
}

export function updateBlueprintBlock(blockId, { name, shortDesc, content }) {
  const cleanContent = String(content || "").trim();
  if (!cleanContent) throw new Error("O conteúdo do bloco não pode ficar vazio.");
  bpState.customBlocks = {
    ...bpState.customBlocks,
    [blockId]: {
      name: String(name || "").trim(),
      shortDesc: String(shortDesc || "").trim(),
      content: cleanContent,
    },
  };
  const base = defaultBlueprint || {
    version: bpState.version,
    core: bpState.core,
    profiles: bpState.profiles,
    modules: bpState.modules,
    updatePresets: bpState.updatePresets,
  };
  hydrateFromBase(base, {
    selection: bpState.selection,
    customBlocks: bpState.customBlocks,
  });
  saveBlueprintLocal();
  notify();
}

export function hasCustomBlueprintBlocks() {
  return Object.keys(bpState.customBlocks || {}).length > 0;
}

export function resetBlueprintToDefaults() {
  if (!defaultBlueprint) return false;
  bpState.customBlocks = {};
  hydrateFromBase(defaultBlueprint, {
    selection: {
      ...bpState.selection,
      moduleIds:
        defaultBlueprint.profiles.find((p) => p.id === bpState.selection.profileId)?.defaultModules ||
        [],
    },
    customBlocks: {},
  });
  saveBlueprintLocal();
  notify();
  return true;
}

export function getSelectedBlocks(sel = bpState.selection) {
  const profile = bpState.profiles.find((p) => p.id === sel.profileId) || bpState.profiles[0] || null;
  const ids = sel.mode === "update" ? sel.updateModuleIds || [] : sel.moduleIds || [];
  const modSet = new Set(ids);
  const modules = bpState.modules.filter((m) => modSet.has(m.id));
  return { core: bpState.core, profile, modules };
}

export function compileAgentsMd(sel = bpState.selection) {
  const { core, profile, modules } = getSelectedBlocks(sel);

  if (sel.mode === "update") {
    if (!modules.length) return "";
    return modules.map((m) => m.content.trim()).join("\n\n") + "\n";
  }

  const projName = (sel.projectName || "").trim() || "<Nome do Projeto>";
  const projGoal = (sel.projectGoal || "").trim();

  const sections = [
    `# AGENTS.md — ${projName}`,
    "",
    "> Regras permanentes deste projeto (Base de Projetos · AI Center). Ler sempre antes de alterar código, juntamente com `PROJECT_STATE.md`.",
  ];

  if (projGoal) sections.push("", `**Objetivo:** ${projGoal}`);
  if (core?.content) sections.push("", core.content.trim());
  if (profile?.content) sections.push("", profile.content.trim());
  for (const mod of modules) {
    if (mod.content) sections.push("", mod.content.trim());
  }

  return sections.join("\n").trim() + "\n";
}

export function compileKickoffPrompt(sel = bpState.selection) {
  const { core, profile, modules } = getSelectedBlocks({ ...sel, mode: "new" });
  const projName = (sel.projectName || "").trim() || "[Nome do Projeto]";
  const projGoal =
    (sel.projectGoal || "").trim() ||
    "[Descreve em 1–2 frases o objetivo e primeiras funcionalidades]";

  const modNames = modules.length ? modules.map((m) => m.name).join(", ") : "Apenas a base";
  const body = [core?.content, profile?.content, ...modules.map((m) => m.content)]
    .filter(Boolean)
    .map((s) => s.trim())
    .join("\n\n");

  const hasWorkflowPy = modules.some((m) => m.id === "workflow-py");
  const hasMemory = modules.some((m) => m.id === "ai-memory");

  const steps = [
    "1. Propor a estrutura inicial de ficheiros e confirmar apenas decisões críticas em falta (máx. 3 perguntas curtas).",
  ];
  if (hasMemory) {
    steps.push("2. Criar/atualizar `AGENTS.md` e `PROJECT_STATE.md` (v0.1 compacto) na raiz.");
  }
  steps.push(
    hasWorkflowPy
      ? `${steps.length + 1}. Entregar a versão inicial num script Python idempotente (\`setup_v0_1.py\`) pronto a correr no Fish, com comandos de validação.`
      : `${steps.length + 1}. Entregar os ficheiros iniciais prontos a testar com os comandos exatos para o Fish.`
  );

  return [
    `Vamos começar um projeto novo: **${projName}**.`,
    `**Objetivo:** ${projGoal}`,
    `**Tipo:** ${profile ? profile.name : "Base"} | **Peças:** ${modNames}`,
    "",
    "Segue exatamente a minha base abaixo (não reescrevas boilerplate já criado pelo script inicial; foca-te na lógica do projeto):",
    "",
    body,
    "",
    "### O que quero no Passo 1",
    ...steps,
  ].join("\n");
}

export function compileUpdatePrompt(sel = bpState.selection) {
  const { modules } = getSelectedBlocks({ ...sel, mode: "update" });
  if (!modules.length) return "";

  const projName = (sel.updateProjectName || "").trim() || "este projeto";
  const notes = (sel.updateNotes || "").trim();
  const modNames = modules.map((m) => m.name).join(" + ");
  const body = modules.map((m) => m.content.trim()).join("\n\n");

  const includesWorkflow = modules.some((m) => m.id === "workflow-py");
  const includesMemory = modules.some((m) => m.id === "ai-memory");

  const lines = [
    `Quero atualizar o projeto existente **${projName}** aplicando APENAS as seguintes melhorias da minha base: **${modNames}**.`,
  ];
  if (notes) {
    lines.push(`**Contexto / nota:** ${notes}`);
  }
  lines.push(
    "",
    "Mantém intacto o resto da arquitetura e funcionalidades que já existem — adapta apenas o necessário para integrar estes padrões:",
    "",
    body,
    "",
    "### Como entregar"
  );

  lines.push("1. Analisa primeiro o que já existe no projeto e explica brevemente o que vai mudar (sem partir dados ou preferências atuais).");
  if (includesWorkflow) {
    lines.push("2. A partir desta atualização, passa a entregar alterações num script Python idempotente (`upgrade_vX_Y.py`) com escrita atómica e dá os comandos Fish + commit no formato `(vX.Y) tipo(escopo): descrição`.");
  } else {
    lines.push("2. Entrega as alterações de forma segura (preferencialmente num script Python idempotente pronto a correr no Fish) sem quebrar o resto do projeto.");
  }
  if (includesMemory) {
    lines.push("3. Cria/atualiza `AGENTS.md` e `PROJECT_STATE.md` compacto na raiz com as novas regras.");
  }

  return lines.join("\n");
}

export function compileCurrentOutput(sel = bpState.selection) {
  if (sel.previewTab === "rules") {
    return compileAgentsMd(sel);
  }
  return sel.mode === "update" ? compileUpdatePrompt(sel) : compileKickoffPrompt(sel);
}

export function compileSingleModulePrompt(block) {
  if (!block) return "";
  return compileUpdatePrompt({
    ...bpState.selection,
    mode: "update",
    updateModuleIds: [block.id],
  });
}

function buildStarterProjectState(projName, projGoal, profile, modules) {
  const today = new Date().toLocaleDateString("pt-PT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const modsList = modules.length ? modules.map((m) => m.name).join(", ") : "Apenas base";
  const fileRows =
    profile?.id !== "ext-cli"
      ? "| `index.html` | Shell DOM, CSP e script anti-FOUC. |\n| `css/tokens.css` | 9 temas, cores e camadas `--z-*`. |\n| `js/main.js` | Ponto de entrada ES Module. |\n| `manage.py` | CLI local seguro (`serve`, `validate`, `deploy`). |\n"
      : "| `manifest.json` | Manifesto da extensão / metadados. |\n| `main.py` | Entrada CLI / host local com `dont_write_bytecode`. |\n";

  return [
    `# ${projName} — Especificação Técnica & Estado Global`,
    "",
    `> **Versão Atual:** \`v0.1\` · **Última Atualização:** ${today}`,
    "> **Commits:** `(vX.Y) tipo(escopo): descrição` (PT-PT) · **Regras fixas:** ver `AGENTS.md`",
    "> **Finalidade:** Fonte única de verdade compacta (~15 KB máx.) para contexto rápido de sessões com IA.",
    "",
    "---",
    "",
    "## 1. Contexto & Stack",
    `- **Objetivo:** ${projGoal || "Definir objetivo principal do projeto."}`,
    `- **Tipo:** ${profile ? profile.name : "Base"}`,
    `- **Peças ativas:** ${modsList}`,
    "- **Ambiente:** Linux CachyOS (Wayland, Fish) + Windows (OneDrive)",
    "",
    "---",
    "",
    "## 2. Mapa de Ficheiros",
    "| Ficheiro | Responsabilidade |",
    "| :--- | :--- |",
    "| `AGENTS.md` | Regras permanentes deste projeto. |",
    "| `PROJECT_STATE.md` | Estado vivo do projeto (este ficheiro). |",
    fileRows.trimEnd(),
    "",
    "---",
    "",
    "## 3. Contratos, Atalhos & Persistência",
    "- **Chaves `localStorage`:** *(preencher à medida que o estado cresce)*",
    "- **Atalhos:** `Ctrl+K` (Pesquisa rápida) · `/` (Pesquisar) · `Esc` (Fechar/Limpar)",
    "",
    "---",
    "",
    "## 4. Histórico Recente (últimas 5 versões)",
    `- \`v0.1\` (${today}): Estrutura inicial gerada pelo AI Center.`,
    "",
  ].join("\n");
}

function escapeHtmlBasic(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function generateBootstrapPython(sel = bpState.selection) {
  const newSel = { ...sel, mode: "new" };
  const { profile, modules } = getSelectedBlocks(newSel);
  const rawName = (sel.projectName || "").trim() || "Novo Projeto";
  const safeNameHtml = escapeHtmlBasic(rawName);
  const slug = slugify(rawName);
  const goal = (sel.projectGoal || "").trim();
  const hasThemes = modules.some((m) => m.id === "themes-design");
  const isWeb = profile?.id !== "ext-cli";

  const starterFiles = {
    ".gitignore": [
      "__pycache__/",
      "*.pyc",
      ".DS_Store",
      "Thumbs.db",
      ".directory",
      ".claude/",
      ".env",
      ".env.*",
      "*.secret",
      "token.json",
      "credentials.json",
      "instalar_*.py",
      "upgrade_*.py",
      "patch_*.py",
      "bundle_*.txt",
      "supabase/.temp/",
      "",
    ].join("\n"),
    "AGENTS.md": compileAgentsMd(newSel),
    "PROJECT_STATE.md": buildStarterProjectState(rawName, goal, profile, modules),
  };

  const safeCommentName = rawName.replace(/\*\//g, "* /").replace(/[\r\n]+/g, " ");
  if (isWeb) {
    if (hasThemes) {
      starterFiles["css/tokens.css"] = STARTER_TOKENS_CSS.replace("__PROJECT_NAME__", safeCommentName);
    }
    starterFiles["css/layout.css"] = [
      `/* ${safeCommentName} · Layout Base */`,
      ".app-shell { display: flex; min-height: 100dvh; }",
      ".main-content { flex: 1; min-width: 0; max-width: 1440px; margin: 0 auto; padding: 1.5rem 2rem; container-type: inline-size; container-name: workspace; }",
      "",
    ].join("\n");
    starterFiles["js/utils.js"] = [
      `/* ${safeCommentName} · Utilitários de Segurança e Formatação */`,
      'export function escapeHtml(str = "") {',
      '  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\'/g, "&#39;");',
      "}",
      "export function isValidHexColor(v) {",
      '  return typeof v === "string" && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim());',
      "}",
      'export function sanitizeCssColor(v, fallback = "#2563eb") {',
      "  return isValidHexColor(v) ? v.trim() : fallback;",
      "}",
      "export function isSafeWebUrl(raw) {",
      '  try { const u = new URL(String(raw || "").trim()); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; }',
      "}",
      "",
    ].join("\n");
    starterFiles["js/main.js"] = [
      'import { escapeHtml } from "./utils.js";',
      "",
      'const root = document.getElementById("appRoot");',
      "if (root) {",
      '  const p = document.createElement("p");',
      `  p.textContent = ${JSON.stringify(`${rawName} pronto — lê AGENTS.md e PROJECT_STATE.md para evoluir.`)};`,
      "  root.appendChild(p);",
      "}",
      "export { escapeHtml };",
      "",
    ].join("\n");
    starterFiles["index.html"] = [
      "<!DOCTYPE html>",
      '<html lang="pt-PT" class="dark-mode" data-theme="amoled" data-accent="blue">',
      "<head>",
      '  <meta charset="UTF-8" />',
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />',
      '  <meta http-equiv="Content-Security-Policy" content="default-src \'self\'; style-src \'self\'; img-src \'self\' data:; object-src \'none\'; base-uri \'none\';" />',
      `  <title>${safeNameHtml}</title>`,
      '  <meta name="theme-color" content="#000000" />',
      hasThemes ? '  <link rel="stylesheet" href="css/tokens.css" />' : "",
      '  <link rel="stylesheet" href="css/layout.css" />',
      "</head>",
      "<body>",
      '  <div class="app-shell">',
      '    <main class="main-content" id="appRoot">',
      `      <h1>${safeNameHtml}</h1>`,
      "    </main>",
      "  </div>",
      '  <script type="module" src="js/main.js"></script>',
      "</body>",
      "</html>",
      "",
    ]
      .filter(Boolean)
      .join("\n");
    const safeDocName = rawName.replace(/"""/g, "'''").replace(/[\r\n]+/g, " ");
    starterFiles["manage.py"] = STARTER_MANAGE_PY
      .replaceAll("__PROJECT_NAME_DESC__", JSON.stringify(`${rawName} CLI`))
      .replaceAll("__PROJECT_NAME__", safeDocName)
      .replaceAll("__PROJECT_SLUG__", slug);
  } else {
    starterFiles["main.py"] = [
      "#!/usr/bin/env python3",
      "import sys",
      "sys.dont_write_bytecode = True",
      "",
      "def main() -> None:",
      `    print(${JSON.stringify(`[${rawName}] Pronto.`)})`,
      "",
      'if __name__ == "__main__":',
      "    main()",
      "",
    ].join("\n");
  }

  const serializedPayload = JSON.stringify(starterFiles, null, 2);
  const folderName = rawName.replace(/[\\/:*?"<>|]/g, "").trim() || slug;

  const safePyDocName = rawName.replace(/"""/g, "'''").replace(/[\r\n]+/g, " ");
  const pyScript = [
    "#!/usr/bin/env python3",
    '"""',
    `Script Inicial — ${safePyDocName}`,
    "Gerado automaticamente pelo AI Center (Base de Projetos).",
    '"""',
    "",
    "from __future__ import annotations",
    "",
    "import argparse",
    "import json",
    "import os",
    "import stat",
    "import tempfile",
    "import time",
    "from pathlib import Path",
    "",
    `DEFAULT_DIR = Path("/home/gabriel/OneDrive/!Iscte Sintra/zExtra e Projetos (uni)") / ${JSON.stringify(folderName)}`,
    "",
    `FILES: dict[str, str] = json.loads(${JSON.stringify(serializedPayload)})`,
    "",
    "",
    "def atomic_write_lf(path: Path, content: str) -> str:",
    "    normalized = content.replace('\\r\\n', '\\n')",
    "    if path.exists() and path.read_text(encoding='utf-8') == normalized:",
    "        return 'inalterado'",
    "    existed = path.exists()",
    "    path.parent.mkdir(parents=True, exist_ok=True)",
    "    for attempt in range(3):",
    "        fd, tmp_name = tempfile.mkstemp(prefix='.bp.', suffix='.tmp', dir=str(path.parent))",
    "        tmp_path = Path(tmp_name)",
    "        try:",
    "            with os.fdopen(fd, 'w', encoding='utf-8', newline='\\n') as fh:",
    "                fh.write(normalized)",
    "                fh.flush()",
    "                os.fsync(fh.fileno())",
    "            os.replace(tmp_path, path)",
    "            return 'atualizado' if existed else 'criado'",
    "        except PermissionError:",
    "            tmp_path.unlink(missing_ok=True)",
    "            if attempt == 2:",
    "                raise",
    "            time.sleep(0.1)",
    "        except Exception:",
    "            tmp_path.unlink(missing_ok=True)",
    "            raise",
    "    return 'criado'",
    "",
    "",
    "def main() -> None:",
    `    parser = argparse.ArgumentParser(description=${JSON.stringify(`Cria a pasta e ficheiros iniciais de ${rawName}.`)})`,
    "    parser.add_argument('--dir', type=Path, default=DEFAULT_DIR, help='Pasta destino do projeto')",
    "    args = parser.parse_args()",
    "",
    "    target = args.dir.expanduser()",
    "    target.mkdir(parents=True, exist_ok=True)",
    `    print(${JSON.stringify(`[Criar Projeto] ${rawName} -> `)} + str(target))`,
    "",
    "    for rel, content in FILES.items():",
    "        dest = target / rel",
    "        status = atomic_write_lf(dest, content)",
    "        if rel.endswith('.py') and os.name != 'nt':",
    "            dest.chmod(dest.stat().st_mode | stat.S_IXUSR)",
    "        print(f'  [{status:10s}] {rel}')",
    "",
    "    print('\\n[OK] Pasta criada! Próximos comandos no Fish:')",
    "    print(f'  cd \"{target}\"')",
    "    print('  git init')",
    isWeb ? "    print('  python3 manage.py validate && python3 manage.py serve')" : "    print('  python3 main.py')",
    "",
    "",
    'if __name__ == "__main__":',
    "    main()",
    "",
  ].join("\n");

  return { filename: `criar_${slug.replace(/-/g, "_")}.py`, content: pyScript };
}


export function exportBlueprintSnapshot() {
  return {
    version: bpState.version,
    selection: structuredClone(bpState.selection),
    customBlocks: structuredClone(bpState.customBlocks || {}),
  };
}

export function importBlueprintSnapshot(snap) {
  if (!snap || typeof snap !== "object") {
    throw new Error("Dados de Blueprint inválidos no backup.");
  }
  const base = defaultBlueprint || {
    version: bpState.version,
    core: bpState.core,
    profiles: bpState.profiles,
    modules: bpState.modules,
    updatePresets: bpState.updatePresets,
  };
  hydrateFromBase(base, {
    selection: snap.selection && typeof snap.selection === "object" ? snap.selection : bpState.selection,
    customBlocks:
      snap.customBlocks && typeof snap.customBlocks === "object" ? snap.customBlocks : {},
  });
  saveBlueprintLocal();
  notify();
  return {
    customBlocksCount: Object.keys(bpState.customBlocks || {}).length,
  };
}
