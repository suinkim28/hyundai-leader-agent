---
name: persistent-browser-reader
description: Read paywalled or authenticated web articles without asking the executive user to log in repeatedly, using a Playwright persistent browser profile (with system Microsoft Edge/Chrome). Handles one-time interactive headed login, headless or CDP-attached session reuse, clean Markdown extraction, and strict human-in-the-loop stops on CAPTCHA/MFA gates.
---

# Playwright 영구 세션 유료/구독 기사 읽기 스킬

본부장님이 정당하게 구독 중인 유료 매체(FT, WSJ, Economist, Bloomberg, 국내 유료 매체 등) 또는 로그인이 필요한 리서치 사이트를 **최초 1회만 로그인하면 이후 에이전트 실행에서도 로그인 세션을 유지한 채** 본문을 읽고 요약하는 스킬입니다.

## 안전 및 컴플라이언스 절대 원칙

1. **정당한 구독 계정만 사용**: 사용자가 유료 구독 또는 접근 권한을 보유한 사이트에서만 사용합니다. 페이월 우회, 비구독 콘텐츠 무단 추출은 시도하지 않습니다.
2. **CAPTCHA / 봇 차단 / MFA 우회 절대 금지**:
   - Cloudflare Turnstile, reCAPTCHA, hCaptcha, "Verify you are human", OTP/패스키 화면이 나타나면 **절대로 자동 클릭, 스크립트 우회, 재시도 루프를 돌리지 마십시오.**
   - 즉시 중단하고 사용자에게 가시 브라우저 창에서 직접 인증을 완료하도록 안내합니다.
3. **자격증명 및 세션 정보 보호**:
   - 채팅창에서 비밀번호를 묻거나 출력하지 않습니다.
   - 영구 프로필 폴더(`config\browser-profile`)와 쿠키 JSON은 절대 Git 저장소에 커밋하지 않습니다.

---

## 실행 도구 선택

워크스페이스 환경에 따라 두 가지 도구 중 설치된 쪽을 사용합니다.

- **방법 1 (권장, 단일 스크립트)**: `addons/persistent-browser/scripts/persistent_browser.py`
  - Windows 기본 Microsoft Edge(`msedge`) 채널 자동 탐지, 본문 정제, CAPTCHA/로그인 만료 자동 감지 지원
- **방법 2 (`@playwright/cli` 사용 시)**: `playwright-cli -s=reader open <URL> --browser=msedge --persistent --profile=".\config\browser-profile"`

`hyundai-leader-agent` 워크스페이스 안에서는 안전 훅(`keep_memory_portable.py`)과 호환되도록 기본 프로필 경로가 `.gitignore`에 등록된 `config\browser-profile`로 자동 설정됩니다. (워크스페이스 바깥 경로를 명시적으로 사용할 때는 `PLAYWRIGHT_READER_PROFILE` 및 `ALLOW_OUTSIDE_WRITE=1` 정책을 확인합니다.)

---

## 표준 실행 절차

### 1단계: 프로필 상태 및 잠금 확인

```powershell
python addons\persistent-browser\scripts\persistent_browser.py status --json
```

- `locked: true`이면 같은 프로필을 쓰는 브라우저 창이 이미 열려 있으므로, 사용자에게 창을 닫아 달라고 요청하거나 CDP 모드(`--cdp`)로 전환합니다.
- `exists: false`이면 아직 1회 로그인을 하지 않은 상태이므로 2단계로 진행합니다.

### 2단계: 최초 1회 수동 로그인 (미로그인 또는 세션 만료 시)

가시 브라우저 창(`headless=False`)을 열어 사용자가 직접 로그인하게 합니다.

```powershell
python addons\persistent-browser\scripts\persistent_browser.py login "<구독 매체 URL>"
```

사용자에게 다음과 같이 안내합니다.
- "화면에 열린 Edge 창에서 구독 계정으로 로그인과 2단계 인증을 마친 뒤 창을 닫아 주시면 이후부터는 로그인 없이 기사를 바로 읽을 수 있습니다."

### 3단계: 저장된 세션으로 기사 읽기

로그인 완료 후 기사 본문을 추출합니다(Windows PowerShell에서 `&`가 들어간 URL은 `--%` 또는 큰따옴표를 사용합니다).

```powershell
python addons\persistent-browser\scripts\persistent_browser.py read "<기사 URL>" --json
```

응답 상태 코드에 따라 다음과 같이 분기합니다.
- **종료 코드 `0` (성공)**: `title`, `byline`, `publishedAt`, `bodyText`를 바탕으로 4단계 요약을 작성합니다.
- **종료 코드 `2` (`NEEDS_HUMAN_VERIFICATION`)**: CAPTCHA 또는 봇 확인 화면 감지. **즉시 작업을 멈추고** `login <URL>` 창에서 사용자가 직접 보안 확인을 완료하도록 요청합니다.
- **종료 코드 `3` (`LOGIN_REQUIRED`)**: 구독 로그인 만료 또는 재인증 필요. 사용자에게 2단계(`login <URL>`) 재로그인을 요청합니다.

#### 예외: 창을 닫으면 즉시 로그인이 풀리는 세션 전용 쿠키 사이트

영구 프로필에서도 창을 닫자마자 로그인이 풀리는 사이트는 CDP 유지 방식을 사용합니다.

```powershell
# 1. 디버깅 포트(9333)가 열린 전용 Edge 창 실행 (사용자가 창을 닫지 않고 유지)
python addons\persistent-browser\scripts\persistent_browser.py cdp-launch "<URL>" --port 9333

# 2. 열린 창에 새 탭만 열어 본문 읽기 (원래 창과 세션은 닫지 않음)
python addons\persistent-browser\scripts\persistent_browser.py read "<기사 URL>" --cdp "http://127.0.0.1:9333" --json
```

### 4단계: 임원 보고용 요약 작성

수집한 기사 본문은 단순 번역이 아니라 의사결정 관점으로 압축합니다.

1. **핵심 요약 (3줄 이내)**: 기사의 핵심 사실과 결론
2. **주요 근거 및 수치**: 원문 확인 수치와 인용 표기 `[출처: 매체명, 기사 제목, 발행일, URL]`
3. **시사점 및 후속 검토 사항**: 사실과 분리해 `[판단]`으로 구분 기록
4. 필요 시 `writing-language-review` 스킬 기준으로 문체를 최종 점검
