---
name: offline-meeting-diarizer
description: Run 100% offline speaker diarization on meeting recordings or realign Microsoft Teams transcripts using Local Meeting Diarizer, verify 5-second speaker audio clips with the user, rename/merge speakers, and produce structured executive meeting logs. Trigger whenever the user provides a meeting audio/video file, a Teams .vtt/.docx transcript, or a LocalMeetingDiarizer output folder to produce speaker-separated minutes.
---

# 오프라인 회의 화자분리 및 회의록 정리 스킬

외부 클라우드 API로 회의 음성을 전송하지 않고, 로컬 PC의 `addons/offline-diarizer` 엔진으로 화자분리를 실행한 뒤 5초 대표 음성을 기반으로 화자 실명을 확정하고 임원용 회의록으로 정리합니다.

## 기본 운영 원칙

1. **녹음 및 전사 허용 여부 선확인**: 회의 녹음이나 전사 파일을 처리하기 전, 워크스페이스의 `PROFILE.md` 또는 `ORG.md`에 정의된 녹음 허용 회의 기준에 해당하는지 확인합니다. 기준에 없는 대외비/비공개 회의라면 임의로 처리하지 않고 먼저 사용자께 확인을 요청합니다.
2. **외부 전송 금지**: 음성 파일, `.wav`, `final.json` 원문을 외부 API로 전송하지 않습니다.
3. **사용자에게 터미널 명령을 떠넘기지 않음**: 상태 점검, CLI 실행, 화자 이름 변경/병합, 내보내기 명령은 모두 에이전트가 직접 실행하고, 사용자는 5초 음성 샘플을 듣고 화자 실명만 알려 주도록 안내합니다.
4. **사실/추론/미확인 분리**: 모든 회의록 요약에는 `[출처: 발화 시각/화자]`, `[판단]`, `[미확보]` 표기를 엄격히 유지합니다.

---

## 워크플로 1: 오디오/영상 파일(또는 Teams 전사본)에서 새로 화자분리 실행

### 1단계: 엔진 및 모델 준비 상태 확인

`addons/offline-diarizer/` 경로(또는 `LOCAL_DIARIZER_HOME` 환경 변수 경로)에서 상태를 먼저 확인합니다.

```powershell
node addons/offline-diarizer\scripts\diarize-cli.cjs status --json
```

- 모델이 누락되었으면 사용자 안내 전 인터넷 연결 환경에서는 `npm run download:models`를, 사내 폐쇄망에서는 오프라인 번들 ZIP 경로를 확인해 `npm run download:models -- --from-bundle <ZIP>`을 실행합니다.
- 기존 Microsoft Teams 전사본(`.vtt` 또는 `.docx`)을 함께 받은 경우에는 `whisper-cli`와 Whisper STT 모델 없이도 `ffmpeg` + `sherpa-onnx` + 화자분리 모델 2종만으로 바로 실행할 수 있습니다.

### 2단계: 헤드리스 화자분리 실행

**Case A. 기존 Teams 전사본(`.vtt`/`.docx`) + 녹음/영상 파일이 모두 있는 경우 (권장, 빠름)**

```powershell
node addons/offline-diarizer\scripts\diarize-cli.cjs run `
  --audio "<오디오/영상 경로>" `
  --transcript "<Teams .vtt 또는 .docx 경로>" `
  --title "<회의 제목>" `
  --json
```

**Case B. 녹음/영상 파일만 있는 경우 (로컬 Whisper 정밀 전사 + 화자분리 동시 수행)**

워크스페이스에 고유명사 용어집(`knowledge_base/transcription_glossary.txt` 등)이 있으면 `--hints`로 함께 전달해 사내 조직명, 과제명, 인물명 인식률을 높입니다.

```powershell
node addons/offline-diarizer\scripts\diarize-cli.cjs run `
  --audio "<오디오/영상 경로>" `
  --title "<회의 제목>" `
  --hints "knowledge_base\transcription_glossary.txt" `
  --stt large-v3-turbo-q5_0 `
  --json
```

클러스터링 기본값은 강제 인원수 고정 대신 `--mode auto --threshold 0.85`입니다. 회의 참석자 수가 명확하고 화자 분리 수가 어긋날 때만 `--mode fixed --clusters <N>`으로 재실행합니다.

### 3단계: 화자 5초 대표 클립 확인 및 실명 매핑

CLI 출력 JSON에는 `meetingDir`, `finalMarkdownPath`, `finalJsonPath`, 그리고 각 화자의 `speakers/spk_N.wav`(5초 대표 음성 클립) 경로가 포함됩니다.

사용자에게 다음 형식으로 간결하게 확인을 요청합니다.

- 추출된 회의 폴더와 검출된 화자 수, 각 화자의 발화 비중(`speakingSec`)
- 각 `spk_N`의 대표 발화 앞부분 인용과 5초 음성 파일 링크 (`file:///.../speakers/spk_0.wav`)
- 같은 사람으로 추정되지만 나뉜 클러스터 병합 제안 여부

사용자가 실명 또는 병합 지시를 주면 에이전트가 직접 반영합니다.

```powershell
# 동일인 클러스터 병합
node addons/offline-diarizer\scripts\diarize-cli.cjs merge --meeting-id "<meetingId>" --source spk_2 --target spk_0

# 실명 지정 (final.json 및 final.md 동시 갱신)
node addons/offline-diarizer\scripts\diarize-cli.cjs rename --meeting-id "<meetingId>" --speaker-id spk_0 --name "홍길동 본부장"
```

---

## 워크플로 2: Electron 앱에서 이미 검수 완료한 회의록 후처리

사용자가 `Local Meeting Diarizer` 데스크톱 앱에서 직접 5초 클립을 듣고 화자 이름을 확정한 뒤 폴더 경로(예: `Documents\LocalMeetingDiarizer\261130_주간경영회의`)를 넘긴 경우:

1. 해당 폴더의 `final.md`와 `final.json`, `meeting.json`을 읽습니다.
2. `[혼합 검토]` 플래그가 남아 있는 발화 턴이 있으면 전후 맥락과 문장 구조를 확인해 사용자에게 보고합니다.

---

## 최종 산출물 작성 기준 (임원 회의록 구조화)

확정된 `final.md` / `final.json`을 바탕으로 워크스페이스의 `meetings/logs/YYYY-MM-DD_<제목>_LOG.md`에 다음 구조로 정리합니다(원문 `final.md`는 별도 보관해 언제든 근거를 대조할 수 있게 유지합니다).

1. **회의 개요**: 일시(KST), 참석자(확정 화자 기준), 원본 폴더 및 음성 파일 경로
2. **핵심 결론 및 의사결정**: 합의된 사항과 **합의되지 않은 쟁점**을 반드시 분리 기록
3. **실행 항목 (Action Items)**: `무엇 / 누가 / 언제까지 / 왜` 구조로 분해하며, 담당자나 기한이 회의에서 정해지지 않았으면 빈칸으로 두지 말고 `[미확보]`로 명시
4. **주요 논의 요약**: 항목별 `[출처: final.md MM:SS 화자명]` 병기
5. **Word 내보내기가 필요할 때**:
   ```powershell
   node addons/offline-diarizer\scripts\diarize-cli.cjs export --meeting-id "<meetingId>" --format docx --out "<출력.docx>"
   ```

보고 전에는 가능하면 `writing-language-review` 스킬 기준으로 문체와 고유명사를 한 번 더 검수합니다.
