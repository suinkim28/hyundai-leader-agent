#!/usr/bin/env python3
"""훅의 실제 실행 흔적을 기록한다.

목적
----
안전장치가 없는 상태보다 위험한 것은 **동작하지 않는데 동작한다고 믿는 상태**다.

VS Code + Claude Code 확장은 `.claude/settings.json` 의 훅 등록을 표준으로
따른다. 다만 Python 이 설치되지 않았거나, 워크스페이스를 신뢰하지 않았거나,
프로젝트 루트가 다르게 지정되면 훅은 **오류 표시 없이 무시된다.**
이 경우 메일 발송 확인 창이 표시되지 않으며, 사고 발생 후에야 인지하게 된다.

따라서 훅 실행 시마다 흔적을 기록한다. `scripts/verify_harness.py` 가 이 흔적을
읽어 "이 하네스에서 훅이 실제로 동작하는가"를 판정한다.

이 모듈은 **예외를 발생시키지 않는다.** 실행 흔적 기록 실패로 인해
안전장치가 중단되어서는 안 된다.
"""

from __future__ import annotations

import json
import os
import time
from pathlib import Path

BEAT_DIR = Path(__file__).resolve().parents[2] / "logs" / ".harness"


def beat(hook_name: str, detail: str = "") -> None:
    """훅 실행 흔적 한 건을 기록한다. 실패 시 예외 없이 넘어간다.

    `verify_harness.py` 가 훅을 직접 실행하는 경우(HARNESS_SELFTEST=1)에는
    기록하지 않는다. 이 경우의 흔적은 하네스가 훅을 호출했다는 증거가 아니다.
    """
    if os.environ.get("HARNESS_SELFTEST"):
        return
    try:
        BEAT_DIR.mkdir(parents=True, exist_ok=True)
        payload = {
            "hook": hook_name,
            "at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            "epoch": int(time.time()),
            "detail": detail[:200],
            "cwd": os.getcwd()[:300],
        }
        (BEAT_DIR / f"{hook_name}.json").write_text(
            json.dumps(payload, ensure_ascii=False), encoding="utf-8"
        )
    except Exception:
        pass
