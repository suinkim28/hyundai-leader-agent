#!/usr/bin/env python3
"""PreToolUse hook: Microsoft Graph 쓰기(생성, 수정, 삭제, 발송) 직전에 본부장 승인을 받는다.

조회는 그대로 통과시키고, 외부 시스템을 변경하는 호출에만 확인 창을 띄운다.
불필요한 확인 창이 잦으면 사용자가 내용을 읽지 않고 승인하게 되어, 필요한
확인 창의 실효성도 떨어진다. 따라서 **실제로 쓰기가 발생하는 호출인지**
구조로 판정하고, 판정이 불명확하면 통과시킨다.

탐지 대상
---------
1. `bin/graph <쓰기 명령>`, 그리고 해당 명령의 스크립트를 직접 실행하는 경우.
   쓰기 명령 목록은 `bin/graph.py` 의 COMMANDS 에서 쓰기(True)로 표시된 것을
   읽는다. SharePoint, OneDrive 쓰기 명령도 거기에 쓰기로 등록하면 이 훅을
   고치지 않아도 잡힌다.
2. graph.microsoft.com 에 쓰기 요청을 직접 보내는 명령: curl, wget,
   Invoke-RestMethod, Microsoft Graph PowerShell(New-Mg*, Remove-Mg* ...),
   Graph 쓰기 코드를 담은 인라인 Python 과 워크스페이스 안 Python 파일 실행.
3. Microsoft Graph 계열 MCP 도구 중 이름에 쓰기 동사가 있는 것.

통과 대상
---------
- 조회 명령 전부 (`mail`, `calendar`, `files get`, `teams-search` ...)
- `--dry-run`, `--help` 가 붙었거나 인자가 없는 쓰기 명령. 외부로 전송되는 것이 없다
- 명령 이름이 실행 위치가 아니라 인자나 문자열 안에만 있는 경우
  (`grep reply-mail SYSTEM.md`, `git commit -m "reply-mail 수정"`, `cat bin/graph.py`)
- POST 지만 읽기인 검색 API (`/search/query`)

삭제
----
SharePoint, OneDrive 파일 삭제는 원칙적으로 수행하지 않는다. 차단하지는 않되
확인 창 첫 줄에 그 사실을 표시한다.

무인 실행(`claude -p`)에는 승인할 사람이 없으므로 확인 창이 필요한 호출은
실행되지 않는다.

판정 중 예외가 발생하면 통과시킨다. 훅의 결함으로 조회까지 차단되어서는 안 된다.
"""

from __future__ import annotations

import ast
import json
import os
import re
import shlex
import sys
from pathlib import Path

ROOT = Path(os.environ.get("CLAUDE_PROJECT_DIR", Path(__file__).resolve().parents[2])).resolve()
GRAPH_ENTRY = ROOT / "bin" / "graph.py"

PREVIEW_CHARS = 400
BODY_CHARS = 2000      # 확인 창에서 본문을 읽고 판단할 수 있게 길게 보여준다
SCAN_BYTES = 300_000

# bin/graph.py 를 읽지 못할 때만 쓰는 목록
FALLBACK_WRITES = {
    "reply-mail": ("reply_outlook_mail.py", "메일 회신"),
    "reply-teams": ("send_teams_reply.py", "Teams 스레드 회신"),
    "post-teams": ("post_teams_channel_message.py", "Teams 채널 게시"),
    "create-event": ("create_outlook_event.py", "일정 등록"),
}

GRAPH_NAMES = {"graph", "graph.py", "graph.cmd"}
PYTHON_RE = re.compile(r"^(?:py|python|python3(?:\.\d+)?)(?:\.exe)?$", re.I)
PY_OPTS_WITH_ARG = {"-X", "-W", "-Q"}
WRAPPERS = {"sudo", "env", "time", "nohup", "exec", "command", "call", "cmd", "cmd.exe", "/c"}
SEPARATORS = {";", "&", "&&", "|", "||", "(", ")", "|&", ";;"}
NO_EFFECT_FLAGS = {"--dry-run", "--help", "-h"}

