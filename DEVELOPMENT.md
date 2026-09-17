# DEVELOPMENT.md: 개발자용

이 문서는 **스켈레톤을 만들고 배포하는 담당자**(엘리스)를 위한 문서입니다.
본부장님 PC 에서는 참조하지 않으며, 본부장님·챔피언용 문서(`README.md`, `SETUP.md` 등)에는
이 문서의 내용을 포함하지 않습니다. 해당 문서들은 처음 읽는 사람 기준으로
**현재 무엇을 하는지**만 기술하고, 과거 경위는 모두 이 문서에 둡니다.

---

## 1. 리포와 배포

| 항목 | 값 |
| --- | --- |
| 원본 (기본 push) | GitLab `git.elicer.io/elice/ax/projects/hyundai-leader-agent` |
| 공개 미러 | GitHub `github.com/suinkim28/hyundai-leader-agent`. `git push github main` 을 별도 실행 |
| 배포물 | GitHub `main` 을 zip 으로 받아 본부장님 PC 에 폴더째 복사. `.git` 이 없으므로 본부장님 PC 에서는 git 을 사용하지 않음 |
| 사내망 작업 반영 | 사내망에서는 git 을 사용할 수 없음. zip 으로 받아 이 리포에 덮어씀. Windows 를 거치면 실행 비트가 모두 사라지므로 내용만 덮어씀: `rsync -rc --no-perms --exclude PROFILE.md --exclude ORG.md --exclude '__pycache__/' <zip>/ ./` |

`PROFILE.md`, `ORG.md` 와 산출물 폴더 전부(`attachments/`, `briefings/`,
`knowledge_base/`, `logs/`, `meetings/`, `decisions/`, `drafts/`, `projects/`)는
`.gitignore` 에 있어 `.gitkeep` 외에는 커밋되지 않습니다. 그래도 **`git add -A` 는
사용하지 않습니다.** 2026-09-03 에 이 명령으로 본부장님 프로파일과 전사본이 커밋되어
히스토리를 다시 구성했습니다.

---

## 2. 배포 전 확인: 개인 데이터를 비운다

**폴더 복사는 `.gitignore` 를 적용하지 않습니다.** 개발 중 축적된 본부장님 데이터가
있으면 그대로 다음 본부장님 PC 로 복사됩니다. 이 경우 다음 두 문제가 함께 발생합니다.

- `PROFILE.md` 상태가 `진행중` 이므로 새 PC 에서 부트스트랩 훅이 실행되지 않음
- `attachments/raw/` 에 이전 본부장님의 전사본이 있어, 새 본부장님의 에이전트가
  이전 본부장님 기준으로 개인화를 시작함

배포용 zip 을 만들기 전에 아래 항목을 모두 충족해야 합니다.

- [ ] `PROFILE.md` 와 `ORG.md` 가 `templates/` 의 원본과 같다
- [ ] 아래 폴더에 `.gitkeep` 외의 파일이 없다: `attachments/raw/`,
      `attachments/extracted/`, `meetings/logs/`, `meetings/transcripts/`,
      `decisions/`, `drafts/`, `briefings/`, `projects/`,
      `knowledge_base/` (`transcription_glossary.txt` 는 남긴다)
- [ ] `logs/` 가 비어 있다. **`logs/.harness/` 도 비운다.** 훅 실행 흔적이 남아
      있으면 새 PC 의 `/selftest` 가 24시간 동안 개발자 PC 의 흔적으로 통과한다
- [ ] `__pycache__/`, `.tmp/` 가 없다

```bash
git status --porcelain            # 추적 파일 변경 없음
git clean -ndX                    # 삭제될 무시 파일 미리보기. PROFILE.md, ORG.md, logs/... 가 보여야 한다
git clean -fdX                    # 실제 삭제 (추적 파일은 건드리지 않는다)
```

`git clean -X` 는 `.gitignore` 대상만 삭제하므로 소스에는 영향이 없습니다. 산출물
폴더가 모두 ignore 대상이므로 이 명령 한 번으로 개인 데이터가 삭제됩니다.

---

## 3. 개발 환경

macOS 는 **테스트 전용**입니다. 본부장님 PC 는 모두 Windows 이므로 문서와 명령
예시는 Windows 기준으로 작성합니다. macOS 에서만 동작하는 기능(키체인 `security`
명령, `open`)은 코드에 있더라도 문서에는 기재하지 않습니다.

### 3-1. 엘리스 테넌트 테스트 앱

