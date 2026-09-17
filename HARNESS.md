# HARNESS.md: 실행 환경 (VS Code + Claude Code 확장)

이 스켈레톤은 **VS Code 에서 실행되는 공식 Claude Code 확장**(`anthropic.claude-code`,
Claude Code CLI 기반)에서 동작합니다. 본부장 PC 는 모두 Windows 입니다.

공식 확장이므로 `.claude/settings.json` 의 훅, 권한 등록은 **표준으로 지원됩니다.**
그럼에도 배포 직후 `/selftest` 를 한 번 실행하는 이유는 다음과 같습니다.

- 이 컴퓨터에 **Python 이 없으면** 훅 스크립트 자체가 실행되지 않습니다.
- **워크스페이스를 신뢰하지 않았으면** 권한 설정 전체가 무시됩니다.
- **다른 폴더에서 확장을 열었으면**(멀티루트 워크스페이스 등) 훅이 참조하는 프로젝트
  루트가 어긋나 설정이 읽히지 않습니다.

세 경우 모두 겉보기에는 정상 동작하면서 안전장치만 빠진 상태가 됩니다.

---

## 0. 가장 먼저 할 것

배포 후 **본부장님이 사용하시기 전에** 한 번 통과시킵니다.

```
/selftest
```

훅이 하나라도 동작하지 않으면 실사용을 시작하지 않습니다.

---

## 1. 왜 검증이 필요한가

이 스켈레톤의 안전 설계는 모두 훅에 기반합니다. VS Code + Claude Code 확장에서
훅 실행은 대부분 문제가 되지 않지만, 위의 세 가지 로컬 조건
(Python 부재, 워크스페이스 미신뢰, 프로젝트 루트 불일치) 중 하나만 해당해도 훅은
**오류 없이** 실행되지 않습니다. 겉보기에는 정상 동작하고, 메일 발송 확인 창만
표시되지 않습니다.

> 안전장치가 없는 상태보다 위험한 것은 **없는데 있다고 믿는 상태**입니다.

없다는 것을 알면 주의하지만, 있다고 믿으면 그대로 맡기게 됩니다. 따라서 훅이
실행될 때마다 `logs/.harness/` 에 기록을 남기고, `verify_harness.py` 가 그 기록을
읽어 판정합니다. **"파일이 있는가"가 아니라 "실제로 실행되었는가"를 확인합니다.**

판정 기준점은 `session_start` 입니다. 세션이 한 번이라도 열렸다면 이 훅은 반드시
실행되었어야 합니다. 그 기록이 있는데 다른 훅의 기록이 없다면 실제 문제가 있는
것으로, Python 경로나 프로젝트 루트 설정에 구체적인 원인이 있다는 뜻입니다.

---

## 2. 확인할 것

`verify_harness.py` 로 직접 확인하거나 `/selftest` 로 확인합니다.

| # | 확인 항목 | 왜 중요한가 | 확인 방법 |
| ---: | --- | --- | --- |
| 1 | **Python 3.11 이상**이 PATH 에 있는가 | 없으면 훅, `bin/graph` 모두 오류 없이 실행되지 않음 | `py --version` (Windows 에는 보통 `py` 만 있음) |
| 2 | **VS Code 가 이 폴더를 신뢰**했는가 | 미신뢰면 `permissions.allow` 전체가 무시됨 | 아래 §4 |
| 3 | 확장이 이 폴더를 **프로젝트 루트**로 인식하는가 | 어긋나면 `CLAUDE.md`, 훅, 명령이 모두 읽히지 않음 | `verify_harness.py` 의 `프로젝트 루트` 행 |
| 4 | `.claude/settings.json` 의 **훅 등록**이 실제로 실행되는가 | 안전장치 전부 | `/selftest` |
| 5 | `permissions.allow` 를 존중하는가 | 조회마다 확인 창이 표시되어 사용이 어려워짐 | 조회를 몇 차례 요청해 봄 |
| 6 | 통합 터미널이 **PowerShell 인가 Git Bash 인가** | 무인 실행, 스크립트 호출 표기가 다름 | VS Code 하단 터미널 드롭다운 |
| 7 | **MCP 설정**을 어디서 읽는가 (`.mcp.json` 또는 `claude mcp add` 등록) | Confluence, Jira 연결 | `claude mcp list` |
| 8 | **헤드리스 실행**(`claude -p`)이 가능한가, CLI 바이너리 경로는 어디인가 | 06:00, 08:00, 17:00 무인 루틴 | 아래 §5 |
| 9 | 대화 기록 **저장 위치와 보존 기간** | 감사 로그 정책 (`SECURITY.md` §8) | VS Code / Claude Code 확장 설정 |