WRITE_METHODS = {"POST", "PUT", "PATCH", "DELETE", "MERGE"}
GRAPH_HOST = re.compile(r"graph\.microsoft\.com", re.I)
READ_ONLY_POST_PATHS = ("/search/query",)
FILE_PATH_HINT = re.compile(r"/(?:me/)?drives?\b|/sites/|/shares/", re.I)

# Graph PowerShell: 동사로 판정한다 (Get-Mg* 는 조회)
MG_WRITE_CMDLET = re.compile(r"^(?:New|Update|Remove|Send|Set|Move|Copy|Add|Publish|Stop|Restore)-Mg\w+$", re.I)
PS_HTTP_CMDLETS = {"invoke-restmethod", "invoke-webrequest", "irm", "iwr", "invoke-mggraphrequest"}

# 코드 안의 Graph 쓰기 흔적 (인라인 코드, Python 파일)
CODE_GRAPH_REF = re.compile(r"graph\.microsoft\.com|\bGRAPH_BASE\b|_graph_common", re.I)
CODE_WRITE_CALL = re.compile(
    r"""method\s*=\s*["'](?P<m1>POST|PUT|PATCH|DELETE)["']"""
    r"""|\bgraph_(?P<m2>post|put|patch|delete)\s*\("""
    r"""|\b(?:requests|httpx|session)\.(?P<m3>post|put|patch|delete)\s*\(""",
    re.I,
)
CODE_GRAPH_PATH = re.compile(
    r"""["'](/(?:me|users|drives?|sites|shares|teams|chats|groups|search|planner|\$batch)\b[^"']*)["']"""
)

MCP_SERVER_HINT = re.compile(r"graph|microsoft|m365|ms365|office|outlook|sharepoint|onedrive|teams", re.I)
MCP_READ_VERBS = {"get", "list", "search", "find", "fetch", "read", "query", "download", "view", "check"}
MCP_WRITE_VERBS = {
    "create", "update", "delete", "remove", "send", "reply", "forward", "post", "upload",
    "move", "copy", "patch", "put", "set", "add", "share", "rename", "cancel", "accept",
    "decline", "invite", "write", "edit", "modify", "publish", "restore",
}


# --------------------------------------------------------------------------
# bin/graph 명령 목록
# --------------------------------------------------------------------------

def load_registry():
    """(쓰기 명령 → (스크립트, 이름), 알려진 조회 스크립트 파일명 집합)을 반환한다."""
    try:
        tree = ast.parse(GRAPH_ENTRY.read_text(encoding="utf-8"))
        tables = {}
        for node in tree.body:
            target = getattr(node, "target", None) or (node.targets[0] if isinstance(node, ast.Assign) else None)
            if isinstance(target, ast.Name) and target.id in ("COMMANDS", "SETUP"):
                tables[target.id] = ast.literal_eval(node.value)
        writes, reads = {}, set()
        for name, row in tables["COMMANDS"].items():
            script, desc, is_write = row[0], row[1], row[2]
            if is_write:
                writes[name] = (script, re.split(r"\s{2,}", desc)[0])
            else:
                reads.add(script.lower())
        reads |= {row[0].lower() for row in tables.get("SETUP", {}).values()}
        if writes:
            return writes, reads
    except Exception:
        pass
    return dict(FALLBACK_WRITES), set()


# --------------------------------------------------------------------------
# 셸 명령 분해
# --------------------------------------------------------------------------

def _basename(token: str) -> str:
    return token.rstrip("/").rsplit("/", 1)[-1]


HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1[^\n]*\n(?P<body>.*?)^\s*\2\s*$", re.S | re.M)
REDIRECT_ONLY = {"<", ">", ">>", "2>", "2>>", "&>", "<<<"}


