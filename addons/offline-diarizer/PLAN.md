# 로컬 AI 녹음 및 화자분리 데스크톱 앱 구현 계획서 (Local Meeting Diarizer)

작성일: 2026-11-26  
대상 환경: Windows 10/11 (x64 CPU, RAM 8~16GB) 및 macOS (Apple Silicon arm64)

---

## 1. 프로젝트 목표 및 핵심 원칙

본 프로젝트는 **외부 클라우드 API를 전혀 호출하지 않고** 일반 윈도우 노트북 CPU 환경에서 회의 녹음, 실시간 온디바이스 자막, 정밀 화자분리를 모두 수행하는 Electron 데스크톱 앱을 구축하고 배포 패키지로 묶는 것을 목표로 합니다.

1. **100% 온디바이스 실행 (외부 API 0회)**: 보안 규정상 음성이나 회의 내용을 외부로 전송할 수 없는 환경에서도 즉시 사용할 수 있도록 네트워크 송신 없이 로컬 추론만 수행합니다.
2. **Python 미설치 단일 앱 배포**: 최종 사용자 Windows PC에 Python, CUDA, PyTorch를 별도로 설치할 필요가 없도록 `sherpa-onnx-node` 네이티브 애드온, `whisper.cpp` CPU 실행 바이너리, `ffmpeg` 바이너리 및 5종 양자화 모델을 앱 내부에 함께 패키징합니다.
3. **프로젝트별 폴더 저장 구조**: 회의마다 생성되는 개별 프로젝트 폴더(`YYMMDD_회의제목/`) 안에 원음, 타임스탬프 전사, 화자분리 메타데이터, 최종 회의록을 일관되게 보관합니다.
4. **이원화된 입력 워크플로 지원**: 실시간 바로 녹음뿐만 아니라, 기존 녹음/영상 파일(필수)과 기존 전사본(선택)을 결합해 화자만 정밀하게 재분리하는 후처리 워크플로를 동일 앱에서 제공합니다.

---

## 2. 확정 모델 스택 및 실측 기반 파라미터

### 2.1 실측 벤치마크 기반 모델 및 파라미터 선정 근거

한국어 5인 다자 회의 녹음(약 59분 분량 `audio.m4a`, 4,577단어 기준)을 대상으로 CPU 환경에서 `sherpa-onnx` 기반 로컬 화자분리를 실측한 결과는 다음과 같습니다.

| 실험 구성 | 스레드 | 소요 시간 | RTF (실시간 대비) | 피크 RAM | 검출 화자 수 | 기준 화자 대비 단어 일치율 | 핵심 관찰 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `TitaNet-small` (자동, `thr=0.55`) | 4 | **182.81초** | **0.0514** | 810.9 MB | 34명 | 47.96% | 임계값이 낮아 동일 화자를 과분할함 |
| `TitaNet-small` (고정 `k=5`) | 8 | 239.56초 | 0.0673 | **500.6 MB** | 5명 | 76.38% | 주 발화자가 2개로 갈라지며 소수 화자(화자 D)가 병합됨 (`0%`) |
| **`TitaNet-small` (자동, `thr=0.85`)** | 8 | **215.99초** | **0.0607** | 771.0 MB | 8명 | **78.39%** | **화자 E(단독 발화) 100%, 화자 C 97.6%, 화자 D 90.8%** 균형 최고 |
| `3D-Speaker CAM++` (고정 `k=5`) | 8 | 197.97초 | 0.0556 | 817.9 MB | 5명 | 72.23% | 유사 음향 환경의 주 발표자 2명(화자 A, 화자 B)이 하나로 뭉쳐짐 (`0.3%`) |

이 실측 결과로부터 4가지 운영 파라미터 원칙을 확정했습니다.