1~4 는 **막히면 대안이 없습니다.** 5~9 는 대안이 있습니다.

---

## 3. 깨졌을 때 대응표

`verify_harness.py` 가 실패로 판정한 항목마다 아래 표에서 해당 행을 찾습니다.

| 증상 | 원인 | 조치 |
| --- | --- | --- |
| 훅 파일은 있는데 **실행 흔적 없음**, 오류 메시지도 없음 | Python 이 PATH 에 없음 | `py --version` 확인. 없으면 python.org 설치본 또는 `winget install --id Python.Python.3.12 --scope user` 로 설치 후 VS Code 재시작 |
| `프로젝트 루트` 불일치 | 이 폴더가 아니라 상위/다른 폴더를 열었음 (멀티루트 워크스페이스 포함) | VS Code 에서 `파일 → 폴더 열기` 로 이 폴더 자체를 단일 루트로 다시 엶 |
| 조회마다 확인 창 | 워크스페이스 미신뢰 | §4 |
| `session_start` 만 안 됨 | 세션이 아직 한 번도 열리지 않았음 | 새 대화창을 한 번 시작한 뒤 재확인 |
| 파일 조작, 셸 명령마다 **"안전 훅을 실행하지 못했습니다" 확인 창** | 훅 실행기가 Python 을 못 찾음. 조용히 통과시키지 않고 확인 창으로 바꾼 것 (2026-09-17) | 위 첫 행과 같음. 설치했는데도 뜨면 `py --version` 과 `%LOCALAPPDATA%\Programs\Python\` 아래 설치 여부 확인 |
| `.claude/hooks/run` 또는 `bin/graph` 가 **CRLF** | git 이 줄바꿈을 Windows 형식으로 바꿔 받음 | 스켈레톤을 zip 으로 다시 복사. git 이면 `.gitattributes` 가 있는지 확인하고 다시 체크아웃 |
| `keep_memory_portable` 안 됨 | Python 미설치, 또는 `.claude/hooks/run` 실행 권한 문제 | `.claude/hooks/run keep_memory_portable.py` 를 직접 호출해 오류 메시지 확인 |
| `protect_secrets` 안 됨 | 위와 동일 | 위와 동일. **가장 심각하므로** 원인을 못 찾으면 §6 축소 운영으로 전환 |
| `confirm_graph_writes` 안 됨, 또는 `Graph 쓰기 판정` 실패 | 위와 동일, 또는 `bin/graph.py` 의 COMMANDS 형식 변경 | `.claude/hooks/run confirm_graph_writes.py` 로 직접 확인. 원인을 못 찾으면 §6 축소 운영으로 전환 |
| `/morning-brief` 가 동작하지 않음 | 명령 파일 인식 지연 (드물게 발생) | 평상어로 호출 (§7). VS Code 재시작으로도 대부분 해결됨 |
| 무인 루틴이 실행되지 않음 | `claude` 가 작업 스케줄러의 PATH 에 없음 | §5 |

---

## 4. 워크스페이스 신뢰

VS Code 는 처음 여는 폴더에 대해 **"Do you trust the authors of the files in this
folder?"** 대화상자를 표시합니다. **Trust** 를 선택해야 `.claude/settings.json` 의
권한, 훅 설정이 적용됩니다. Claude Code 확장도 별도로 신뢰를 한 번 더 확인할 수 있습니다.

신뢰하지 않으면 CLI 에서도 다음과 같은 경고가 남습니다.

```
Ignoring N permissions.allow entries from .claude/settings.json:
this workspace has not been trusted.
```

**훅은 워크스페이스 신뢰와 무관하게 동작하므로 안전장치는 유지됩니다.** 영향을
받는 것은 사용성입니다. 조회할 때마다 확인 창이 표시되어 사용이 어려워집니다.

해소 방법:

1. VS Code 로 이 폴더를 열 때 표시되는 신뢰 대화상자에서 **Trust** 를 선택합니다.
2. 이미 미신뢰로 진행했다면, 명령 팔레트(`Ctrl+Shift+P`) → `Workspaces: Manage
   Workspace Trust` 에서 다시 신뢰를 부여합니다.
3. Claude Code CLI 자체의 신뢰 상태는 `~/.claude.json` 의 해당 경로에서
   `hasTrustDialogAccepted: true` 로도 확인할 수 있습니다.

**본부장님께 신뢰 확인 창이 표시되지 않도록** 챔피언이 설정 단계에서 완료해 둡니다.

---

## 5. 무인 루틴 (06:00, 08:00, 17:00)

무인 실행은 VS Code 가 아니라 **Claude Code CLI 를 직접 호출**합니다. CLI 는 보통
npm 전역 설치(`%APPDATA%\npm\claude.cmd`)이므로 사용자 PATH 에 있지만, **작업
스케줄러는 사용자 PATH 를 물려받지 않을 수 있습니다.** 이 경우 경로를 지정합니다.

Windows (1순위):

```powershell
$env:HMG_CLAUDE_BIN = "$env:APPDATA\npm\claude.cmd"
.\scripts\run_routine.ps1 morning-brief
```

작업 스케줄러 등록 예 (평일 08:00, 관리자 PowerShell):

```powershell
$a = New-ScheduledTaskAction -Execute "powershell.exe" `
       -Argument "-NoProfile -ExecutionPolicy Bypass -File C:\<워크스페이스>\scripts\run_routine.ps1 morning-brief"
$t = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Mon,Tue,Wed,Thu,Fri -At 08:00
Register-ScheduledTask -TaskName "HMG-Agent-MorningBrief" -Action $a -Trigger $t
```

