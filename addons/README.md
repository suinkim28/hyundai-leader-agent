# HMG경영연구원 1:1 AX 세션 후속 패키지 (3종 도구 및 스킬 모음)

2026-11-26 1:1 AX 세션에서 논의한 3가지 실무 요구사항을 바로 도입하고 확장할 수 있도록 소스 코드, 표준 가이드, 도우미 스크립트, 그리고 Claude Code / Codex 호환 스킬(`SKILL.md`) 형태로 묶은 패키지입니다.

---

## 구성 한눈에 보기

| 폴더 | 구성 내용 | 핵심 기능 |
|---|---|---|
| [offline-diarizer/](offline-diarizer/README.md) | 오프라인 화자분리 앱 (Electron GUI + 헤드리스 CLI + 모델 다운로더) | 외부 API 전송 0건으로 녹음/영상, Teams 전사본(`.vtt`/`.docx`) 화자분리, 5초 대표 클립 확인, Word/Markdown 내보내기 |
| [writing-review/](writing-review/README.md) | AI 보조 문서 작성 및 문체/언어 검수 가이드 + 체크리스트 + 용어집 템플릿 | 경영진 보고, 연구 문서, 대외 이메일, 발표자료 대상 6대 원칙, 톤앤매너, 2패스 독립 언어 검수 절차 |
| [persistent-browser/](persistent-browser/README.md) | Playwright 영구 세션 브라우저 가이드 + Python 도우미 + CLI 설정 예시 | 유료 구독 매체 1회 수동 로그인 후 세션 영구 재사용, 시스템 Edge 연동, CAPTCHA/MFA 안전 중단 |
| [skills/](skills/README.md) | 에이전트 워크스페이스용 3종 스킬 (`SKILL.md`) | `offline-meeting-diarizer`, `writing-language-review`, `persistent-browser-reader` |

---

## Windows 10/11 환경 10분 빠른 시작 (PowerShell)

### 1. 저장소 복제 및 Git LFS 모델 내려받기

오프라인 화자분리용 5종 AI 모델 가중치(총 약 769 MB)는 Git LFS로 저장소에 포함되어 있습니다. (`git lfs`를 먼저 설치해 두면 복제 시 자동으로 내려받아집니다.)

```powershell
git lfs install
git clone https://github.com/suinkim28/hyundai-leader-agent.git
cd hyundai-leader-agent
```

### 2. 원하는 스킬을 `.claude/skills/`에 선택 복사

기존 워크스페이스 설정(`.claude/`)과 격리되어 있으므로, 필요한 본부장님 PC에서만 아래 명령으로 활성화합니다.

```powershell
New-Item -ItemType Directory -Force -Path ".\.claude\skills" | Out-Null
Copy-Item -Recurse -Force ".\addons\skills\*" ".\.claude\skills\"
```

자세한 안내는 [skills/README.md](skills/README.md)를 참고하십시오.

### 3. (항목 1) 오프라인 화자분리 모델 무결성 확인 및 테스트

```powershell
cd addons\offline-diarizer
npm install

# Git LFS로 내려받은 5종 모델(약 769 MB) SHA-256 무결성 확인
npm run check:models

# 만약 GitHub ZIP 다운로드 등으로 LFS 포인터만 받아진 경우 아래 중 하나로 보완
# git lfs pull
# npm run download:models

# 상태 및 단위 테스트 확인
npm run diarize -- status
npm test
```

네이티브 바이너리(`ffmpeg.exe`, `whisper-cli.exe`) 배치는 [offline-diarizer/resources/bin/README.md](offline-diarizer/resources/bin/README.md)를 참고하십시오.

### 4. (항목 3) Playwright 영구 세션 브라우저 최초 1회 로그인

```powershell
cd ..\persistent-browser
pip install playwright

# 가시 Edge 창이 열리면 유료 구독 매체에 직접 로그인 후 창 닫기
python scripts\persistent_browser.py login "https://www.ft.com"

# 이후 에이전트가 세션 재사용으로 본문 추출 가능 여부 확인
python scripts\persistent_browser.py status --json
```

---

## 보안 및 운영 주의사항

1. **대용량 AI 모델 Git LFS 관리**: 5종 모델 바이너리(총 769 MB)는 `.gitattributes`의 Git LFS 규칙(`*.bin`, `*.onnx`)으로 추적되며 `manifest.json`의 SHA-256 해시로 검증됩니다. `git-lfs` 미설치 PC에서는 `npm run download:models` 또는 오프라인 번들 ZIP(`--from-bundle`)으로 동일 모델을 받을 수 있습니다.
2. **브라우저 인증 정보 커밋 금지**: `persistent_browser.py`의 기본 프로필 경로는 `.gitignore`와 워크스페이스 안전 훅(`keep_memory_portable.py`)에 맞춰 `config\browser-profile`로 설정됩니다. 쿠키/프로필 폴더를 절대로 Git에 커밋하지 마십시오.
3. **CAPTCHA 및 보안 인증 원칙**: 유료 구독 계정에서 로그인 만료나 CAPTCHA가 발생하면 자동 우회를 시도하지 않고, 가시 창(`login`)에서 사용자가 직접 완료한 뒤 작업을 이어갑니다.
