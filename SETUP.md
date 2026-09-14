# SETUP.md: 설치와 사전 준비 (AX 챔피언, DEP 용)

이 문서는 **본부장님이 아니라 챔피언, DEP 가 읽는 문서입니다.**

원칙: **세션 당일에는 설치하지 않습니다.** 2시간 세션에서 환경 설정을
시작하면 본부장님께는 진행 표시줄만 보이게 됩니다. 환경, 데이터, 권한은 세션
전에 완료하고, 세션에서는 본부장님의 지식과 선호를 반영하는 일만 합니다.

---

## 0. 설치 (30분)

### 0-1. 준비물

| 항목 | 확인 |
| --- | --- |
| **본부장 실제 사용 PC** (챔피언 PC 아님), Windows | 이 PC 에서 동작해야 합니다 |
| Python 3.11 이상 | **본부장 PC 에는 기본 설치되어 있지 않을 가능성이 높습니다.** `py --version` 으로 확인. 없으면 `winget install --id Python.Python.3.12 --scope user` 또는 python.org 설치본으로 설치하고, 설치 화면의 **Add python.exe to PATH** 를 선택합니다. 설치 후 `bin/graph check` 로 재확인 |
| **VS Code** | 사내 표준 배포판 또는 code.visualstudio.com |
| **Claude Code 확장** (`anthropic.claude-code`, VS Code 마켓플레이스) | 확장이 내부적으로 Claude Code CLI 를 실행합니다 |
| Node.js (무인 루틴용) | `node --version`. 없으면 `winget install OpenJS.NodeJS.LTS`. 무인 루틴을 사용하지 않으면 생략 |
| Claude Code CLI (무인 루틴용) | `npm install -g @anthropic-ai/claude-code` 후 `claude --version` |
| Playwright MCP | 웹 자료 조회용. **headed 모드**를 기본으로 등록. 등록 방법은 사내 절차 |
| Atlassian MCP | Confluence, Jira 조회용. 등록 방법은 사내 절차. `bin\graph.cmd check` 의 `Confluence / Jira MCP` 줄로 확인 |
| 본부장 사내 계정 로그인 상태 | Outlook, Teams 가 이 PC 에서 열리는지 |
| `pip install truststore` | **사내망(SSL 인스펙션 프록시)에서만 필요.** 설치하지 않으면 `bin/graph check` 에서 Outlook 메일, 캘린더, Teams 가 `CERTIFICATE_VERIFY_FAILED` 로 모두 실패합니다 (`TODO.txt` 참고). Python 3.10 이상 필요. 프록시가 없는 망에서는 생략해도 됩니다 |

### 0-2. 워크스페이스 배치

받은 스켈레톤 폴더(예: `hyundai-leader-agent-main-skeleton`)를 본부장 PC 의
작업 위치에 전체 복사하고 이름을 변경합니다.

```powershell
Copy-Item -Recurse hyundai-leader-agent-main-skeleton "$HOME\비서"
Set-Location "$HOME\비서"
```

복사하기 전에 스켈레톤이 **비어 있는지** 확인합니다. `PROFILE.md` 와 `ORG.md` 가
`templates/` 의 원본과 같고, `attachments/`, `meetings/`, `decisions/`,
`drafts/`, `briefings/`, `logs/` 에 `.gitkeep` 외의 파일이 없어야 합니다.
이전 본부장님의 자료가 남아 있으면 새 에이전트가 그 자료를 기준으로
개인화를 시작합니다.

**본부장님 한 분당 한 폴더입니다.** 여러 본부장님이 하나를 공유하지 않습니다.
`PROFILE.md` 와 `ORG.md` 가 사람마다 다르고, 그 안에 대외비가 축적됩니다.

### 0-3. 워크스페이스 신뢰 (누락 주의)

복사한 폴더를 **VS Code 로 한 번 열고**(`code .` 또는 탐색기에서 폴더 열기)
신뢰 확인 대화상자(`Do you trust the authors of the files in this folder?`)에서
**Trust** 를 선택합니다. Claude Code 확장이 별도로 신뢰를 한 번 더 확인하면
마찬가지로 동의합니다.

이 단계를 건너뛰면 다음 경고와 함께 `.claude/settings.json` 의 허용 목록이 모두
무시되고, 조회할 때마다 확인 창이 표시됩니다.

```
Ignoring N permissions.allow entries from .claude/settings.json:
this workspace has not been trusted.
```