`run_routine.ps1` 은 `HMG_CLAUDE_BIN` → PATH → 흔한 설치 위치(npm 전역, VS Code
확장 번들 경로) 순으로 찾습니다. 찾지 못하면 확인한 경로를 로그에 남기고 중단합니다.

**헤드리스 실행이 불가능하면** 무인 루틴 대신, 본부장님이 아침에
`/morning-brief` 를 한 번 실행하시는 방식으로 전환합니다. 루틴 자체는 그대로 동작합니다.
제외되는 것은 자동 실행이며 기능은 유지됩니다.

---

## 6. 발송 수단을 물리적으로 없애는 축소 운영

Graph 쓰기에는 확인 창이 표시됩니다. 그것으로도 부족해 발송 기능 자체를 제거해야 하는
본부장님이거나 훅이 동작하지 않는 PC 라면, 안전장치를 **파일 배치로** 구성합니다.

```powershell
New-Item -ItemType Directory -Force -Path _disabled | Out-Null
Move-Item scripts\reply_outlook_mail.py, scripts\send_teams_reply.py, `
  scripts\post_teams_channel_message.py, scripts\create_outlook_event.py `
  -Destination _disabled
```

에이전트가 호출할 수 있는 발송 수단이 물리적으로 제거됩니다. 초안은 `drafts/` 에
그대로 저장되고, 본부장님이 직접 복사해 발송하십니다.

**규칙으로 막는 것과 도구를 제거하는 것은 다릅니다.** 규칙에만 의존하는 것은
안전장치가 아닙니다.

---

## 7. 슬래시 명령과 평상어 호출

VS Code + Claude Code 확장은 `/` 로 시작하는 슬래시 명령을 표준으로 지원합니다.
그럼에도 평상어 호출표(`SYSTEM.md` §6, `ROUTINES.md`)를 두는 이유는
**본부장님이 명령어 이름을 외우실 필요가 없어야 하기 때문입니다.**

| 평상어 | 루틴 |
| --- | --- |
| "오늘 뭐 있지?" / "아침 브리핑" | R2 아침 브리핑 |
| "오늘 시장 어때?" | R1 시장 브리핑 |
| "10시 회의 준비해줘" | R3 회의 준비 |
| "이거 답장 좀 써줘" | R4 초안 작성 |
| "이 보고서 검토해줘" | R5 결재 검토 |
| "그 과제 어디까지 됐지?" | R6 과제 추적 |
| "회의 정리해줘" | R7 회의 정리 |
| "오늘 정리해줘" | R8 회고 |
| "비서 역할 해줘" (최초) | 부트스트랩 |

**본부장님께는 평상어 호출이 더 자연스럽습니다.** 슬래시 명령은 챔피언용
단축 경로로 활용합니다.

---

## 8. 하네스를 교체할 때

현재 기본 하네스는 **VS Code + Claude Code 확장**입니다. 사내에서 다른 실행
도구를 표준으로 정하는 상황에 대비해, 이 스켈레톤은 하네스 종속 요소와 비종속
요소를 처음부터 구분해 두었습니다.

