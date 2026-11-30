# Playwright 영구 세션 브라우저 가이드 (Persistent Browser Session)

AI 에이전트가 유료 구독 매체(FT, WSJ, The Economist, Bloomberg, 국내 유료 경제지 등)의 기사를 읽을 때 **최초 1회만 직접 로그인하면 이후 에이전트 실행에서도 로그인 상태가 계속 유지되도록** 구성하는 가이드와 도우미 스크립트입니다.

---

## 1. 기본 Playwright에서 매번 로그인이 풀리는 이유

일반적인 `playwright.chromium.launch()` 또는 기본 `playwright-cli open`은 실행할 때마다 **메모리 기반 임시(ephemeral) 컨텍스트**를 새로 만듭니다. 창을 닫는 순간 쿠키, `localStorage`, IndexedDB가 모두 사라지므로 다음 실행 시 다시 로그인해야 합니다.

이 문제를 해결하려면 브라우저의 **영구 사용자 데이터 디렉터리(`user_data_dir` / `--persistent --profile`)**를 지정해야 합니다.

---

## 2. 3가지 세션 유지 방식 비교

| 방식 | 유지 범위 | 추천 용도 | 특징 및 주의사항 |
|---|---|---|---|
| **방식 A: 영구 프로필 (`user_data_dir`) [권장]** | PC 재부팅 후에도 유지 | 대부분의 유료 뉴스, 구독 리서치 사이트 | 별도 파일 복사 없이 쿠키/토큰/IndexedDB를 모두 디스크에 자동 저장합니다. 시스템 Edge(`channel="msedge"`)를 쓰면 사내 방화벽에서도 별도 브라우저 바이너리 다운로드가 필요 없습니다. |
| **방식 B: 전용 창 띄우기 + CDP 연결 (`cdp-launch`)** | 브라우저 창이 열려 있는 동안 유지 | 만료 시간이 없는 **세션 전용 쿠키**를 쓰는 기업 SSO 사이트 | 창을 닫으면 풀리는 사이트에 유효합니다. 전용 프로필 창을 포트 `9333`으로 띄워 두고 에이전트가 새 탭만 열어 읽고 탭만 닫습니다. |
| **방식 C: `storageState` JSON 저장 (`state-save`)** | JSON 파일 유효 기간 동안 유지 | 단순 쿠키 인증만 쓰는 테스트 환경 | 토큰 회전(Refresh Token)이 잦거나 IndexedDB를 쓰는 사이트에서는 만료될 수 있으며, 평문 JSON에 인증 쿠키가 남으므로 보안 관리가 까다롭습니다. |

따라서 실무 기본값으로는 **방식 A(시스템 Edge + 전용 영구 프로필)**를 사용하고, 창을 닫을 때마다 로그인이 풀리는 예외 사이트에만 **방식 B(CDP 연결)**를 적용하는 구성을 권장합니다.

---

## 3. Windows 10/11 환경 설치 및 1회 로그인 절차

### 3.1 사전 설치 (최초 1회)

방법 1 (Python 스크립트 방식, 권장):

```powershell
pip install playwright
```

Windows 10/11에는 Microsoft Edge가 기본 설치되어 있으므로 `scripts/persistent_browser.py`가 시스템 Edge 채널(`msedge`)을 자동 탐지합니다. 방화벽으로 `playwright install chromium`이 막힌 사내 PC에서도 동작합니다.

방법 2 (`@playwright/cli` 직접 사용 방식):

```powershell
npm install -g @playwright/cli@latest
```

### 3.2 최초 1회 수동 로그인 (영구 세션 생성)

`hyundai-leader-agent` 워크스페이스 안에서는 안전 훅(`keep_memory_portable.py`)과 `.gitignore` 정책에 맞춰 기본 프로필 경로가 워크스페이스 내부 **`config\browser-profile`**로 자동 설정됩니다. (별도 경로가 필요하면 `--profile` 또는 `PLAYWRIGHT_READER_PROFILE` 환경 변수로 지정합니다.)

```powershell
# Python 도우미 사용 시 (여러 구독 매체를 탭으로 한 번에 열어 로그인 가능)
python addons\persistent-browser\scripts\persistent_browser.py login "https://www.ft.com" "https://www.wsj.com"
```

