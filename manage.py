#!/usr/bin/env python3
"""
AI Center — Utilitário CLI Local (manage.py v2.0)

Comandos:
    python3 manage.py serve [--port 8080] [--no-open]
    python3 manage.py validate
    python3 manage.py list
    python3 manage.py add-tool --name "Perplexity" --url "https://www.perplexity.ai/" --category llm
    python3 manage.py remove-tool --id perplexity
    python3 manage.py set-logo /caminho/para/logo.png
    python3 manage.py deploy [-m "Mensagem de commit"]
"""

from __future__ import annotations

import argparse
import errno
import functools
import http.server
import json
import re
import shutil
import socketserver
import subprocess
import sys
import webbrowser
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
CATALOG_PATH = ROOT_DIR / "data" / "catalog.json"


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

    print(
        f"[OK] catalog.json válido: {len(data.get('categories', []))} categorias, "
        f"{len(data.get('tools', []))} ferramentas, {len(data.get('workspaces', []))} workspaces, "
        f"{len(data.get('prompts', []))} prompts."
    )


def cmd_list(_args: argparse.Namespace) -> None:
    data = load_catalog()
    print("=== Ferramentas ===")
    for t in data.get("tools", []):
        sc = f"[{t['shortcut']}]" if t.get("shortcut") else "[ ]"
        pin = "*" if t.get("pinned") else " "
        print(f" {pin} {sc} {t['id']:16} | {t['name']:20} | {t['category']:12} | {t['url']}")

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

    # Atualizar index.html (favicon + logo da sidebar)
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

    # Atualizar manifest.json
    manifest_path = ROOT_DIR / "manifest.json"
    if manifest_path.exists():
        mf = json.loads(manifest_path.read_text(encoding="utf-8"))
        mf["icons"] = [{"src": dest_rel, "sizes": "512x512" if ext != ".svg" else "any", "type": mime_map[ext]}]
        manifest_path.write_text(json.dumps(mf, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(f"[OK] Logotipo aplicado em {dest_rel}, index.html e manifest.json.")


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
    p_add.add_argument("--category", default="llm", help="ID da categoria (llm, research, productivity)")
    p_add.add_argument("--description", default="", help="Descrição curta")
    p_add.add_argument("--shortcut", default="", help="Tecla de atalho 1-9")
    p_add.add_argument("--color", default="#38bdf8", help="Cor hexadecimal")
    p_add.add_argument("--tags", default="", help="Tags separadas por vírgula")
    p_add.add_argument("--pinned", action="store_true", help="Fixar no topo")
    p_add.set_defaults(func=cmd_add_tool)

    p_rem = sub.add_parser("remove-tool", help="Remove uma ferramenta pelo ID")
    p_rem.add_argument("--id", required=True, help="ID da ferramenta a remover")
    p_rem.set_defaults(func=cmd_remove_tool)

    p_logo = sub.add_parser("set-logo", help="Aplica uma imagem (.png/.webp/.svg) como logotipo e favicon")
    p_logo.add_argument("image", help="Caminho para o ficheiro do logotipo gerado")
    p_logo.set_defaults(func=cmd_set_logo)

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