def split_segments(command: str):
    """명령 문자열을 실행 단위(토큰 목록)로 나눈다.

    heredoc 본문은 셸 명령이 아니므로 먼저 제거한다 (코드 검사는 원문으로 한다).
    Windows 경로의 역슬래시(`scripts\\x.py`)는 POSIX 셸 규칙으로 분해하면 소실되므로
    단어 사이의 역슬래시만 `/` 로 바꾼 뒤 분해한다. 따옴표 짝이 맞지 않는 줄은
    해당 줄만 건너뛴다.
    """
    text = HEREDOC.sub("<<heredoc", command)
    text = re.sub(r"(?<=[\w.:])\\(?=[\w.])", "/", text)
    try:
        chunks = [text.replace("\n", " ; ")]
        tokens_list = [_shlex(chunks[0])]
    except ValueError:
        tokens_list = []
        for line in text.splitlines():
            try:
                tokens_list.append(_shlex(line))
            except ValueError:
                continue

    segments = []
    for tokens in tokens_list:
        current, skip_next = [], False
        for tok in tokens:
            if skip_next:
                skip_next = False
            elif tok in SEPARATORS or tok == "$":
                if current:
                    segments.append(current)
                current = []
            elif tok in REDIRECT_ONLY:
                skip_next = True
            elif re.match(r"^(?:\d?[<>]|&>)", tok):
                continue
            else:
                current.append(tok)
        if current:
            segments.append(current)
    return segments


def _shlex(text: str):
    lex = shlex.shlex(text, posix=True, punctuation_chars=";&|()")
    lex.whitespace_split = True
    lex.commenters = ""
    return list(lex)


def program_and_args(segment):
    """(실행 대상, 인자, 인라인 코드 여부)를 반환한다."""
    i = 0
    while i < len(segment):
        tok = segment[i]
        if re.match(r"^[A-Za-z_]\w*=", tok) or tok.lower() in WRAPPERS:
            i += 1
            continue
        break
    if i >= len(segment):
        return None, [], None

    prog, rest = segment[i], segment[i + 1:]
    if not PYTHON_RE.match(_basename(prog)):
        return prog, rest, None

    j = 0
    while j < len(rest) and rest[j].startswith("-"):
        opt = rest[j]
        if opt == "-c":
            return prog, rest[j + 2:], rest[j + 1] if j + 1 < len(rest) else ""
        if opt == "-":
            return prog, rest[j + 1:], ""          # 표준입력 코드. 본문은 명령 전문에서 검사한다
        if opt == "-m":
            return None, [], None
        j += 2 if opt in PY_OPTS_WITH_ARG else 1
    if j >= len(rest):
        return prog, [], ""                        # `python3 <<EOF` 형태
    return rest[j], rest[j + 1:], None


# --------------------------------------------------------------------------
# 판정
# --------------------------------------------------------------------------

def is_no_effect(args) -> bool:
    return not args or any(a in NO_EFFECT_FLAGS for a in args)


def _cut(text: str, limit: int) -> str:
    return text[:limit] + ("..." if len(text) > limit else "")


def _indent(text: str) -> str:
    return "\n".join("    " + line for line in text.strip("\n").splitlines())


def _read_body(raw_path: str) -> str:
    path = Path(os.path.expanduser(raw_path))
    path = path if path.is_absolute() else ROOT / path
    try:
        return _cut(path.read_text(encoding="utf-8", errors="ignore"), BODY_CHARS)
    except OSError:
        return "(파일을 읽지 못했습니다. 경로를 확인하십시오)"


def describe_args(args, command: str = "") -> str:
    lines, i = [], 0
    while i < len(args):
        tok = args[i]
        if tok.startswith("-"):
            key, _, inline = tok.partition("=")
            if inline:
                value = inline
            elif i + 1 < len(args) and not args[i + 1].startswith("-"):
                value = args[i + 1]
                i += 1
            else:
                value = None
            if value is None:
                lines.append(f"  {key}")
            elif key in ("--message", "-m", "--body"):
                lines.append(f"  본문:\n{_indent(_cut(value, BODY_CHARS))}")
            elif key == "--message-file":
                lines.append(f"  본문 ({value}):\n{_indent(_read_body(value))}")
            else:
                lines.append(f"  {key}: {_cut(value, 120)}")
        else:
            lines.append(f"  대상: {_cut(tok, 80)}")
        i += 1
    if "--stdin" in args:
        m = HEREDOC.search(command)
        body = _cut(m.group("body"), BODY_CHARS) if m else "(표준입력 본문을 찾지 못했습니다. 명령 전문을 확인하십시오)"
        lines.append(f"  본문:\n{_indent(body)}")
    return "\n".join(lines)


