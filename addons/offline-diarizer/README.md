# 오프라인 AI 녹음 및 화자분리 앱 (Local Meeting Diarizer)

외부 클라우드 API를 전혀 호출하지 않고 Windows 및 macOS 노트북 CPU 환경에서 회의 녹음, 온디바이스 음성 인식(STT), 로컬 화자분리, Teams 전사본 재정렬을 수행하는 Electron 데스크톱 앱 및 헤드리스 CLI입니다.

## 주요 특징

1. **100% 온디바이스 처리**: 음성 원음과 회의록 텍스트가 외부 서버로 전송되지 않습니다.
2. **3가지 실행 워크플로 지원**:
   - **바로 녹음 + 실시간 자막 + 종료 후 정밀 화자분리** (`Silero VAD` + `whisper-small-q5_1` + `whisper-large-v3-turbo-q5_0` + `pyannote` + `TitaNet-small`)
   - **기존 녹음/영상 파일 단독 가져오기**: 오디오 추출 후 정밀 전사와 화자분리를 한 번에 실행
   - **기존 오디오 + Microsoft Teams 전사본(`.vtt`, `.docx`) 결합 재정렬**: 전체 STT를 생략하고 화자분리 및 5초 화자 대표 클립 추출만 수행해 1시간 회의를 수 분 내 처리
3. **에이전트 연동용 헤드리스 CLI 제공**: GUI와 동일한 `YYMMDD_회의제목/` 폴더 형식을 생성하는 `scripts/diarize-cli.cjs`를 통해 AI 비서 스킬(`../skills/offline-meeting-diarizer/SKILL.md`)과 바로 연동할 수 있습니다.

## Git LFS 및 769 MB 모델 파일 안내

5종 AI 모델 가중치(총 약 769 MB, 특히 `ggml-large-v3-turbo-q5_0.bin` 547 MB)는 Git LFS(`*.bin`, `*.onnx`)로 저장소에 직접 포함되어 있으며 `resources/models/manifest.json`의 SHA-256 해시로 무결성을 관리합니다.

- **권장 방법 (Git LFS)**: 대상 PC에 `git-lfs`를 설치한 상태에서 `git clone` 또는 `git lfs pull`을 실행하면 5종 모델이 함께 내려받아집니다. 이후 `npm run check:models`로 SHA-256 검증을 수행합니다.
- **Git LFS 미설치 또는 ZIP 다운로드 환경**: `npm run download:models` 명령이 HuggingFace/GitHub 원본에서 5종 모델을 직접 다운로드하고 SHA-256을 검증합니다.
- **외부 다운로드 차단 폐쇄망 환경**: 별도 전달한 오프라인 모델 번들 압축 파일(`local-diarizer-bundle-v1.zip`)을 `npm run download:models -- --from-bundle C:\경로\local-diarizer-bundle-v1.zip` 명령으로 한 번에 해제 및 검증합니다.

## Windows 10/11 빠른 시작 가이드 (PowerShell)

사전 요구사항: Node.js 20 LTS 이상, Git LFS (미설치 시 인터넷 연결 또는 오프라인 번들 ZIP)

```powershell
cd addons\offline-diarizer

# 1. 의존성 설치
npm install

# 2. Git LFS로 내려받은 모델 5종 무결성 검증
npm run check:models
# (LFS 포인터만 받아진 경우: git lfs pull 또는 npm run download:models)
# (폐쇄망 번들 압축 파일 이용 시: npm run download:models -- --from-bundle ..\local-diarizer-bundle-v1.zip)

# 3. 네이티브 바이너리(ffmpeg, whisper-cli) 설치 확인 (안내는 resources\bin\README.md 참고)
npm run diarize -- status

# 4. 단위 테스트 실행
npm test

# 5. 데스크톱 앱 실행
npm start
```

## Windows 단일 설치판 / 무설치 포터블 빌드

최종 사용자의 Windows PC에 Node.js 없이 배포할 때는 `resources/models/`와 `resources/bin/win-x64/` 배치를 마친 뒤 아래 명령을 실행합니다.

```powershell
npm run package:win
```

빌드가 완료되면 `release/` 폴더에 NSIS 설치 파일(`.exe`)과 포터블 압축 파일(`.zip`)이 생성됩니다.

## 헤드리스 CLI 사용 예시

AI 비서나 자동화 스크립트에서 GUI 없이 바로 실행할 수 있습니다.

```powershell
# 기존 녹음 + Teams 전사본 결합 화자분리
npm run diarize -- run --audio "C:\meetings\weekly.m4a" --transcript "C:\meetings\weekly.vtt" --title "주간경영회의" --json

# 음성 파일 단독 전사 + 화자분리 (고유명사 용어집 포함)
npm run diarize -- run --audio "C:\meetings\weekly.m4a" --hints "..\..\knowledge_base\transcription_glossary.txt" --json

# 화자 실명 지정 및 병합 후 Word 파일 내보내기
npm run diarize -- rename --meeting-id 261130_주간경영회의 --speaker-id spk_0 --name "홍길동 본부장"
npm run diarize -- merge --meeting-id 261130_주간경영회의 --source spk_2 --target spk_0
npm run diarize -- export --meeting-id 261130_주간경영회의 --format docx --out "C:\meetings\weekly_final.docx"
```

## 생성되는 회의 폴더 구조

```text
<저장 루트>/261130_주간경영회의/
├── meeting.json               # 회의 메타데이터 및 실행 파라미터
├── audio.m4a                  # 압축 보관 오디오
├── source_transcript.vtt      # (선택) 원본 전사본 사본
├── diarization.json           # 화자 세그먼트 및 이름 매핑 테이블
├── speakers/
│   ├── spk_0.wav              # 화자별 5초 대표 음성 클립 (실명 확인용)
│   └── spk_1.wav
├── final.json                 # 단어/발화 턴 단위 구조화 JSON
└── final.md                   # 최종 화자분리 회의록 Markdown
```