1. **임베딩 모델은 `nemo_en_titanet_small.onnx` 확정**: 한국어 다자 회의에서 유사 음향 환경의 발표자 2인을 구분하는 능력이 `3D-Speaker CAM++` 대비 우수했습니다.
2. **기본 클러스터링은 강제 화자수(`k`) 대신 `num_clusters=-1, threshold=0.85` 채택**: `k=5`처럼 수를 강제하면 발화량이 적은 참석자가 소실될 수 있습니다. `threshold=0.85`로 여유 있게(예: 5~8개) 나눈 뒤, UI에서 화자별 5초 대표 클립을 듣고 사용자가 원클릭으로 합치는 구조가 정확도가 가장 높습니다.
3. **스레드 수는 `num_threads=4` 고정**: 4스레드(`182.8초`)가 8스레드(`216~240초`)보다 오히려 빨랐으며, 일반 윈도우 노트북에서도 UI 응답성을 해치지 않으면서 CPU 캐시 경합을 피할 수 있는 최적값입니다.
4. **온디바이스 STT는 2단계 Whisper 전략 채택**: 실시간 자막에는 지연이 적은 `ggml-small-q5_1.bin`을 사용하고, 녹음 종료 후 최종본이나 음성 단독 가져오기에는 한국어 고유명사와 한영 혼용 인식률이 훨씬 높은 `ggml-large-v3-turbo-q5_0.bin`을 사용합니다.

### 2.2 확정 5종 모델 구성표 (`resources/models/`)

| 역할 | 모델 파일명 | 용량 (약) | 추론 엔진 | 확정 기본 파라미터 |
| :--- | :--- | :--- | :--- | :--- |
| **음성 활동 탐지 (VAD)** | `vad/silero_vad.onnx` | 0.6 MB | `sherpa-onnx-node` | `sampleRate=16000`, `threshold=0.5`, `minSilenceDuration=0.6`, `minSpeechDuration=0.25`, `maxSpeechDuration=20.0`, `numThreads=1` |
| **실시간 STT (저지연 자막)** | `stt/ggml-small-q5_1.bin` | 181 MB | `whisper.cpp` CLI | `language="ko"`, `threads=4`, `beamSize=1` (Greedy), VAD 구간(5~15초) 단위 호출 (예상 Windows RTF 0.15~0.30) |
| **최종 정밀 STT (후처리)** | `stt/ggml-large-v3-turbo-q5_0.bin` | 547 MB | `whisper.cpp` CLI | `language="ko"`, `threads=4`, `beamSize=2`, `wordTimestamps=true`, `initialPrompt`(`transcription-hints.json` 연계, 예상 Windows RTF 0.40~0.70, RAM 600~800 MB) |
| **화자 세그멘테이션** | `diarization/pyannote-segmentation-3-0/model.int8.onnx` | 1.5 MB | `sherpa-onnx-node` | `numThreads=4`, `provider="cpu"`, `minDurationOn=0.3`, `minDurationOff=0.5` |
| **화자 임베딩/클러스터링** | `diarization/nemo_en_titanet_small.onnx` | 38.4 MB | `sherpa-onnx-node` | `numThreads=4`, `provider="cpu"`, `clustering.numClusters=-1`, `clustering.threshold=0.85` (UI에서 고정 `k` 및 `0.70~0.95` 슬라이더 조절 가능) |

*참고: 모델 전체 합계는 약 `769 MB`이며, 모두 `config/diarizer-defaults.json` 및 `resources/models/manifest.json`으로 버전 및 SHA-256 무결성을 관리합니다.*

---

## 3. 핵심 사용자 시나리오 및 파이프라인 설계

### 3.1 워크플로 A: 바로 녹음 및 실시간 온디바이스 전사 + 종료 후 정밀 화자분리

1. **오디오 동시 캡처**: 마이크 입력과 시스템 오디오(Windows: `getDisplayMedia` loopback, macOS: Core Audio Tap)를 수신해 실시간으로 16 kHz Mono PCM 스트림으로 믹싱하고 디스크에 지속 저장합니다(단전/강제 종료 시에도 녹음 손실 방지).
2. **실시간 온디바이스 자막 (`Silero VAD` + `whisper-small-q5_1`)**:
   - `Silero VAD`가 무음 구간을 건너뛰고 실제 발화가 감지된 5~15초 청크만 잘라 워커의 `whisper-cli`(`ggml-small-q5_1.bin`)로 전달합니다.
   - 전사된 줄은 즉시 타임스탬프와 함께 중앙 화면 및 `transcript.md`에 누적 기록됩니다.