1. 화면에 Microsoft Edge 창이 열립니다.
2. 본부장님(또는 실무자)이 각 구독 매체에 직접 로그인하고 2단계 인증까지 완료합니다.
3. 로그인을 마친 뒤 브라우저 창을 닫으면 쿠키와 인증 상태가 `config\browser-profile`에 자동 저장됩니다.

`@playwright/cli`를 직접 쓸 때는 다음 명령을 사용합니다.

```powershell
playwright-cli -s=reader open "https://www.ft.com" --browser=msedge --headed --persistent --profile=".\config\browser-profile"
# 창에서 로그인 완료 후:
playwright-cli -s=reader close
```

---

## 4. 이후 에이전트의 기사 읽기 실행 방법

로그인 이후에는 별도 로그인 없이 백그라운드(`headless`) 또는 가시 창 모드로 본문을 추출합니다.

```powershell
# 프로필 상태 및 잠금 확인
python addons\persistent-browser\scripts\persistent_browser.py status --json

# 저장된 세션으로 기사 본문 추출 (JSON 또는 Markdown)
python addons\persistent-browser\scripts\persistent_browser.py read "https://www.ft.com/content/..." --json

# 동적 렌더링이 느린 사이트일 때 대기 시간 늘리기
python addons\persistent-browser\scripts\persistent_browser.py read "https://www.economist.com/..." --wait-ms 4000 --out drafts\article.md
```

PowerShell에서 URL에 `&` 기호가 포함되어 있을 때는 명령어 구문 분리를 막기 위해 `--%`를 붙이거나 큰따옴표로 감쌉니다.

```powershell
playwright-cli --% -s=reader goto "https://example.com/article?id=123&lang=ko"
```

### 세션 쿠키 전용 사이트 예외 처리 (방식 B: CDP)

브라우저를 닫으면 로그인이 즉시 풀리는 사이트는 전용 창을 먼저 열어 둡니다.

```powershell
# 1. 전용 프로필 Edge를 디버깅 포트 9333으로 실행
python addons\persistent-browser\scripts\persistent_browser.py cdp-launch "https://target-site.example.com" --port 9333

# 2. 열린 창에서 1회 로그인 후 창을 닫지 않은 상태로 기사 읽기
python addons\persistent-browser\scripts\persistent_browser.py read "https://target-site.example.com/report/1" --cdp "http://127.0.0.1:9333" --json
```

---

## 5. 트러블슈팅 및 보안/컴플라이언스 원칙

1. **프로필 잠금 오류(`SingletonLock` / `already in use`)**:
   - 같은 `--profile` 폴더를 쓰는 Edge/Playwright 창이 이미 열려 있으면 Chromium 엔진 정책상 동시 실행이 차단됩니다. 열린 창을 닫고 실행하거나 `--cdp` 방식을 사용하십시오.
2. **정당한 유료 구독 접근만 허용**:
   - 본 도구는 사용자가 정당하게 보유한 구독 계정의 세션을 재사용해 반복 로그인 불편을 줄이기 위한 도구입니다. 페이월을 기술적으로 우회하는 용도로 사용하지 않습니다.
3. **CAPTCHA / 2단계 인증 / 봇 확인 자동 우회 금지**:
   - `persistent_browser.py read`는 CAPTCHA(reCAPTCHA, hCaptcha, Cloudflare Turnstile 등)나 로그인 리다이렉트가 감지되면 즉시 종료 코드(`2` 또는 `3`)를 반환합니다. 에이전트는 이를 우회하려 해서는 안 되며, 사용자에게 `login` 창에서 직접 인증을 완료하도록 요청해야 합니다.
4. **세션 정보 Git 커밋 금지**:
   - `config\browser-profile` 및 `*.auth-state.json`에는 인증 토큰과 쿠키가 들어 있습니다. `.gitignore`에 의해 자동 제외되며 절대로 강제 커밋하거나 공유 폴더, 채팅창에 업로드하지 마십시오. (세션 폐기가 필요하면 `python addons\persistent-browser\scripts\persistent_browser.py reset --confirm`으로 초기화합니다.)