현대차 앱(`HMG-LeaderAXSession-PILOT`)은 `@hyundai.com` 계정만 로그인할 수 있어
사외에서는 사용할 수 없습니다. 같은 권한의 앱을 엘리스 테넌트에 등록해 루틴이
실제로 동작하는지 확인합니다.

**알려진 제약**: 현재 엘리스 테스트 앱은 **컨피덴셜 클라이언트**로 등록되어
있어 토큰 요청에 `client_secret` 을 요구합니다 (`AADSTS7000218`). 코드는 현대차
앱(**퍼블릭 클라이언트**, PKCE, 시크릿 없음) 기준이므로 **이 Mac 에서는 Graph
실호출이 되지 않습니다.** 코드는 현대차 기준을 유지합니다. 테스트하려면 엘리스
앱을 아래 표대로 다시 등록해야 합니다.

| 항목 | 값 |
| --- | --- |
| 플랫폼 | **모바일 및 데스크톱 앱**. "웹"이 아님. `http://localhost` 리디렉션은 이 플랫폼에서만 허용되며, 이 플랫폼은 자동으로 퍼블릭 클라이언트로 설정됨 |
| 리디렉션 URI | `http://localhost:3000/auth/callback` (포트, 경로까지 정확히. `127.0.0.1` 아님) |
| 계정 유형 | 이 조직 디렉터리의 계정만 |
| 권한 | `.claude/graph_scopes.txt` 의 목록을 **위임된 권한**으로 전부 추가. `User.Read.All`, `ChannelMessage.Read.All` 은 관리자 동의 필요 |
| 클라이언트 비밀 | 로그인에는 사용되지 않지만 `bin/graph setup` 이 세 값을 받으므로 생성해 둠. **`값(Value)` 열**을 복사 (`비밀 ID` 아님) |

요청 스코프(`graph_scopes.txt`)와 동의 목록은 항상 일치해야 합니다. 한쪽에만 있는
권한이 있으면 로그인이 실패합니다.

### 3-2. 확인 순서

```
/selftest                                  # 에이전트 안에서. 실패 0
bin/graph check                            # 연결 진단
bin/graph mail --top 3
bin/graph calendar
bin/graph files recent --top 5
bin/graph notes books                      # 비어 있으면 OneNote 를 안 쓰는 계정이다. 고장 아님
bin/graph reply-mail <id> --message "테스트" --dry-run
/morning-brief                             # 실제 데이터로 한 장이 나오는지
```

### 3-3. 자주 발생하는 오류

| 메시지 | 원인 | 조치 |
| --- | --- | --- |
| `AADSTS50011` redirect_uri 불일치 | 앱 등록의 URI 가 다름 | `bin/graph login --check` 로 현재 값 확인. 앱을 수정할 수 없으면 `MICROSOFT_GRAPH_REDIRECT_URI` |
| `AADSTS65001` 동의 없음 | 관리자 동의 미클릭 | Entra 에서 `관리자 동의 허용` |
| `AADSTS70011` invalid_scope | 요청 스코프에 동의 안 된 권한 | `graph_scopes.txt` 를 동의 목록과 일치시킴 |
| `AADSTS700025` Client is public | 퍼블릭 클라이언트에 `client_secret` 을 전송함 | 코드는 PKCE 방식. 앱을 "웹"으로 등록했다면 "모바일 및 데스크톱 앱"으로 재등록 |
| `AADSTS7000218` client_secret 필요 | 앱이 컨피덴셜 클라이언트임 | 위 3-1 제약. 앱을 퍼블릭으로 재등록 |
| `CERTIFICATE_VERIFY_FAILED` | 사내 SSL 인스펙션 프록시 | `pip install truststore` (Python 3.10+). 프록시가 없는 망에서는 발생하지 않음 |
| 브라우저가 안 열림 | 콜백 포트 점유, 또는 `webbrowser.open()` 실패 | 터미널에 출력되는 URL 을 직접 엶 |

### 3-4. 현대차 PC 로 넘기기 전

- [ ] §2 개인 데이터 비움
- [ ] `/selftest` 실패 0
- [ ] Windows PC 에서 DPAPI 저장, 재읽기 확인 (macOS 에서는 검증할 수 없는 경로)
- [ ] 로그인 1회 후 **새 세션에서 재로그인 없이** `bin\graph.cmd mail --top 1` 이 동작한다
- [ ] `.claude/graph_scopes.txt` 가 현대차 승인 목록과 같다

---

## 4. 결정과 변경 이력

처음 읽는 사람에게 필요한 맥락이 아니므로 다른 문서에는 기재하지 않고 이 문서에만 기록합니다.