훅은 신뢰 여부와 무관하게 동작하므로 안전장치는 유지되지만, 사용성이
크게 저하됩니다. **본부장님께 이 창이 표시되지 않도록** 챔피언이 설정
단계에서 완료해 둡니다.

### 0-4. 하네스 자가진단: **가장 중요한 단계**

VS Code + Claude Code 확장은 공식 확장이므로 `.claude/settings.json` 의 훅
등록을 표준으로 지원합니다. 그럼에도 이 단계를 생략하지 않는 이유가 있습니다.
**이 컴퓨터에 Python 이 없거나, 워크스페이스를 신뢰하지 않았거나, 프로젝트
루트가 어긋나면 훅은 오류 없이 실행되지 않습니다.** 겉보기에는 정상
동작하면서 메일 발송 확인 창만 표시되지 않는 상태가 될 수 있습니다.

에이전트를 열고 실행합니다.

```
/selftest
```

- **통과** → 다음 단계로 진행합니다.
- **실패** → `HARNESS.md` §3 대응표를 따릅니다. **본부장님께 넘기지 않습니다.**

> 안전장치가 없는 상태보다 위험한 것은 **없는데 있다고 믿는 상태**입니다.
> 없다는 것을 알면 주의하지만, 있다고 믿으면 그대로 맡기게 됩니다.

셸에서 아래 명령을 실행할 수도 있지만, 이것만으로는 세션 훅이 `미확인` 으로
남습니다. 판정을 완료하려면 에이전트 안에서 `/selftest` 를 실행해야 합니다.

```powershell
bin\graph.cmd verify
```

### 0-5. 연결 진단

```powershell
bin\graph.cmd check
```

`실패` 항목이 나오는 것은 정상입니다. 이 시점에는 아직 연결된 항목이 없습니다.
무엇이 막혀 있는지 확인하는 것이 목적입니다.

### 0-6. 훅 단독 실행 확인

```powershell
'{"tool_name":"Write","tool_input":{"file_path":"~/canary.md"}}' | py -3 .claude\hooks\keep_memory_portable.py
```

`permissionDecision: deny` 가 나오면 정상입니다. 아무 출력이 없으면 훅이 동작하지
않는 것이므로 Python 경로를 확인합니다.

### 0-7. Graph 자격증명과 로그인

두 단계로 진행합니다. **앞 단계는 챔피언이, 뒤 단계는 본부장님이** 진행합니다.

1. **자격증명 저장 (챔피언, D-3)**: 에이전트를 열고 "설정해줘" 라고 입력한 뒤,
   에이전트가 요청하는 세 값(Client ID, Tenant ID, Client Secret)을 붙여넣습니다.
   앱 등록 값이므로 모든 본부장 PC 에 같은 값이 들어갑니다.
2. **로그인 (본부장님, 세션 첫 5분 또는 D-1)**: `bin\graph.cmd login` 이 브라우저를
   열면 **본부장님 본인의 회사 계정**으로 로그인하고 동의를 선택합니다. MFA 때문에
   챔피언이 대신할 수 없습니다. 한 번만 하면 되고, 이후에는 refresh token 으로 유지됩니다.

세션 시작 훅은 1번(세 값)만 검사합니다. 2번이 완료되지 않은 채 세션이 시작되면
부트스트랩 도중 Quick Win 에서 첫 Graph 호출이 브라우저를 엽니다. 따라서
**로그인을 세션의 첫 순서로 계획해 둡니다.** 완료 후 `bin\graph.cmd check` 에서
Outlook 메일, 캘린더, Teams 가 `조회 성공` 이어야 합니다. 값을 대화창에 붙여넣으면 세션 로그에 남는다는 점은 `SECURITY.md` §4 를 참고합니다.

---

## 1. D-7: 권한

- [ ] Microsoft Graph 읽기 권한 승인 완료 (`CONNECTIONS.md` §4)
- [ ] Confluence / Jira MCP 연결 및 본부장 계정 로그인
- [ ] SharePoint, OneNote 접근 범위 확인
- [ ] 토큰, 비용 상한 정책 확인

**미완료 항목은 이 시점에 에스컬레이션합니다.** D-7에 해결되지 않은 항목이
D-1에 해결되기는 어렵습니다.

동시에 **승인 없이도 성립하는 최소 시나리오를 병행 준비합니다.**
승인을 기다리다 세션 당일에 시연할 내용이 없는 상황을 방지하기 위해서입니다
(`CONNECTIONS.md` §2).