3. **녹음 종료 후 최종 파이프라인**:
   - `ffmpeg`로 원음을 `audio.m4a`로 압축 보관하고, 검증용 16 kHz PCM WAV를 생성합니다.
   - `whisper-cli` (`ggml-large-v3-turbo-q5_0.bin`, `wordTimestamps=true`, 프로젝트 용어집 `transcription-hints.json` 반영)를 실행해 단어 단위 타임스탬프가 포함된 정밀 전사를 생성합니다. (저사양 PC 옵션 선택 시 실시간 자막 재사용 또는 `small-q5_1` 최종 패스 선택 가능)
   - `sherpa-onnx-node`(`pyannote-segmentation-3-0 int8` + `nemo_en_titanet_small.onnx`)를 실행해 화자 구간을 산출하고 단어 타임스탬프와 매칭합니다.
   - 각 화자 클러스터별로 가장 깨끗하고 긴 단독 발화 구간을 골라 5초짜리 미리듣기 클립(`speakers/spk_0.wav` 등)을 추출하고, `final.json` 및 `final.md`를 생성합니다.

### 3.2 워크플로 B: 기존 음성/영상 파일 가져오기 (전사본 없음, 오디오 필수 입력)

1. MP4, M4A, WAV, MP3, MOV, MKV, WebM, OGG, FLAC, AAC, AIFF 파일을 앱에 드래그하거나 가져오기 버튼으로 선택합니다.
2. `ffmpeg`로 첫 번째 오디오 트랙을 추출해 `audio_16k.wav` 및 프로젝트 내 `audio.m4a`로 변환하며 UI에 진행률(%)을 표시합니다.
3. `ggml-large-v3-turbo-q5_0.bin`으로 단어 단위 정밀 전사를 수행하고, 병렬 또는 순차 워커에서 `pyannote + TitaNet-small` 화자분리를 실행합니다.
4. 단어와 화자 구간을 겹침 시간 기준으로 매칭해 `final.json`, `final.md`, 화자별 5초 샘플 클립을 생성합니다.

### 3.3 워크플로 C: 기존 음성/영상(필수) + 기존 전사본(선택) 결합 화자분리

Microsoft Teams 또는 외부 전사 도구에서 이미 뽑은 전사 텍스트가 있는 경우 **전체 STT를 생략**하고 화자분리 및 재정렬만 수행해 처리 시간을 1시간 기준 3~5분대로 단축합니다.

1. **지원 전사본 파서**:
   - **마크다운/JSON 전사본**: `transcript.md` (`[mm:ss]`), `final.json` (토큰별 `start`, `end`)
   - **Microsoft Teams**: `.vtt` (시작/종료 시각 + `<v 이름>` 태그), `.docx` (단락별 화자명 및 타임스탬프)
   - **표준 자막 및 텍스트**: `.srt`, 타임스탬프 포함 `.md` / `.txt`
2. **Teams 원격 앵커 기반 자동 실명 매핑**:
   - Teams `.vtt`/`.docx`에 단독 원격 접속자 계정명(예: `홍길동`)이 있으면, 로컬 음성 클러스터와 시간 겹침 비율이 70% 이상인 클러스터에 자동으로 `홍길동` 실명을 부여합니다.
   - 반면 회의실 공유 계정이나 다수 발화자가 섞인 구간에서 복수 클러스터가 검출되면 `화자 A`, `화자 B`, `화자 C`로 분리합니다.
3. **혼합 문단(2인 이상 발화) 감지 및 분할**:
   - 10~15초 단위 블록 하나 안에 2명 이상이 연속으로 말한 경우(각 화자 점유율 20% 이상) `혼합 구간`으로 자동 플래깅합니다.
   - 기본 경량 모드는 문장 부호(`. ? !`)와 화자 전환 시각 비율에 따라 문단을 분할합니다. 정밀 분할 옵션 선택 시 **해당 혼합 블록 오디오만 잘라** `small-q5_1`로 부분 단어 타임스탬프를 추출해 정확한 전환 단어 위치에서 턴을 나눕니다.

---

## 4. UI 및 UX 설계

간결한 3패널 워크스페이스와 절제된 인터랙션 원칙을 적용하며, 우측에는 온디바이스 화자분리 검수 및 관리 패널을 배치합니다.

### 4.1 디자인 토큰 및 시각 규칙

- **핵심 색상**: 주요 액션 및 선택 상태는 Violet(`#6700E6`), 기본 텍스트와 주요 강조는 Black(`#000000`), 녹음 표시 및 오류/삭제 경고에만 Red를 사용합니다.
- **타이포그래피**: 오프라인 번들 폰트(영문 Inter, 한글 Pretendard, 타임스탬프/코드 Monospace)를 포함하며, 본문은 `14px`, 날짜/화자/상태 메타는 `11px`로 위계를 나눕니다.
- **아이콘 및 표면**: Lucide 단일 라인 아이콘 계열을 사용하고, 그라데이션이나 과도한 장식 카드를 배제해 가독성을 유지합니다.
- **안정적 화자 칩 팔레트**: 화자 ID별로 12색 저채도 팔레트를 고정 할당하며, 화자 이름을 변경해도 식별 색상은 변하지 않습니다.