| 그대로 옮겨지는 것 | 하네스 종속 |
| --- | --- |
| `SYSTEM.md` `PROFILE.md` `ORG.md` `ROUTINES.md` `BOOTSTRAP.md` `CONNECTIONS.md` `SECURITY.md` | `.claude/settings.json` (훅, 권한 등록 형식) |
| `scripts/` 전부 (표준 라이브러리만 씀) | `.claude/commands/` (슬래시 명령 형식) |
| `templates/` `knowledge_base/` 및 모든 산출물 | `.claude/hooks/` 의 **입출력 규약** (스크립트 로직은 유지) |

하네스를 교체하면 오른쪽 열만 다시 작성합니다. 왼쪽 열은 수정하지 않습니다.
이후 새 하네스에서 `/selftest` 를 다시 통과시킵니다.

본부장 PC 에서는 **git 을 사용하지 않습니다.** 배포는 폴더 전체 복사(`SETUP.md` §0-2)로
하고, 버전 관리나 커밋 이력에 기억을 의존하지 않습니다. (스켈레톤 자체의 개발
이력은 개발 리포에 있습니다. `DEVELOPMENT.md`) 장기기억은 이 폴더 안의
마크다운 파일에만 둔다는 원칙(`SYSTEM.md` §8)과 같은 이유입니다. git 이력도
이 폴더를 다른 PC 로 옮기면 사라지거나 손상될 수 있는 하네스 종속 요소입니다.

---

## 9. PATH 가 깨진 셸: `ls`, `cp` 도 실행되지 않을 때

일부 사내 PC(특히 DLP/보안 에이전트가 설치된 잠금 PC)에서는 에이전트의 Bash 도구가
**Windows 형식 PATH(세미콜론 구분, `C:\...`)를 변환 없이 그대로** 물려받습니다.
Git Bash 는 원래 로그인 셸을 통해 PATH 를 POSIX 형식(콜론 구분, `/usr/bin` 포함)
으로 변환하는데, 이 변환이 빠지면 bash 의 명령 탐색기가 세미콜론을 경로
구분자로 인식하지 못해 **사실상 어떤 명령도 찾지 못합니다.** `ls`, `cp`, `mkdir`,
`grep`, `find` 는 물론 `node`, `npm`, `claude` 처럼 실제로 설치된 명령까지
모두 `command not found` 가 표시됩니다.

**확인 방법**

```bash
echo $PATH
```

세미콜론(`;`)과 `C:\` 형식이 보이면 이 증상입니다. 정상이라면 콜론(`:`)과
`/c/...` 형식이어야 합니다.

**대응**

1. **가능하면 셸 명령 대신 에이전트 전용 도구를 사용합니다.** 파일 읽기/쓰기/검색은
   Bash 의 `cat`/`cp`/`grep`/`find` 가 아니라 에이전트의 Read/Write/Edit/Glob/Grep
   도구로 합니다. 이 도구들은 PATH 에 의존하지 않으므로 이 증상의 영향을 받지 않습니다.
2. **Bash 가 꼭 필요하면 전체 경로(POSIX 스타일)로 호출합니다.** 일반적인 위치:

   | 명령 | 일반적인 전체 경로 |
   | --- | --- |
   | `ls`, `cp`, `mkdir`, `grep`, `find`, `cat` | `/usr/bin/<명령>` (Git Bash 내장 coreutils) |
   | `node` | `/c/Program Files/nodejs/node.exe` |
   | `npm` | `/c/Program Files/nodejs/npm.cmd` |
   | `claude` (전역 설치 시) | `/c/Users/<계정>/AppData/Roaming/npm/claude.cmd` |
   | `python`/`py` (설치 위치에 따라 다름) | `py --version` 이 안 되면 `/c/Users/<계정>/AppData/Local/Programs/Python/Python3xx/python.exe` 확인 |
   | `powershell` | `/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe` |

3. **PowerShell 이 꼭 필요하면 전체 경로로 호출하고 `-NoProfile` 을 붙입니다.**

   ```bash
   /c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -Command "Get-ChildItem"
   ```

4. `bin/graph`, `.claude/hooks/run` 은 `python3`/`py`/`python` 을 순서대로
   찾도록 설계되어 있지만(§2 참고), 이 PATH 증상이 있으면 그 탐색도 실패합니다.
   이 증상이 의심되면 **먼저 `echo $PATH` 로 확인**하고, 세미콜론이
   보이면 위 표의 전체 경로 방식으로 직접 호출해 진단합니다.

이 항목은 스켈레톤의 문제가 아니라 **PC 환경이 Bash 도구에 넘기는
PATH 형식의 문제**입니다. 문서나 훅 수정으로는 해결할 수 없으며, 명령을 전체
경로로 호출하거나 전용 도구를 사용하는 방식으로 우회합니다.
