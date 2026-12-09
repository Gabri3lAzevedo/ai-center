#!/usr/bin/env python3
"""
AI Center — Utilitário CLI Local (manage.py v2.3)

Comandos:
    python3 manage.py serve [--port 8080] [--no-open]
    python3 manage.py validate
    python3 manage.py list
    python3 manage.py add-tool --name "Perplexity" --url "https://www.perplexity.ai/" --category llm
    python3 manage.py remove-tool --id perplexity
    python3 manage.py set-logo /caminho/para/logo.png
    python3 manage.py set-tool-logo <tool_id> /caminho/para/imagem.png
    python3 manage.py install-deadliner-uri
    python3 manage.py deploy [-m "Mensagem de commit"]
"""

from __future__ import annotations

import argparse
import errno
import functools
import http.server
import json
import os
import platform
import re
import shutil
import socketserver
import stat
import subprocess
import sys
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
CATALOG_PATH = ROOT_DIR / "data" / "catalog.json"

DEADLINER_HANDLER_TEMPLATE = '#!/usr/bin/env python3\n"""\nProtocol Handler local para deadliner:// (usado pelo AI Center).\n- Se a porta 8080 já estiver ativa, abre diretamente http://localhost:8080/index.html.\n- Se estiver fechada, arranca sync_tasks.py em modo silencioso e desacoplado (logs em /tmp/deadliner.log).\n"""\n\nfrom __future__ import annotations\n\nimport os\nimport platform\nimport socket\nimport subprocess\nimport sys\nimport tempfile\nimport webbrowser\nfrom pathlib import Path\n\nPORT = 8080\nDASHBOARD_URL = f"http://localhost:{PORT}/index.html"\nAI_CENTER_DIR = Path(__AI_CENTER_DIR__)\n\nCANDIDATE_SCRIPTS = [\n    AI_CENTER_DIR.parent / "Deadliner" / "sync_tasks.py",\n    Path.home() / "OneDrive" / "!Iscte Sintra" / "zExtra e Projetos (uni)" / "Deadliner" / "sync_tasks.py",\n    Path.home() / "OneDrive" / "!Iscte Sintra" / "zExtras" / "TasksDashboard" / "sync_tasks.py",\n]\n\n\ndef is_port_open(port: int) -> bool:\n    try:\n        with socket.create_connection(("127.0.0.1", port), timeout=0.2):\n            return True\n    except OSError:\n        return False\n\n\ndef find_sync_script() -> Path | None:\n    for candidate in CANDIDATE_SCRIPTS:\n        if candidate.is_file():\n            return candidate\n    return None\n\n\ndef spawn_detached(argv: list[str], cwd: Path | None = None) -> None:\n    log_path = Path(tempfile.gettempdir()) / "deadliner.log"\n    log_fh = log_path.open("a", encoding="utf-8")\n\n    kwargs: dict = {\n        "stdin": subprocess.DEVNULL,\n        "stdout": log_fh,\n        "stderr": subprocess.STDOUT,\n        "cwd": str(cwd) if cwd else None,\n        "close_fds": True,\n    }\n\n    if platform.system() == "Windows":\n        kwargs["creationflags"] = (\n            getattr(subprocess, "CREATE_NO_WINDOW", 0)\n            | getattr(subprocess, "DETACHED_PROCESS", 0)\n            | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)\n        )\n    else:\n        kwargs["start_new_session"] = True\n\n    subprocess.Popen(argv, **kwargs)\n    log_fh.close()\n\n\ndef main() -> None:\n    if is_port_open(PORT):\n        webbrowser.open(DASHBOARD_URL)\n        return\n\n    script = find_sync_script()\n    if script is not None:\n        spawn_detached([sys.executable, "-u", str(script)], cwd=script.parent)\n        return\n\n    if platform.system() != "Windows":\n        spawn_detached(["fish", "-ic", "tasks"])\n    else:\n        webbrowser.open(DASHBOARD_URL)\n\n\nif __name__ == "__main__":\n    main()\n'


class ReusableThreadingTCPServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


class NoCacheHTTPRequestHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