### 4.2 3패널 리사이즈 레이아웃 구성

| 영역 | 주요 기능 |
| :--- | :--- |
| **좌측 사이드바 (회의 목록)** | 새 녹음 시작, 파일 가져오기(오디오/영상 필수 + 전사본 선택 모달), 레이블 필터, 회의 목록(`YYMMDD_제목`, 날짜, 길이, 화자 수 뱃지), 오프라인 모델 및 설정 메뉴 |
| **중앙 메인 (전사 및 플레이어)** | 상단 파형/구간 오디오 플레이어(클릭 시 해당 시점 이동), 화자별 컬러 칩과 타임스탬프 전사 목록, 혼합 구간 분리/검토 표시, 전사 내 검색(`Ctrl+F` / `Cmd+F`), 마크다운 및 Word(`.docx`) 내보내기 |
| **우측 패널 (화자 검수 및 재실행)** | 검출된 화자 목록, **화자당 5초 대표 발화 오디오 즉시 재생**, 화자 이름 일괄 입력/치환, **동일인 클러스터 드래그/버튼 병합**, 재분리 파라미터(`auto` vs `화자 수 고정`, `threshold 0.70~0.95`) 조정 및 재실행 버튼 |

---

## 5. 프로젝트 폴더 저장 구조

사용자가 지정한 루트 저장 폴더 아래 회의마다 `YYMMDD_회의제목/` 폴더를 생성하고, 모든 원음/전사/화자분리 산출물을 한 곳에 보관합니다.

```text
<저장 루트 폴더>/
└── 261126_주간_기획회의/
    ├── meeting.json                 # 회의 메타데이터 (id, title, duration, sources, status, modelsUsed, labels)
    ├── audio.m4a                    # 녹음 또는 변환 압축된 마스터 오디오
    ├── events.jsonl                 # 녹음, 전사, 화자분리 실행 및 사용자 수정 감사 로그
    ├── source_transcript.vtt        # (선택) 사용자가 함께 가져온 원본 전사본 사본 (.docx/.vtt/.md 등)
    ├── transcript.md                # 화자 미지정 타임스탬프 전사 기록 ([mm:ss] 형식)
    ├── diarization.json             # sherpa-onnx 원시 세그먼트 및 화자 클러스터 메타/매핑 테이블
    ├── speakers/
    │   ├── spk_0.wav                # spk_0의 5초 대표 음성 클립 (실명 확인용)
    │   ├── spk_1.wav
    │   └── ...
    ├── final.json                   # 단어/턴 단위 최종 타임스탬프 + 확정 화자 ID 데이터 (표준 JSON 포맷)
    ├── final.md                     # 최종 화자분리 회의록 (Markdown)
    ├── final.docx                   # 최종 화자분리 회의록 (Word 내보내기본)
    └── transcription-hints.json     # 프로젝트/도메인 고유명사 용어집 (Whisper initial_prompt 연계)
```

---

## 6. Electron 아키텍처 및 Windows 패키징 설계

### 6.1 프로세스 분리 구조

- **Main Process (`electron/main.cjs`)**: 윈도우 생명주기, 로컬 파일 시스템 저장소, IPC 라우팅, 설정 및 저장 경로 관리를 담당합니다.
- **Worker Process (`electron/workers/diarize-worker.cjs`)**: Electron `utilityProcess` 또는 Node `worker_threads`로 격리 실행해, 무거운 ONNX 추론(`sherpa-onnx-node`) 및 `whisper-cli` 자식 프로세스 실행 중에도 UI 프리징이 전혀 발생하지 않도록 합니다.
- **Renderer (`src/`)**: React 19 + TypeScript 기반 3패널 UI, Web Audio API / AudioWorklet 기반 마이크 및 Windows loopback 캡처 처리.

### 6.2 네이티브 바이너리 및 Windows 패키징 (`electron-builder`)

Windows 사용자에게 Python이나 개발 도구 설치를 요구하지 않기 위해 다음과 같이 번들링합니다.

