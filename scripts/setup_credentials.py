#!/usr/bin/env python3
"""Microsoft Graph 자격증명을 이 컴퓨터의 보안 저장소에 넣는다.

누가 실행하는가
---------------
**에이전트다.** 본부장은 터미널을 열지 않는다. 대화로 값을 말하면 에이전트가
이 스크립트를 호출해 저장한다.

    본부장 : "설정해 주세요. Client ID 는 ..., Tenant ID 는 ..., Secret 은 ..."
    에이전트: python3 scripts/setup_credentials.py --stdin <<'JSON'
              {"client_id": "...", "tenant_id": "...", "client_secret": "..."}
              JSON

저장 위치
---------
    macOS   로그인 키체인
    Windows DPAPI (사용자 계정에 묶인 암호화 파일)

값은 워크스페이스 파일에 절대 쓰지 않는다. `.env` 도 만들지 않는다.

입력 경로는 하나뿐이다
----------------------
값은 **대화창을 통해서만** 받는다. 입력 창을 띄우는 경로는 없앴다.
본부장이 다뤄야 할 화면이 늘어나기 때문이다. 시크릿이 세션 로그에 남는
문제는 SECURITY.md 에 적었고, PoC 종료 시 재발급으로 처리한다.

확인만
------
    python3 scripts/setup_credentials.py --check
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import secret_store as ss                                    # noqa: E402

GUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
                  r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

FIELDS = [
    ("client_id", "Client ID", ss.GRAPH_CLIENT_ID, False),
    ("tenant_id", "Tenant ID", ss.GRAPH_TENANT_ID, False),
    ("client_secret", "Client Secret", ss.GRAPH_CLIENT_SECRET, True),
]


def validate(values: dict[str, str]) -> list[str]:
    problems = []
    for key, label, _, is_secret in FIELDS:
        value = (values.get(key) or "").strip()
        if not value:
            problems.append(f"{label} 이(가) 비어 있습니다")
            continue
        if not is_secret and not GUID.match(value):
            problems.append(
                f"{label} 형식이 GUID 가 아닙니다 "
                f"(예: 00000000-0000-0000-0000-000000000000)"
            )
        if is_secret and len(value) < 20:
            problems.append(f"{label} 이(가) 너무 짧습니다. 값을 다시 확인하십시오")
        if is_secret and GUID.match(value):
            problems.append(
                f"{label} 자리에 GUID 가 들어왔습니다. "
                f"Secret 값(Entra 의 '값' 열)인지 확인하십시오"
            )
    return problems


def store(values: dict[str, str]) -> str:
    where = ""
    for key, label, service, _ in FIELDS:
        where = ss.keychain_set(service[1], values[key])
    return where


def read_back() -> dict[str, str]:
    return {key: ss.keychain_get(service[1]) for key, _, service, _ in FIELDS}


def report(values: dict[str, str], where: str = "") -> int:
    print()
    if where:
        print(f"저장 위치: {where}")
    missing = []
    for key, label, _, is_secret in FIELDS:
        value = values.get(key) or ""
        if value:
            print(f"  OK   {label:<14} {ss.mask(value)}")
        else:
            print(f"  없음 {label:<14} -")
            missing.append(label)
    print()
    if missing:
        print("아직 없는 값: " + ", ".join(missing))
        return 1
    print("다음: python3 bin/graph login  (브라우저가 열립니다)")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--stdin", action="store_true",
                   help="JSON 을 표준입력으로 받습니다 (기본값, 생략 가능)")
    g.add_argument("--check", action="store_true", help="저장 상태만 확인합니다")
    args = ap.parse_args()

    if args.check:
        return report(read_back())

    raw = sys.stdin.read().strip()
    if not raw:
        print("표준입력이 비어 있습니다. JSON 을 전달하십시오:\n"
              '  {"client_id": "...", "tenant_id": "...", "client_secret": "..."}',
              file=sys.stderr)
        return 2
    try:
        values = json.loads(raw)
    except json.JSONDecodeError as exc:
        print(f"JSON 을 읽지 못했습니다: {exc}", file=sys.stderr)
        return 2
    if not isinstance(values, dict):
        print("JSON 최상위는 객체여야 합니다.", file=sys.stderr)
        return 2

    problems = validate(values)
    if problems:
        print("입력값에 문제가 있습니다. 저장하지 않았습니다.", file=sys.stderr)
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        return 2

    try:
        where = store(values)
    except Exception as exc:
        print(f"저장 실패: {exc}", file=sys.stderr)
        return 1

    return report(read_back(), where)


if __name__ == "__main__":
    sys.exit(main())
