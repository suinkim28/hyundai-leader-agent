# AI 비서 워크스페이스 스킬 설치 안내 (`skills/`)

이 폴더에는 Claude Code(`.claude/skills/`) 또는 Codex(`.agents/skills/`) 워크스페이스에 복사해 바로 사용할 수 있는 3종의 독립 실행형 스킬(`SKILL.md`)이 포함되어 있습니다.

## 포함된 스킬 3종

1. `offline-meeting-diarizer/`
   - 오프라인 회의 녹음 및 Teams 전사본 화자분리 실행, 5초 음성 샘플 확인 후 화자 실명 매핑, 임원 회의록 구조화 스킬입니다.
2. `writing-language-review/`
   - 임원 보고서, 연구 보고서, 대외 이메일, 발표자료를 작성하거나 편집할 때 2단계 독립 언어 검수(원자료 대조 + 6대 오류 분류 검수)를 수행하는 스킬입니다.
3. `persistent-browser-reader/`
   - Playwright 영구 세션 프로필을 재사용해 1회 로그인 후 유료 구독 매체 기사 본문을 읽고 출처와 판단을 분리해 요약하는 스킬입니다.

## Windows PowerShell 설치 예시

저장소 루트(`hyundai-leader-agent/`)에서 필요한 스킬만 `.claude\skills\` 아래로 복사해 활성화합니다.

```powershell
New-Item -ItemType Directory -Force -Path ".\.claude\skills" | Out-Null
Copy-Item -Recurse -Force ".\addons\skills\offline-meeting-diarizer" ".\.claude\skills\"
Copy-Item -Recurse -Force ".\addons\skills\writing-language-review" ".\.claude\skills\"
Copy-Item -Recurse -Force ".\addons\skills\persistent-browser-reader" ".\.claude\skills\"
```

모든 스킬은 저장소 루트 기준 상대 경로(`addons/offline-diarizer/`, `addons/writing-review/`, `addons/persistent-browser/`)를 참조하므로 추가 경로 수정 없이 즉시 동작합니다.