1. **`asarUnpack` 설정**: `sherpa-onnx-node` 네이티브 애드온(`.node`)과 플랫폼별 공유 라이브러리(`node_modules/sherpa-onnx-win-x64/**`, `node_modules/sherpa-onnx-darwin-arm64/**`)는 ASAR 내부에서 로드할 수 없으므로 반드시 `asarUnpack`으로 압축 해제합니다.
2. **`extraResources` 번들링**:
   - `resources/models/` (5종 AI 모델, 약 769 MB)
   - `resources/bin/win-x64/` (`whisper-cli.exe`, `ffmpeg.exe`, `ffprobe.exe`, 필요한 `whisper.dll`/`onnxruntime.dll`)
   - `resources/bin/darwin-arm64/` (`whisper-cli`, `ffmpeg`, `ffprobe`)
3. **경로 해석 규칙**: 개발 모드에서는 프로젝트 루트의 `resources/`를 읽고, 패키징된 실행 파일에서는 `process.resourcesPath` 하위의 `models/`와 `bin/`을 자동 참조합니다.
4. **패키징 산출물 형태**:
   - `electron-builder --win nsis zip --x64 --publish never` 명령으로 **NSIS 설치 프로그램(`.exe`)**과 **무설치 포터블 압축판(`.zip`)**을 동시에 생성합니다.
   - 예상 전체 배포 용량은 모델 약 769 MB + Electron/실행 바이너리 약 110 MB를 합쳐 **약 880~920 MB**입니다.
5. **보안 및 오프라인 배포 체크사항**:
   - 모든 폰트, 모델, 바이너리를 로컬 포함해 오프라인/폐쇄망 PC에서도 외부 통신 0건으로 동작합니다.
   - 배포 시 Windows SmartScreen 경고를 줄이기 위해 코드 서명 인증서 적용 여부를 배포 단계에서 결정합니다.

---

## 7. 단계별 구현 로드맵 및 QA 검증 기준

### 7.1 마일스톤 (M1 ~ M5)

| 단계 | 목표 | 주요 구현 내용 |
| :--- | :--- | :--- |
| **M1. 기반 및 워커** | 오프라인 엔진 연동 | `utilityProcess` 워커 구축, `sherpa-onnx-node` + `whisper-cli` + `ffmpeg` 경로 로더 및 진행률 IPC 연결 |
| **M2. 파일 가져오기 & 혼합 분할** | 후처리 화자분리 완성 | 워크플로 B/C 구현, Teams `.vtt`/`.docx` 및 타임스탬프 `.md`/`.json` 파서, 원격 앵커 실명 매핑, 혼합 문단 감지/분할, 5초 화자 클립 추출 |
| **M3. 실시간 녹음 & 온디바이스 STT** | 바로 녹음 파이프라인 | Windows loopback + 마이크 동시 캡처, `Silero VAD` 무음 필터링 + `ggml-small-q5_1.bin` 실시간 자막, 종료 후 `large-v3-turbo-q5_0` 정밀 재전사 |
| **M4. UI/UX 완성** | 3패널 검수 워크스페이스 | 디자인 토큰 반영, 오디오 구간 동기화, 화자 이름 변경 및 클러스터 병합 UI, 파라미터 재실행, `.md`/`.docx` 내보내기 |
| **M5. 패키징 & 실기기 QA** | Windows x64 배포판 확정 | `electron-builder` NSIS/ZIP 빌드, 클린 Windows 노트북 실기기 검증 |

### 7.2 QA 검증 기준

1. **네트워크 차단 테스트**: Wi-Fi/유선랜을 완전히 끈 Windows 10/11 노트북에서 녹음, 실시간 자막, 파일 가져오기, 화자분리, 내보내기 전 과정이 정상 완료되어야 합니다.
2. **성능 및 메모리 기준 (Windows i5/Ultra 5, RAM 16GB 기준)**:
   - 1시간 녹음 화자분리 단독 실행(워크플로 C): 소요 시간 7분 이하, 피크 RAM 1.2 GB 이하
   - 1시간 녹음 `large-v3-turbo-q5_0` 정밀 STT + 화자분리: 피크 RAM 1.8 GB 이하, 앱 UI 무응답 없음
3. **정확도 및 복구 테스트**:
   - 1시간 내외 5인 한국어 다자 회의 기준 단독 발화자 분리 재현율 90% 이상 유지
   - 녹음 30분 시점 강제 종료 후 앱 재실행 시 저장 폴더의 원음과 실시간 자막이 복구되어야 합니다.