---

## 2. D-5: 남은 결정

- [ ] STT 사용 승인 회신: 승인되지 않으면 회의 관련 워크플로 2종을 사용할 수 없습니다
- [ ] 녹음 가능한 회의 범위 확정 → `ORG.md` §5 에 목록화

**미결이면 해당 워크플로를 세션 범위에서 제외하고 본부장님께 사전에 안내합니다.**
세션 중에 "그 기능은 사용할 수 없습니다"라고 처음 안내하는 상황은 피해야 합니다.

---

## 3. D-3: 데이터와 초안

### 3-1. 연결 진단 기록

```powershell
New-Item -ItemType Directory -Force -Path "logs\<오늘>" | Out-Null
bin\graph.cmd check > "logs\<오늘>\connections.txt" 2>&1
```

결과 요약을 `PROFILE.md` §3 연결 표에 옮깁니다.

### 3-2. `ORG.md` 초안 작성

챔피언이 파악한 내용으로 채웁니다. **본부장님의 세션 시간을 조직도 받아쓰기에
쓰지 않습니다.**

- [ ] §1 본부 개요, 올해 최우선 목표
- [ ] §2 보고 라인: **경영진 계정 목록** (메일 트리아지 우선순위의 기준)
- [ ] §3 팀장급 구성원, AX 지원 인력
- [ ] §4 진행 중 과제와 마일스톤
- [ ] §5 정기 회의 + 녹음 가능 여부
- [ ] §6 실제로 쓰는 시스템만
- [ ] §7 본부 약어, 용어 → `knowledge_base/transcription_glossary.txt` 에도 한 줄에 하나씩
- [ ] 모두 채웠으면 맨 위 `상태:` 를 `진행중` 으로, `최종 갱신:` 을 오늘 날짜로 변경합니다.
      **`PROFILE.md` 는 수정하지 않습니다.** `상태: 미완료` 그대로여야 세션 첫 턴에
      부트스트랩이 시작됩니다

### 3-3. 데이터 샘플 확보

부트스트랩 1단계는 **사전자료를 먼저 읽고** 자료로 확인되지 않는 것만 여쭙습니다.
자료가 없으면 에이전트가 본부장님께 처음부터 질문하게 되므로 반드시 미리 넣어 둡니다.

- [ ] **사전설문 응답과 사전인터뷰 전사본** → `attachments/raw/`
      (파일명에 날짜와 본부명: `2026-08-28_<본부>_사전인터뷰_TRANSCRIPT.md`)
- [ ] 프로파일 카드, 정리 노트가 있으면 → `knowledge_base/`

1회차에서 Quick Win 을 **실제 데이터로** 시연하려면 아래 자료도 필요합니다.

- [ ] 최근 2주 메일 (미읽음 포함): 실제 상태 그대로
- [ ] 회사 캘린더 2주치
- [ ] 최근 회의 자료 1건 (첨부 문서 포함)
- [ ] 진행 중 과제 1건의 흩어진 이력 (메일, Confluence, 구두 지시)

연결이 막혔으면 본부장님 동의를 받아 내보내기 파일로 대체하고
`attachments/raw/` 에 둡니다.

### 3-4. 구동 확인

- [ ] **본부장 PC에서** 에이전트가 실제로 실행됩니다
- [ ] `/morning-brief` 를 한 번 실행합니다. 결과가 비어 있어도 됩니다.
      **오류 없이 완료되는지**를 확인합니다.
- [ ] `/selftest` 재확인: 세션을 여러 번 실행한 뒤이므로 `미확인` 항목이 없어야 합니다

---

## 4. D-1: 리허설

- [ ] Quick Win 1건이 **실제 본부장님 데이터로** 동작합니다
- [ ] 무인 루틴 등록 (선택)
      ```powershell
      .\scripts\run_routine.ps1 morning-brief
      ```
      정상 동작을 확인한 뒤 작업 스케줄러에 등록합니다.
      등록 예시는 스크립트 상단 주석과 `HARNESS.md` §5 에 있습니다.
- [ ] 세션에서 보여 드릴 화면 순서를 미리 정합니다.

---

## 5. 세션 당일

**하지 않는 것**

- 설치, 로그인, 연결 설정
- 조직도, 인물 정보 받아쓰기
- 기능 설명 슬라이드

**하는 것**