### 2026-08-27: `.env` 폐기
에이전트가 `.env` 를 `.env.example` 로 덮어써 시크릿 4개가 유실되었다. git 과
스냅샷에도 없어 3개는 키체인과 세션 기록에서 복구했고 Graph Client Secret 은
재발급했다. 이후 자격증명은 OS 저장소(Windows DPAPI, macOS 키체인)에만 두고,
`protect_secrets.py` 훅이 `.env` 쓰기를 차단한다.

### 2026-09-03: 개인 데이터 분리, Windows 실행 경로
- `git add -A` 로 본부장님 프로파일과 전사본이 커밋되어 있었다. 해당 커밋을 폐기하고
  정상 커밋 위에 다시 구성했다. `PROFILE.md`, `ORG.md` 와 산출물 폴더를
  `.gitignore` 에 넣고 `templates/` 에 빈 원본만 둔다
- 훅이 `python3` 로 등록되어 있어 Windows 에서 전혀 실행되지 않았다. `.claude/hooks/run`
  런처와 `bin/graph`(sh) + `bin/graph.cmd` 로 진입점을 통일했다
- 현대차 ICT 가 `HMG-LeaderAXSession-PILOT` 앱에 위임 권한 19종을 승인했다.
  `graph_scopes.txt` 가 그 목록이다

### 2026-09-09 (사내망 작업)
- **한글 콘솔 인코딩**: cp949 와 Python 출력 인코딩 불일치로 메일이 깨졌다.
  `bin/graph`, `bin/graph.cmd`, `.claude/hooks/run` 에 `PYTHONUTF8=1`.
  `graph.cmd` 에 한글이 있으면 cmd.exe 가 오파싱하므로 ASCII 만 쓴다
- **PKCE 전환**: 앱이 퍼블릭 클라이언트인데 `client_secret` 을 보내 `AADSTS700025`
  로 거부됐다. 인증 코드 교환과 refresh 에서 시크릿을 빼고 `code_verifier` 를
  쓴다. 브라우저 실행을 `webbrowser.open()` 으로(기존엔 macOS `open` 만),
  refresh token 을 DPAPI 로(기존엔 평문 파일) 바꿨다
- **SSL 인스펙션 프록시**: HMG 사내망이 Graph HTTPS 를 중계하며 자체 CA 인증서를 제시한다.
  Python 은 certifi 만 신뢰해 `CERTIFICATE_VERIFY_FAILED`. `_graph_common.py`
  첫머리에서 `truststore.inject_into_ssl()` 로 OS 인증서 저장소를 쓴다. 검증을
  끄는 것이 아니라 신뢰 소스를 바꾸는 것이라 프록시 없는 망에서도 그대로 동작한다
- **인증 코드 이동**: 인증/토큰/시크릿/HTTP 코드 전체가 `fetch_teams_message.py`
  에 있었고 9개 스크립트가 거기서 import 했다 (Teams 기능을 가장 먼저 개발하면서
  형성된 구조). `_graph_common.py` 로 옮기고 `fetch_teams_message.py` 는 Teams 조회만
  남겼다. 옮긴 18개 함수 중 13개는 그대로, 5개는 위 PKCE·브라우저·DPAPI 변경

### 2026-09-17: Windows 에서 훅이 동작하지 않음
Windows 테스트에서 안전 훅이 동작하지 않았다. macOS 에서 조건을 재현해 원인을 좁혔다.
- **실행기가 조용히 통과시켰다**: PreToolUse 훅은 종료 코드 2 만 차단이고 1 은 도구를
  그대로 실행한다. `.claude/hooks/run` 이 Python 을 못 찾으면 1 로 끝나 확인 창 없이
  통과됐다. 이제 확인 창(`ask`)을 띄우고, SessionStart 에는 경고를 넣는다
