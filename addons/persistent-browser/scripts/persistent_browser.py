#!/usr/bin/env python3
"""Playwright 영구 세션 프로필(Persistent Context) 기반 유료/로그인 기사 읽기 도우미.

설계 원칙:
1. 사용자는 최초 1회 가시 브라우저(headed) 창에서 정당한 유료 구독 계정에 직접 로그인합니다.
2. 쿠키/세션/저장소는 Git 저장소 밖의 전용 user_data_dir(기본: ~/.playwright-reader-profile)에 유지됩니다.
3. CAPTCHA, 2단계 인증(MFA), 봇 차단 화면이 나타나면 절대 자동 우회를 시도하지 않고 즉시 중단하여
   사용자가 가시 창에서 직접 완료하도록 안내합니다.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

KST = timezone(timedelta(hours=9))


def get_default_profile_dir() -> Path:
    env_dir = os.environ.get("PLAYWRIGHT_READER_PROFILE")
    if env_dir:
        return Path(env_dir).expanduser()
    # hyundai-leader-agent 워크스페이스 내부(addons/persistent-browser/scripts/)일 때는
    # keep_memory_portable.py 훅과 충돌하지 않는 gitignored config/browser-profile 을 사용한다.
    try:
        repo_root = Path(__file__).resolve().parents[3]
        if (repo_root / "SYSTEM.md").exists() and (repo_root / "config").is_dir():
            return repo_root / "config" / "browser-profile"
    except IndexError:
        pass
    return Path.home() / ".playwright-reader-profile"


DEFAULT_PROFILE_DIR = get_default_profile_dir()

CAPTCHA_PATTERNS = [
    "verify you are human",
    "are you a robot",
    "captcha",
    "recaptcha",
    "hcaptcha",
    "turnstile",
    "just a moment",
    "attention required",
    "checking your browser",
    "로봇이 아닙니다",
    "보안 문자",
    "자동 입력 방지",
]

LOGIN_URL_HINTS = ("/login", "/signin", "/sign-in", "/sso", "/auth/", "/oauth", "/subscribe")
LOGIN_TEXT_HINTS = [
    "sign in to continue",
    "log in to continue",
    "subscribe to read",
    "subscribe to continue",
    "already a subscriber",
    "로그인 후 이용",
    "구독자 전용",
    "유료 회원",
]


def import_sync_playwright():
    try:
        from playwright.sync_api import sync_playwright
        return sync_playwright
    except ImportError as exc:
        raise RuntimeError(
            "playwright 패키지가 설치되어 있지 않습니다. "
            "`pip install playwright` 후 다시 실행하십시오. "
            "(Windows Edge/Chrome 채널을 사용하면 별도 `playwright install chromium` 없이 실행 가능합니다.)"
        ) from exc


def find_system_browser_executable(channel: str) -> str | None:
    system = platform.system()
    if system == "Windows":
        candidates = {
            "msedge": [
                Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))
                / "Microsoft/Edge/Application/msedge.exe",
                Path(os.environ.get("ProgramFiles", r"C:\Program Files"))
                / "Microsoft/Edge/Application/msedge.exe",
            ],
            "chrome": [
                Path(os.environ.get("ProgramFiles", r"C:\Program Files"))
                / "Google/Chrome/Application/chrome.exe",
                Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))
                / "Google/Chrome/Application/chrome.exe",
                Path(os.environ.get("LocalAppData", ""))
                / "Google/Chrome/Application/chrome.exe",
            ],
        }
    elif system == "Darwin":
        candidates = {
            "msedge": [Path("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")],
            "chrome": [Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")],
        }
    else:
        for cmd in ([ "microsoft-edge", "microsoft-edge-stable"] if channel == "msedge" else ["google-chrome", "chromium"]):
            found = shutil.which(cmd)
            if found:
                return found
        return None

    for path in candidates.get(channel, []):
        if str(path) and path.exists():
            return str(path)
    return None


def resolve_channel(preferred: str | None) -> str | None:
    if preferred == "chromium":
        return None
    if preferred in ("msedge", "chrome"):
        return preferred
    # auto: Windows에서는 기본 내장 Edge 우선, 그 외에는 Chrome -> Edge 순 확인
    order = ["msedge", "chrome"] if platform.system() == "Windows" else ["chrome", "msedge"]
    for ch in order:
        if find_system_browser_executable(ch):
            return ch
    return None


def inspect_profile(profile_dir: Path) -> dict[str, Any]:
    exists = profile_dir.exists()
    lock_files = []
    file_count = 0
    total_bytes = 0
    if exists:
        for name in ("SingletonLock", "SingletonCookie", "SingletonSocket", "lockfile"):
            p = profile_dir / name
            if p.exists() or p.is_symlink():
                lock_files.append(name)
        for root, _, files in os.walk(profile_dir):
            file_count += len(files)
            for f in files:
                fp = Path(root) / f
                try:
                    total_bytes += fp.stat().st_size
                except OSError:
                    pass

    return {
        "profileDir": str(profile_dir),
        "exists": exists,
        "locked": len(lock_files) > 0,
        "lockFiles": lock_files,
        "fileCount": file_count,
        "sizeMB": round(total_bytes / (1024 * 1024), 2),
        "detectedBrowserChannel": resolve_channel(None) or "chromium",
    }


def launch_context(playwright: Any, profile_dir: Path, browser_opt: str, headless: bool):
    profile_dir.mkdir(parents=True, exist_ok=True)
    channel = resolve_channel(browser_opt)
    kwargs: dict[str, Any] = {
        "user_data_dir": str(profile_dir),
        "headless": headless,
        "viewport": None if not headless else {"width": 1440, "height": 900},
        "args": ["--no-first-run"],
    }
    if channel:
        kwargs["channel"] = channel

    try:
        return playwright.chromium.launch_persistent_context(**kwargs)
    except Exception as exc:
        msg = str(exc)
        if "SingletonLock" in msg or "already in use" in msg.lower() or "lock" in msg.lower():
            raise RuntimeError(
                f"동일한 프로필 폴더({profile_dir})를 사용 중인 브라우저 창이 이미 열려 있습니다. "
                "기존 창을 닫고 다시 실행하거나 `--cdp http://127.0.0.1:9333` 모드를 사용하십시오."
            ) from exc
        raise


def cmd_status(args: argparse.Namespace) -> int:
    info = inspect_profile(Path(args.profile).expanduser())
    if args.json:
        print(json.dumps(info, ensure_ascii=False, indent=2))
    else:
        print(f"프로필 경로: {info['profileDir']}")
        print(f"- 존재 여부: {'있음' if info['exists'] else '없음 (최초 login 필요)'}")
        print(f"- 잠금 상태: {'열려 있음 (' + ', '.join(info['lockFiles']) + ')' if info['locked'] else '해제됨'}")
        print(f"- 저장 파일: {info['fileCount']}개 ({info['sizeMB']} MB)")
        print(f"- 기본 브라우저 채널: {info['detectedBrowserChannel']}")
    return 0


def cmd_login(args: argparse.Namespace) -> int:
    sync_playwright = import_sync_playwright()
    profile_dir = Path(args.profile).expanduser()
    urls = args.urls or ["about:blank"]

    print("[안내] 가시 브라우저 창을 엽니다.")
    print(f"- 세션 저장 위치: {profile_dir}")
    print("- 유료 구독 매체에 직접 로그인하고 2단계 인증까지 마친 뒤,")
    print("  브라우저 창을 닫으면 로그인 세션이 디스크에 영구 저장됩니다.")

    with sync_playwright() as p:
        ctx = launch_context(p, profile_dir, args.browser, headless=False)
        try:
            pages = list(ctx.pages)
            first_page = pages[0] if pages else ctx.new_page()
            first_page.goto(urls[0], wait_until="domcontentloaded")
            for extra_url in urls[1:]:
                page = ctx.new_page()
                page.goto(extra_url, wait_until="domcontentloaded")

            deadline = time.time() + args.timeout_sec
            while time.time() < deadline:
                if len(ctx.pages) == 0:
                    break
                try:
                    ctx.pages[0].wait_for_timeout(500)
                except Exception:
                    break
        finally:
            try:
                ctx.close()
            except Exception:
                pass

    print("[완료] 브라우저 세션이 프로필에 저장되었습니다.")
    return 0


def extract_article_payload(page: Any) -> dict[str, Any]:
    return page.evaluate(
        """() => {
          const clean = (s) => (s || '').replace(/\\u00a0/g, ' ').trim();
          const meta = (sel) => {
            const el = document.querySelector(sel);
            return el ? clean(el.getAttribute('content') || el.textContent) : '';
          };
          const h1 = document.querySelector('h1');
          const title = meta('meta[property="og:title"]') || (h1 ? clean(h1.innerText) : '') || clean(document.title);
          const byline = meta('meta[name="author"]') || meta('meta[property="article:author"]') || clean((document.querySelector('[rel="author"]') || {}).innerText);
          const publishedAt = meta('meta[property="article:published_time"]') || clean(((document.querySelector('time[datetime]') || {}).getAttribute || (() => ''))('datetime'));

          const container =
            document.querySelector('article') ||
            document.querySelector('main') ||
            document.querySelector('[role="main"]') ||
            document.body;

          const rawBody = container ? (container.innerText || container.textContent || '') : '';
          const bodyText = rawBody
            .split(/\\r?\\n/)
            .map((line) => line.trimEnd())
            .join('\\n')
            .replace(/\\n{3,}/g, '\\n\\n')
            .trim();

          const iframeSrcs = Array.from(document.querySelectorAll('iframe')).map((f) => f.src || '').join(' ');
          return {
            title,
            finalUrl: window.location.href,
            docTitle: clean(document.title),
            byline,
            publishedAt,
            bodyText,
            fullBodyLen: clean((document.body && document.body.innerText) || '').length,
            iframeSrcs,
          };
        }"""
    )


def classify_gate(payload: dict[str, Any]) -> str | None:
    combined_head = " ".join(
        [
            payload.get("docTitle", ""),
            payload.get("title", ""),
            payload.get("iframeSrcs", ""),
            payload.get("bodyText", "")[:1200],
        ]
    ).lower()

    if any(pat in combined_head for pat in CAPTCHA_PATTERNS):
        return "NEEDS_HUMAN_VERIFICATION"

    final_url = payload.get("finalUrl", "").lower()
    body_text = payload.get("bodyText", "")
    body_lower = body_text.lower()
    if len(body_text) < 500 and (
        any(h in final_url for h in LOGIN_URL_HINTS)
        or any(h in body_lower for h in LOGIN_TEXT_HINTS)
    ):
        return "LOGIN_REQUIRED"

    return None


def cmd_read(args: argparse.Namespace) -> int:
    sync_playwright = import_sync_playwright()
    profile_dir = Path(args.profile).expanduser()

    with sync_playwright() as p:
        if args.cdp:
            browser = p.chromium.connect_over_cdp(args.cdp)
            ctx = browser.contexts[0] if browser.contexts else browser.new_context()
            page = ctx.new_page()
            close_ctx = False
        else:
            ctx = launch_context(p, profile_dir, args.browser, headless=not args.headed)
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            close_ctx = True

        try:
            page.set_default_timeout(args.timeout_ms)
            page.goto(args.url, wait_until="domcontentloaded")
            if args.wait_ms > 0:
                page.wait_for_timeout(args.wait_ms)
            payload = extract_article_payload(page)
        finally:
            if not close_ctx:
                try:
                    page.close()
                except Exception:
                    pass
            else:
                try:
                    ctx.close()
                except Exception:
                    pass

    gate = classify_gate(payload)
    now_kst = datetime.now(KST).strftime("%Y-%m-%d %H:%M KST")

    if gate == "NEEDS_HUMAN_VERIFICATION":
        result = {
            "status": "NEEDS_HUMAN_VERIFICATION",
            "finalUrl": payload.get("finalUrl"),
            "title": payload.get("title"),
            "message": "CAPTCHA 또는 봇 확인 화면이 감지되었습니다. 가시 창(`login` 명령)에서 사용자가 직접 인증을 완료해야 합니다.",
        }
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            print(f"[중단: {result['status']}] {result['message']}", file=sys.stderr)
            print(f"대상 URL: {result['finalUrl']}", file=sys.stderr)
        return 2

    if gate == "LOGIN_REQUIRED":
        result = {
            "status": "LOGIN_REQUIRED",
            "finalUrl": payload.get("finalUrl"),
            "title": payload.get("title"),
            "message": "로그인이 풀렸거나 유료 구독 세션이 필요합니다. `login` 명령으로 1회 로그인을 다시 진행하십시오.",
        }
        if args.json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            print(f"[안내: {result['status']}] {result['message']}", file=sys.stderr)
            print(f"대상 URL: {result['finalUrl']}", file=sys.stderr)
        return 3

    md_lines = [
        f"# {payload['title'] or '(제목 없음)'}",
        "",
        f"- 원문 URL: {payload['finalUrl']}",
        f"- 작성자: {payload['byline'] or '[미확인]'}",
        f"- 게시일: {payload['publishedAt'] or '[미확인]'}",
        f"- 수집 시각: {now_kst}",
        f"- 본문 길이: {len(payload['bodyText'])}자",
        "",
        "---",
        "",
        payload["bodyText"],
    ]
    markdown = "\n".join(md_lines)

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(markdown, encoding="utf-8")

    if args.json:
        print(
            json.dumps(
                {
                    "status": "OK",
                    "title": payload["title"],
                    "finalUrl": payload["finalUrl"],
                    "byline": payload["byline"],
                    "publishedAt": payload["publishedAt"],
                    "collectedAtKst": now_kst,
                    "charCount": len(payload["bodyText"]),
                    "outPath": str(Path(args.out).resolve()) if args.out else None,
                    "bodyText": payload["bodyText"],
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        print(markdown)
    return 0


def cmd_cdp_launch(args: argparse.Namespace) -> int:
    channel = resolve_channel(None if args.browser == "auto" else args.browser)
    if channel not in ("msedge", "chrome"):
        raise RuntimeError("CDP 실행은 시스템에 설치된 msedge 또는 chrome만 지원합니다.")
    exe = find_system_browser_executable(channel)
    if not exe:
        raise RuntimeError(f"설치된 {channel} 실행 파일을 찾지 못했습니다.")

    profile_dir = Path(args.profile).expanduser()
    profile_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        exe,
        f"--remote-debugging-port={args.port}",
        f"--user-data-dir={profile_dir}",
        "--no-first-run",
    ]
    if args.url:
        cmd.append(args.url)

    subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    print(f"[실행 완료] {channel} 브라우저를 CDP 포트 {args.port}로 열었습니다.")
    print(f"- 프로필: {profile_dir}")
    print(f"- 이후 읽기 예: python persistent_browser.py read <URL> --cdp http://127.0.0.1:{args.port}")
    return 0


def cmd_reset(args: argparse.Namespace) -> int:
    profile_dir = Path(args.profile).expanduser()
    if not args.confirm:
        raise RuntimeError("프로필을 초기화하려면 `--confirm` 플래그를 함께 전달하십시오.")
    if profile_dir.exists():
        shutil.rmtree(profile_dir)
        print(f"[삭제 완료] 프로필 폴더를 제거했습니다: {profile_dir}")
    else:
        print(f"[안내] 삭제할 프로필 폴더가 없습니다: {profile_dir}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description="Playwright 영구 세션 프로필 기반 유료/구독 기사 읽기 도우미"
    )
    sub = p.add_subparsers(dest="command", required=True)

    sp_status = sub.add_parser("status", help="영구 프로필 상태 및 잠금 여부를 확인합니다.")
    sp_status.add_argument("--profile", default=str(DEFAULT_PROFILE_DIR), help="영구 프로필 경로")
    sp_status.add_argument("--json", action="store_true", help="JSON 형식으로 출력")
    sp_status.set_defaults(func=cmd_status)

    sp_login = sub.add_parser("login", help="최초 1회 로그인용 가시 브라우저 창을 엽니다.")
    sp_login.add_argument("urls", nargs="*", help="열어 둘 구독 매체 로그인 URL 목록")
    sp_login.add_argument("--profile", default=str(DEFAULT_PROFILE_DIR), help="영구 프로필 경로")
    sp_login.add_argument("--browser", choices=["auto", "msedge", "chrome", "chromium"], default="auto")
    sp_login.add_argument("--timeout-sec", type=int, default=600, help="최대 대기 시간(초)")
    sp_login.set_defaults(func=cmd_login)

    sp_read = sub.add_parser("read", help="저장된 세션으로 기사 본문을 읽어 옵니다.")
    sp_read.add_argument("url", help="읽을 기사 URL")
    sp_read.add_argument("--profile", default=str(DEFAULT_PROFILE_DIR), help="영구 프로필 경로")
    sp_read.add_argument("--browser", choices=["auto", "msedge", "chrome", "chromium"], default="auto")
    sp_read.add_argument("--headed", action="store_true", help="브라우저 창을 화면에 표시하며 실행")
    sp_read.add_argument("--cdp", help="이미 열린 전용 브라우저의 CDP 주소 (예: http://127.0.0.1:9333)")
    sp_read.add_argument("--wait-ms", type=int, default=2500, help="동적 본문 렌더링 대기 시간(ms)")
    sp_read.add_argument("--timeout-ms", type=int, default=30000, help="페이지 로드 제한 시간(ms)")
    sp_read.add_argument("--out", help="추출한 Markdown을 저장할 파일 경로")
    sp_read.add_argument("--json", action="store_true", help="JSON 형식으로 출력")
    sp_read.set_defaults(func=cmd_read)

    sp_cdp = sub.add_parser("cdp-launch", help="세션 쿠키 전용 사이트를 위해 디버깅 포트가 열린 전용 창을 띄웁니다.")
    sp_cdp.add_argument("url", nargs="?", help="초기에 열 URL")
    sp_cdp.add_argument("--port", type=int, default=9333, help="CDP 포트 번호 (기본 9333)")
    sp_cdp.add_argument("--profile", default=str(DEFAULT_PROFILE_DIR), help="영구 프로필 경로")
    sp_cdp.add_argument("--browser", choices=["auto", "msedge", "chrome"], default="auto")
    sp_cdp.set_defaults(func=cmd_cdp_launch)

    sp_reset = sub.add_parser("reset", help="저장된 영구 프로필 폴더를 완전히 삭제합니다.")
    sp_reset.add_argument("--profile", default=str(DEFAULT_PROFILE_DIR), help="영구 프로필 경로")
    sp_reset.add_argument("--confirm", action="store_true", help="삭제 확인 플래그")
    sp_reset.set_defaults(func=cmd_reset)

    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        return args.func(args)
    except Exception as exc:
        print(f"오류: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
