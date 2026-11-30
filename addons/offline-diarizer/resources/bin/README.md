# 네이티브 실행 바이너리 배치 안내 (`resources/bin/`)

본 애플리케이션은 외부 클라우드 API 없이 로컬 PC CPU에서 동작하므로 `ffmpeg`, `ffprobe`, `whisper-cli` 바이너리가 필요합니다.

## 1. Windows x64 (`resources/bin/win-x64/`)

개발 실행과 `npm run package:win` 패키징을 위해 아래 파일을 `resources/bin/win-x64/`에 배치합니다. (시스템 `PATH`에 이미 설치되어 있으면 개발 모드와 CLI 모드에서 자동 인식합니다.)

1. **FFmpeg (`ffmpeg.exe`, `ffprobe.exe`)**
   - PowerShell에서 `winget install Gyan.FFmpeg` 실행 또는 Gyan.dev essentials 릴리스 압축 해제 후 `ffmpeg.exe`, `ffprobe.exe` 복사
2. **whisper.cpp (`whisper-cli.exe` 및 동봉 `.dll`)**
   - 공식 `whisper.cpp` Windows x64 릴리스(`whisper-bin-x64.zip`)를 내려받아 `whisper-cli.exe`와 같은 폴더의 `.dll` 파일(`whisper.dll`, `ggml*.dll` 등)을 함께 복사

배치 후 확인:

```powershell
npm run diarize -- status
```

## 2. macOS Apple Silicon (`resources/bin/darwin-arm64/`)

```bash
brew install ffmpeg whisper-cpp
```

Homebrew로 설치하면 `/opt/homebrew/bin/` 경로에서 자동 인식됩니다. 단일 앱 번들(`.dmg`/`.zip`)로 묶을 때는 해당 바이너리를 `resources/bin/darwin-arm64/`에 복사합니다.