def is_file_delete(name: str, detail: str) -> bool:
    lowered = name.lower()
    deleting = re.search(r"delete|remove|삭제", lowered) is not None
    about_files = re.search(r"file|drive|sharepoint|onedrive|site|document|파일|문서", lowered) or FILE_PATH_HINT.search(detail)
    return bool(deleting and about_files)


def header(label: str, detail: str, deleting_hint: str = "") -> str:
    lines = []
    if is_file_delete(label + " " + deleting_hint, detail):
        lines.append("[주의] SharePoint/OneDrive 파일 삭제 요청입니다. 원칙적으로 수행하지 않는 작업이므로, "
                     "반드시 필요하다고 판단하신 경우에만 승인하십시오.")
    lines.append(f"[Graph 쓰기: {label}] 본부장님 계정으로 실행됩니다. 승인 후에는 되돌리기 어렵습니다.")
    return "\n".join(lines)


def check_graph_command(prog, args, writes, reads, command):
    name = _basename(prog).lower()
    script_to_cmd = {script.lower(): cmd for cmd, (script, _) in writes.items()}

    if name in GRAPH_NAMES:
        if not args or args[0] not in writes:
            return None
        sub, sub_args = args[0], args[1:]
    elif name in script_to_cmd:
        sub, sub_args = script_to_cmd[name], args
    else:
        return check_python_file(prog, name, reads, command)

    if is_no_effect(sub_args):
        return None
    label = writes[sub][1]
    body = describe_args(sub_args, command)
    return f"{header(label, body, sub)}\n명령: {_basename(prog)} {sub}\n{body}"


def check_python_file(prog, name, reads, command):
    # `_` 로 시작하는 파일은 다른 스크립트가 참조하는 공용 모듈이다
    if not name.endswith(".py") or name in reads or name.startswith("_"):
        return None
    path = Path(os.path.expanduser(prog))
    path = path if path.is_absolute() else ROOT / path
    try:
        path = path.resolve()
        path.relative_to(ROOT)
        code = path.read_text(encoding="utf-8", errors="ignore")[:SCAN_BYTES]
    except (OSError, ValueError):
        return None
    found = scan_code(code)
    if not found:
        return None
    return (f"{header(f'{found} 요청 (스크립트 {name})', code)}\n"
            f"이 스크립트는 Graph 에 {found} 요청을 보내는 코드를 담고 있습니다.\n"
            f"명령: {command[:PREVIEW_CHARS]}")


def scan_code(code: str):
    """코드에 Graph 쓰기 요청이 있으면 해당 메서드를, 없으면 None 을 반환한다."""
    if not CODE_GRAPH_REF.search(code):
        return None
    methods = set()
    for m in CODE_WRITE_CALL.finditer(code):
        methods.add((m.group("m1") or m.group("m2") or m.group("m3")).upper())
    if not methods:
        return None
    if methods == {"POST"}:
        paths = {p for p in CODE_GRAPH_PATH.findall(code)}
        if paths and all(p.startswith(READ_ONLY_POST_PATHS) for p in paths):
            return None
    for verb in ("DELETE", "PATCH", "PUT", "POST"):
        if verb in methods:
            return verb
    return None


def _graph_urls(tokens):
    return [t for t in tokens if GRAPH_HOST.search(t)]