1. `/bootstrap`: 사전자료를 먼저 읽고, 자료로 확인되지 않는 것만 여쭙습니다 (5분).
   본부장님은 타이핑하지 않으시고, 말씀하신 내용을 에이전트가 기록합니다.
2. "없어졌으면 하는 반복 작업" 으로 답하신 것을 **그 자리에서 실행**해 보여 드립니다.
   설명보다 실행 결과를 먼저 보여 드립니다.
3. 결과를 보고 본부장님이 "이건 이렇게 해달라"고 하시는 내용을 `PROFILE.md` 에
   즉시 기록합니다. **이 반복 과정이 실질적인 개인화입니다.** 2~3회 반복하면 목적을 달성합니다.
4. 마지막 5분: 자율 활용 기간에 활용하실 항목을 한 가지만 약속받습니다.
   여러 항목을 약속받으면 실제 활용으로 이어지기 어렵습니다.

**본부장님이 "보고받아 판단"하시는 분이면** (`BOOTSTRAP.md` Q3) 프롬프트를 직접
입력하시게 하지 않습니다. 챔피언이 실행하고 본부장님은 결과를 보고 수정을
요청하시는 구조로 진행합니다. 평소 업무 방식과 같게 맞추는 것이 핵심입니다.

---

## 6. 자율 활용 기간 (챔피언 역할)

챔피언은 기록이 축적되고 있는지 확인합니다.

주 1회 확인:

```powershell
Get-ChildItem briefings\ | Sort-Object LastWriteTime -Descending | Select-Object -First 10   # 루틴이 실제로 실행되고 있는가
Get-Content PROFILE.md -Tail 30                                                              # §9 학습 로그가 늘고 있는가
bin\graph.cmd check --quiet
```

- 브리핑이 사흘 이상 비어 있음 → 루틴이 실행되지 않거나 활용되지 않고 있습니다. 확인합니다.
- 본부장님이 같은 불편을 두 번 말씀하심 → 규칙 문제입니다. `PROFILE.md` §4 에
  기록해 해결합니다. 매번 수작업으로 교정하지 않고 규칙으로 반영합니다.

---

## 7. 2회차 준비

- [ ] `PROFILE.md` / `ORG.md` 를 인쇄해 지참합니다. **2주 동안 축적된 내용을
      보여 드리는 것이 곧 성과입니다.**
- [ ] 자율 활용 중 막힌 지점을 유형별로 정리합니다: 연결 / 규칙 / 기대 불일치.
      세 유형은 해결 방법이 서로 다릅니다.
- [ ] 잘못 학습된 항목 목록. 2회차에서 함께 삭제합니다.
- [ ] 추가할 루틴 후보 **하나**. 여러 개를 동시에 늘리면 활용도가 떨어집니다.

---

## 8. 자주 나오는 문제

| 증상 | 원인 | 조치 |
| --- | --- | --- |
| 세션 시작 직후 질문만 함 | 정상. `PROFILE.md` 가 `미완료` 상태 | `/bootstrap` 진행 |
| 조회할 때마다 확인 창이 표시됨 | 워크스페이스 미신뢰 | VS Code 신뢰 대화상자에서 Trust 선택 (§0-3) |
| 메일, 일정이 비어 있음 | Graph 미승인 또는 첫 로그인 전 | `bin\graph.cmd check`. 승인 전이면 내보내기 파일 |
| 답변에 출처가 없음 | 훅이 지적했으나 반영되지 않음 | `SYSTEM.md` §3 을 다시 읽히고, 반복되면 `PROFILE.md` §4 에 규칙 추가 |
| 무인 루틴이 실행되지 않음 | 작업 스케줄러가 사용자 PATH 를 물려받지 않아 `claude` 를 찾지 못함 | `HMG_CLAUDE_BIN` 에 경로 지정 (`HARNESS.md` §5). 로그는 `logs/YYYY-MM-DD/` |
| 훅이 모두 실행되지 않음 | **이 컴퓨터에 Python 이 없음** | `py --version` 확인, 없으면 `winget install --id Python.Python.3.12 --scope user` |
| `/명령` 이 동작하지 않음 | 명령 파일 인식 지연 (드묾) | 평상어로 호출 (`SYSTEM.md` §6 대응표), VS Code 재시작 |
| 회의록의 이름 표기 오류 | 용어집 미반영 | `knowledge_base/transcription_glossary.txt` 에 고유명사 추가 |