- **PATH 가 Windows 형식인 PC**(HARNESS.md §9)에서는 `dirname` 부터 실패했다. 실행기를
  셸 내장 기능만으로 다시 쓰고, PATH 에서 못 찾으면 `%LOCALAPPDATA%\Programs\Python\`,
  `py.exe` 설치 위치를 직접 찾는다. 오류 안내문도 `set -u` 로 깨지던 것을 고쳤다
- **줄바꿈**: `.gitattributes` 가 없어 Windows git 이 `run` 을 CRLF 로 받으면 `set -u` 에서
  실패했다. sh 파일은 LF, `.cmd` 는 CRLF 로 고정하고 `verify_harness.py` 가 CRLF 를 잡는다
- **PowerShell 도구**: Windows 의 Claude Code 에는 PowerShell 도구가 있는데
  `protect_secrets`, `keep_memory_portable` 매처에 빠져 있었다. 매처에 넣고
  `Set-Content`, `Copy-Item`, `Remove-Item` 등을 검사한다 (별칭 오탐을 피하려고 PowerShell 명령에만)
- **역슬래시 경로**: `protect_secrets` 가 `C:\...\.env` 를 못 알아봤다. `keep_memory_portable` 은
  `$env:USERPROFILE`, Git Bash 의 `/c/Users/...` 형식을 Windows 경로로 맞춘다
- 실행기의 Python 버전 확인은 3.9 이상이다. 훅은 그걸로 충분하고, `bin/graph` 요구치(3.11)
  때문에 안전장치까지 끄지 않는다. 본부장 PC 는 3.12 기준
- 안내 문구의 macOS 전용 `security add-generic-password` 를 `bin/graph setup` 으로 바꿨다

### 2026-09-10
- `check_connections.py` 가 토큰 재발급 함수를 인자 없이 불러 항상 "액세스 토큰
  없음"으로 오탐했다. 사용자 상호작용 없는 refresh 로 수정했다
- `reply_outlook_mail.py` 에 `--cc`, `--attach` 추가 (createReply → PATCH → send)
- **DRM(AIP) 규칙 제거**: AIP 문서가 권한 있는 사용자에게 자동으로 열리는 것이
  확인되었다. "읽을 수 없다" 전제의 규칙을 삭제하고, 예외용 절차만 `CONNECTIONS.md` §9 에
  남겼다
- **발송 확인 훅 제거**: `guard_external_actions.py` 는 명령 문자열 매칭이라
  `--help` 까지 차단하는 오탐이 잦았고 세션 진행을 방해했다. 훅, `gate_policy.json`,
  등급 3종, 부트스트랩 Q11·Q12(위임 범위)를 함께 삭제했다. 이제 발송을 막는
  기계적 장치는 없고, `bin/graph check` 가 그 사실을 주의 항목으로 보고한다
- **기억 훅 재설계**: `keep_memory_portable.py` 가 `.claude/` 를 통째로 막고
  있었는데, Claude Code 의 auto memory 는 `~/.claude/projects/<p>/memory/` 에
  저장되므로 그 규칙은 실제 대상을 막지 못했다. 로컬 상태(`settings.local.json`,
  `.jsonl`, `memory/`, `*-local/`, `.claude/CLAUDE.md`)만 막는 차단 목록으로
  전환하고, `autoMemoryEnabled: false` 로 기능 자체를 끄고, 막을 때 어느 파일에 대신
  쓸지 안내한다. Windows 경로 비교(`normcase`, `CLAUDE_CONFIG_DIR`)도 고쳤다
- **평문 자격증명 폴백 제거**: `~/.config/hmg-agent/secrets.json` 을 없앴다.
  macOS 키체인, Windows DPAPI 둘뿐이고, 그 외 환경에서는 저장하지 않고 실패한다
- **`CLAUDE.md` 포인터 수정**: 내용이 `SYSTEM.md` 한 줄이라 Claude Code 가
  글자로만 읽고 있었다. `@SYSTEM.md` 로 바꿔 실제로 import 되게 했다
- 문서에서 날짜 절과 과거 서술을 제거해 이 문서로 옮겼다. `TESTING.md` 는 §3 으로
  흡수했다. `CONNECTIONS.md` 는 뒤에 덧붙은 절이 앞 절과 겹치고 Atlassian
  등록 명령이 두 곳에서 달랐다 (`sse` / `http`). Atlassian 은 챔피언이 사내
  절차로 연결하므로 등록 상세를 문서에서 뺐다
- **지시 작업 로깅**: 본부장님이 루틴 밖으로 지시한 작업은
  `projects/YYYY-MM-DD-<이름>/README.md` 부터 만들어 그 안에 남기도록 했다
  (`SYSTEM.md` §8-2-1, `~/Secretary` 의 운영 방식을 그대로 옮김). 그 전에는
  루틴 밖 분석 결과가 화면 답변으로만 남고 보존되지 않았다. 산출물 폴더
  (`meetings/`, `decisions/`, `drafts/`, `projects/`)를 `.gitignore` 에 추가했다.
- **내려받은 문서 보관**: `attachments/raw/` 의 PPT/Word 는 분석 후에도 둔다.
  재분석 비용이 크고 파일명이 원본 이름이라 중복 없이 덮어써진다. 정본은
  SharePoint 이므로 출처에 수신 날짜를 함께 적는다 (`SYSTEM.md` §4).