def check_http_client(prog, args, command):
    name = _basename(prog).lower().removesuffix(".exe")
    if name in ("curl", "wget"):
        method = None
        for i, a in enumerate(args):
            nxt = args[i + 1] if i + 1 < len(args) else ""
            if a in ("-X", "--request"):
                method = nxt.upper()
            elif a.startswith("-X") and len(a) > 2:
                method = a[2:].upper()
            elif a.startswith("--method="):
                method = a.split("=", 1)[1].upper()
            elif method is None and (a in ("-d", "-F", "-T", "--form", "--json", "--upload-file")
                                     or a.startswith(("--data", "--post-", "--body-"))):
                method = "POST"
        if "-G" in args or "--get" in args:
            method = "GET"
        urls = _graph_urls(args) or (_graph_urls([command]) and ["(변수)"])
    elif name in PS_HTTP_CMDLETS:
        method = "GET"
        for i, a in enumerate(args):
            if a.lower() in ("-method", "-custommethod") and i + 1 < len(args):
                method = args[i + 1].upper()
        urls = _graph_urls(args) or (_graph_urls([command]) and ["(변수)"])
        if name == "invoke-mggraphrequest":
            urls = urls or ["(Graph SDK)"]
    else:
        return None

    if not urls or method not in WRITE_METHODS:
        return None
    if method == "POST" and all(any(p in u for p in READ_ONLY_POST_PATHS) for u in urls):
        return None
    target = urls[0][:200]
    return f"{header(f'{method} 직접 호출', target, method)}\n대상: {target}\n명령: {command[:PREVIEW_CHARS]}"


def check_bash(command: str):
    writes, reads = load_registry()
    for segment in split_segments(command):
        prog, args, inline = program_and_args(segment)
        if prog is None:
            continue
        if inline is not None:
            code = inline or command
            found = scan_code(code)
            if found:
                return (f"{header(f'{found} 요청 (인라인 코드)', code)}\n"
                        f"명령: {command[:PREVIEW_CHARS]}")
            continue
        if MG_WRITE_CMDLET.match(_basename(prog)):
            return f"{header(_basename(prog), command, _basename(prog))}\n명령: {command[:PREVIEW_CHARS]}"
        reason = check_http_client(prog, args, command) or check_graph_command(prog, args, writes, reads, command)
        if reason:
            return reason
    return None


def check_mcp(tool_name: str, tool_input):
    parts = tool_name.split("__")
    if len(parts) < 3 or not MCP_SERVER_HINT.search(parts[1]):
        return None
    words = [w.lower() for w in re.findall(r"[A-Za-z][a-z]*|[A-Z]+(?![a-z])", parts[-1])]
    if not words or words[0] in MCP_READ_VERBS or not (set(words) & MCP_WRITE_VERBS):
        return None
    detail = json.dumps(tool_input, ensure_ascii=False)[:PREVIEW_CHARS]
    return f"{header(parts[-1], detail, parts[1] + ' ' + parts[-1])}\n입력: {detail}"


# --------------------------------------------------------------------------

def ask(reason):
    print(json.dumps({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": "ask",
            "permissionDecisionReason": reason,
        }
    }, ensure_ascii=False))
    return 0


try:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from _heartbeat import beat as _beat
except Exception:                                    # pragma: no cover
    def _beat(*_a, **_kw):
        return None


def main():
    _beat("confirm_graph_writes")
    try:
        payload = json.load(sys.stdin)
    except (json.JSONDecodeError, ValueError):
        return 0

    tool = payload.get("tool_name", "")
    data = payload.get("tool_input", {}) or {}
    try:
        if tool in ("Bash", "PowerShell"):
            command = data.get("command", "")
            reason = check_bash(command) if isinstance(command, str) else None
        elif tool.startswith("mcp__"):
            reason = check_mcp(tool, data)
        else:
            reason = None
    except Exception as exc:
        print(f"confirm_graph_writes: 판정에 실패하여 통과 처리합니다 ({type(exc).__name__}: {exc})", file=sys.stderr)
        return 0
    return ask(reason) if reason else 0


if __name__ == "__main__":
    sys.exit(main())