def load_catalog() -> dict:
    if not CATALOG_PATH.exists():
        sys.exit(f"[ERRO] Ficheiro não encontrado: {CATALOG_PATH}")
    with CATALOG_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def save_catalog(data: dict) -> None:
    with CATALOG_PATH.open("w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2, ensure_ascii=False)
        fh.write("\n")


def slugify(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return slug or "tool"


def bind_server_with_fallback(
    start_port: int, handler_cls, max_tries: int = 50
) -> tuple[ReusableThreadingTCPServer, int]:
    for offset in range(max_tries):
        port = start_port + offset
        try:
            httpd = ReusableThreadingTCPServer(("127.0.0.1", port), handler_cls)
            return httpd, port
        except OSError as exc:
            if exc.errno == errno.EADDRINUSE:
                continue
            raise
    sys.exit(f"[ERRO] Nenhuma porta livre encontrada entre {start_port} e {start_port + max_tries - 1}.")


def cmd_serve(args: argparse.Namespace) -> None:
    handler = functools.partial(NoCacheHTTPRequestHandler, directory=str(ROOT_DIR))
    httpd, bound_port = bind_server_with_fallback(args.port, handler)
    url = f"http://127.0.0.1:{bound_port}"

    with httpd:
        if bound_port != args.port:
            print(f"[AI Center] Porta {args.port} ocupada. A usar automaticamente a porta {bound_port}.")
        print(f"[AI Center] Servidor local ativo em {url}")
        print("[AI Center] Prima Ctrl+C para terminar.")
        if not args.no_open:
            webbrowser.open(url)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n[AI Center] Servidor encerrado.")


def validate_catalog_data(data: dict) -> list[str]:
    errors: list[str] = []

    categories = {c.get("id") for c in data.get("categories", []) if isinstance(c, dict)}
    tool_ids: set[str] = set()
    shortcuts: dict[str, str] = {}

    for tool in data.get("tools", []):
        tid = tool.get("id")
        if not tid:
            errors.append("Ferramenta sem campo id.")
            continue
        if tid in tool_ids:
            errors.append(f"ID de ferramenta duplicado: {tid}")
        tool_ids.add(tid)

        if tool.get("category") not in categories:
            errors.append(f"Ferramenta {tid} referencia categoria inexistente: {tool.get('category')}")

        url = tool.get("url", "")
        if not (url.startswith("https://") or url.startswith("http://")):
            errors.append(f"Ferramenta {tid} tem URL inválido: {url}")

        sc = str(tool.get("shortcut") or "").strip()
        if sc:
            if sc in shortcuts:
                errors.append(f"Atalho {sc} duplicado entre {shortcuts[sc]} e {tid}.")
            shortcuts[sc] = tid

    for ws in data.get("workspaces", []):
        ws_id = ws.get("id", "<sem-id>")
        for ref_id in ws.get("toolIds", []):
            if ref_id not in tool_ids:
                errors.append(f"Workspace {ws_id} referencia ferramenta inexistente: {ref_id}")

    return errors


def cmd_validate(_args: argparse.Namespace) -> None:
    data = load_catalog()
    errors = validate_catalog_data(data)

    if errors:
        print("[ERRO] Problemas detetados em data/catalog.json:")
        for err in errors:
            print(f"  - {err}")
        sys.exit(1)

    missing_logos = []
    for t in data.get("tools", []):
        logo_rel = t.get("logo")
        if logo_rel and not (ROOT_DIR / logo_rel).exists():
            missing_logos.append(f"{t['id']} ({logo_rel})")

    print(
        f"[OK] catalog.json válido: {len(data.get('categories', []))} categorias, "
        f"{len(data.get('tools', []))} ferramentas, {len(data.get('workspaces', []))} workspaces, "
        f"{len(data.get('prompts', []))} prompts."
    )
    if missing_logos:
        print(f"[AVISO] Logos ainda não presentes em disco (a usar fallback SVG): {', '.join(missing_logos)}")


def cmd_list(_args: argparse.Namespace) -> None:
    data = load_catalog()
    print("=== Ferramentas ===")
    for t in data.get("tools", []):
        sc = f"[{t['shortcut']}]" if t.get("shortcut") else "[ ]"
        pin = "*" if t.get("pinned") else " "
        proto = f" ({t['protocolUrl']})" if t.get("protocolUrl") else ""
        print(f" {pin} {sc} {t['id']:16} | {t['name']:20} | {t['category']:12} | {t['url']}{proto}")

    print("\n=== Workspaces Rápidos ===")
    for ws in data.get("workspaces", []):
        joined = ", ".join(ws.get("toolIds", []))
        print(f" - {ws['id']:16} | {ws['name']:24} | {ws['layout']:11} | {joined}")


def cmd_add_tool(args: argparse.Namespace) -> None:
    data = load_catalog()
    categories = {c["id"] for c in data.get("categories", [])}
    if args.category not in categories:
        sys.exit(f"[ERRO] Categoria {args.category} não existe. Disponíveis: {', '.join(sorted(categories))}")

    tid = args.id or slugify(args.name)
    if any(t["id"] == tid for t in data["tools"]):
        sys.exit(f"[ERRO] Já existe uma ferramenta com id {tid}.")

    new_tool = {
        "id": tid,
        "name": args.name,
        "url": args.url,
        "category": args.category,
        "description": args.description,
        "shortcut": args.shortcut,
        "color": args.color,
        "pinned": args.pinned,
        "tags": [tag.strip() for tag in args.tags.split(",") if tag.strip()],
    }
    data["tools"].append(new_tool)
    save_catalog(data)
    print(f"[OK] Ferramenta {args.name} ({tid}) adicionada a data/catalog.json.")


def cmd_remove_tool(args: argparse.Namespace) -> None:
    data = load_catalog()
    before = len(data["tools"])
    data["tools"] = [t for t in data["tools"] if t["id"] != args.id]
    if len(data["tools"]) == before:
        sys.exit(f"[ERRO] Ferramenta {args.id} não encontrada.")

    for ws in data.get("workspaces", []):
        ws["toolIds"] = [tid for tid in ws.get("toolIds", []) if tid != args.id]

    save_catalog(data)
    print(f"[OK] Ferramenta {args.id} removida de data/catalog.json.")


def cmd_set_logo(args: argparse.Namespace) -> None:
    src = Path(args.image).expanduser().resolve()
    if not src.exists():
        sys.exit(f"[ERRO] Ficheiro de imagem não encontrado: {src}")

    ext = src.suffix.lower()
    mime_map = {
        ".png": "image/png",
        ".webp": "image/webp",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".svg": "image/svg+xml",
    }
    if ext not in mime_map:
        sys.exit(f"[ERRO] Formato não suportado ({ext}). Usa .png, .webp, .jpg ou .svg.")

    dest_rel = f"assets/logo{ext}"
    dest = ROOT_DIR / dest_rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dest)

    index_path = ROOT_DIR / "index.html"
    if index_path.exists():
        html = index_path.read_text(encoding="utf-8")
        html = re.sub(
            r'<link rel="icon"[^>]*>',
            f'<link rel="icon" type="{mime_map[ext]}" href="{dest_rel}" />',
            html,
            count=1,
        )
        html = re.sub(
            r'(<img[^>]*id="brandLogoImg"[^>]*src=")[^"]*(")',
            rf"\g<1>{dest_rel}\g<2>",
            html,
            count=1,
        )
        index_path.write_text(html, encoding="utf-8")

    manifest_path = ROOT_DIR / "manifest.json"
    if manifest_path.exists():
        mf = json.loads(manifest_path.read_text(encoding="utf-8"))
        mf["icons"] = [{"src": dest_rel, "sizes": "512x512" if ext != ".svg" else "any", "type": mime_map[ext]}]
        manifest_path.write_text(json.dumps(mf, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"[OK] Logotipo principal aplicado em {dest_rel}, index.html e manifest.json.")


def cmd_set_tool_logo(args: argparse.Namespace) -> None:
    src = Path(args.image).expanduser().resolve()
    if not src.exists():
        sys.exit(f"[ERRO] Imagem não encontrada: {src}")

    data = load_catalog()
    target_tool = next((t for t in data.get("tools", []) if t["id"] == args.tool_id), None)
    if not target_tool:
        sys.exit(f"[ERRO] Ferramenta com id {args.tool_id} não encontrada em data/catalog.json.")

    dest_rel = f"assets/logos/{args.tool_id}.png"
    dest = ROOT_DIR / dest_rel
    dest.parent.mkdir(parents=True, exist_ok=True)

    normalized = False
    try:
        from PIL import Image  # type: ignore

        with Image.open(src) as im:
            im = im.convert("RGBA")
            alpha = im.split()[3]
            bbox = alpha.point(lambda p: 255 if p > 10 else 0).getbbox()
            if bbox:
                im = im.crop(bbox)
            im.thumbnail((208, 208), Image.Resampling.LANCZOS)
            canvas = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
            canvas.paste(im, ((256 - im.width) // 2, (256 - im.height) // 2), im)
            canvas.save(dest, format="PNG", optimize=True)
            normalized = True
    except Exception:
        shutil.copy2(src, dest)

    target_tool["logo"] = dest_rel
    save_catalog(data)
    mode = "normalizado para 256x256 RGBA" if normalized else "copiado diretamente"
    print(f"[OK] Logo de {args.tool_id} {mode} em {dest_rel} e registado em data/catalog.json.")


def cmd_install_deadliner_uri(_args: argparse.Namespace) -> None:
    handler_code = DEADLINER_HANDLER_TEMPLATE.replace("__AI_CENTER_DIR__", repr(str(ROOT_DIR)))

    if platform.system() == "Windows":
        install_dir = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "AI-Center"
        install_dir.mkdir(parents=True, exist_ok=True)
        script_path = install_dir / "deadliner_uri_handler.py"
        script_path.write_text(handler_code, encoding="utf-8")

        import winreg  # type: ignore

        pythonw = Path(sys.executable).with_name("pythonw.exe")
        py_cmd = str(pythonw if pythonw.exists() else Path(sys.executable))
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\deadliner") as key:
            winreg.SetValue(key, "", winreg.REG_SZ, "URL:Deadliner Protocol")
            winreg.SetValueEx(key, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\Classes\deadliner\shell\open\command") as key:
            winreg.SetValue(key, "", winreg.REG_SZ, f'"{py_cmd}" "{script_path}" "%1"')
        print(f"[OK] Protocolo deadliner:// registado no Windows ({script_path}).")
        return

    # Linux (CachyOS / KDE / XDG)
    bin_dir = Path.home() / ".local" / "bin"
    apps_dir = Path.home() / ".local" / "share" / "applications"
    bin_dir.mkdir(parents=True, exist_ok=True)
    apps_dir.mkdir(parents=True, exist_ok=True)

    script_path = bin_dir / "ai-center-deadliner-handler.py"
    script_path.write_text(handler_code, encoding="utf-8")
    script_path.chmod(script_path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    desktop_path = apps_dir / "deadliner-uri.desktop"
    desktop_content = (
        "[Desktop Entry]\n"
        "Type=Application\n"
        "Name=Deadliner URI Handler\n"
        f"Exec={sys.executable} {script_path} %u\n"
        "Terminal=false\n"
        "NoDisplay=true\n"
        "MimeType=x-scheme-handler/deadliner;\n"
    )
    desktop_path.write_text(desktop_content, encoding="utf-8")

    subprocess.run(
        ["xdg-mime", "default", "deadliner-uri.desktop", "x-scheme-handler/deadliner"],
        check=False,
    )
    subprocess.run(["update-desktop-database", str(apps_dir)], check=False)

    print(f"[OK] Handler instalado em: {script_path}")
    print(f"[OK] Desktop entry registado em: {desktop_path}")
    print("[OK] Protocolo deadliner:// pronto. Testa no terminal com: xdg-open deadliner://open")


def run_git(git_args: list[str], check: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["git", *git_args],
        cwd=str(ROOT_DIR),
        text=True,
        capture_output=True,
        check=check,
    )


def cmd_deploy(args: argparse.Namespace) -> None:
    data = load_catalog()
    errors = validate_catalog_data(data)
    if errors:
        print("[ERRO] Deploy cancelado. Corrige primeiro data/catalog.json:")
        for err in errors:
            print(f"  - {err}")
        sys.exit(1)

    if not (ROOT_DIR / ".git").exists():
        sys.exit("[ERRO] Esta pasta ainda não é um repositório Git. Inicializa primeiro o Git/GitHub.")

    remotes = run_git(["remote"], check=False).stdout.split()
    if "origin" not in remotes:
        sys.exit("[ERRO] Remote origin não configurado. Adiciona o repositório GitHub primeiro.")

    run_git(["add", "-A"])
    status = run_git(["status", "--porcelain"]).stdout.strip()
    if status:
        res_commit = run_git(["commit", "-m", args.message], check=False)
        if res_commit.returncode != 0:
            sys.exit(f"[ERRO] Falha no git commit:\n{res_commit.stderr.strip()}")
        print(f"[OK] Commit criado: {args.message}")
    else:
        print("[INFO] Sem alterações locais para commit; a sincronizar push...")

    branch = run_git(["rev-parse", "--abbrev-ref", "HEAD"]).stdout.strip() or "main"
    res_push = run_git(["push", "-u", "origin", branch], check=False)
    if res_push.returncode != 0:
        sys.exit(f"[ERRO] Falha no git push:\n{res_push.stderr.strip()}")
    print(f"[OK] Push concluído para origin/{branch}. O GitHub Pages atualizará dentro de 1–2 minutos.")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="CLI local de gestão do AI Center")
    sub = parser.add_subparsers(dest="command", required=True)

    p_serve = sub.add_parser("serve", help="Inicia servidor HTTP local sem cache (com fallback de porta)")
    p_serve.add_argument("--port", type=int, default=8080, help="Porta inicial (default: 8080)")
    p_serve.add_argument("--no-open", action="store_true", help="Não abrir browser automaticamente")
    p_serve.set_defaults(func=cmd_serve)

    p_val = sub.add_parser("validate", help="Valida integridade de data/catalog.json")
    p_val.set_defaults(func=cmd_validate)

    p_list = sub.add_parser("list", help="Lista ferramentas e workspaces configurados")
    p_list.set_defaults(func=cmd_list)

    p_add = sub.add_parser("add-tool", help="Adiciona uma ferramenta ao data/catalog.json")
    p_add.add_argument("--id", default="", help="ID único (opcional, gerado do nome)")
    p_add.add_argument("--name", required=True, help="Nome visível")
    p_add.add_argument("--url", required=True, help="URL completo (https://...)")
    p_add.add_argument("--category", default="llm", help="ID da categoria")
    p_add.add_argument("--description", default="", help="Descrição curta")
    p_add.add_argument("--shortcut", default="", help="Tecla de atalho 1-9")
    p_add.add_argument("--color", default="#38bdf8", help="Cor hexadecimal")
    p_add.add_argument("--tags", default="", help="Tags separadas por vírgula")
    p_add.add_argument("--pinned", action="store_true", help="Fixar no topo")
    p_add.set_defaults(func=cmd_add_tool)

    p_rem = sub.add_parser("remove-tool", help="Remove uma ferramenta pelo ID")
    p_rem.add_argument("--id", required=True, help="ID da ferramenta a remover")
    p_rem.set_defaults(func=cmd_remove_tool)

    p_logo = sub.add_parser("set-logo", help="Aplica uma imagem como logotipo principal e favicon do AI Center")
    p_logo.add_argument("image", help="Caminho para o ficheiro do logotipo")
    p_logo.set_defaults(func=cmd_set_logo)

    p_tlogo = sub.add_parser("set-tool-logo", help="Define e normaliza (256x256 RGBA) o logotipo de uma ferramenta")
    p_tlogo.add_argument("tool_id", help="ID da ferramenta (ex.: vscode, ltdia-hub, deadliner)")
    p_tlogo.add_argument("image", help="Caminho para o ficheiro de imagem")
    p_tlogo.set_defaults(func=cmd_set_tool_logo)

    p_dl = sub.add_parser("install-deadliner-uri", help="Regista protocolo local deadliner:// no SO para arrancar/focar o Deadliner")
    p_dl.set_defaults(func=cmd_install_deadliner_uri)

    p_dep = sub.add_parser("deploy", help="Valida, faz commit e push para GitHub Pages")
    p_dep.add_argument("-m", "--message", default="Update AI Center", help="Mensagem de commit")
    p_dep.set_defaults(func=cmd_deploy)

    return parser


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
