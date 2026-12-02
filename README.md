# Dayframe

할 일, 습관, 집중, 일기를 하루 한 장에 담는 개인용 Android 앱입니다. 빠르게 적고, 하루를 조용히 실행합니다. 화면 규칙은 [DESIGN.md](DESIGN.md)를 따릅니다.

## 화면

아래 탭 여섯 개와 왼쪽 서랍으로 움직입니다. 탭은 **설정 → 탭 바 및 시작 화면**에서 숨기거나 순서를 바꿀 수 있습니다.

| 탭 | 내용 |
| --- | --- |
| 할 일 | 하루씩 보는 날짜별 화면(주간 날짜 띠, 옆으로 밀어 하루씩, 날짜 눌러 달력). 지난 일(오늘만, 일정 분산 · 오늘로), 할 일과 습관을 함께 길게 눌러 끌어 순서를 바꾸는 목록, 그날의 습관(지난 날은 그날로 체크, 앞날은 보기만), 완료. 리스트 · 타임라인 · 매트릭스 보기, 오늘 정리와 AI 하루 계획 |
| 목록 | 목록과 섹션, 직접 정렬 · 우선순위순, 다중 선택 |
| 예정 | 날짜별 카드, 주 · 월 · 연 달력 |
| 습관 | 이번 주와 습관 카드, 출근 / 쉬는 날, 연속 기록, 최근 17주, 루틴 실행 |
| 집중 | 뽀모도로 · 타이머 · 스톱워치, 할 일이나 습관 연결, 상태바 타이머, 다른 앱 위 타이머 |
| 일기 | 생각일기(AI 주제 추천), 실수노트, 깨달음 |

**서랍**(할 일 · 목록 · 예정의 ☰): 계정 · 검색 · 설정, 스마트 목록(할 일 · 다음 7일 · 미분류 · 전체 · 매트릭스 · 완료한 일), 내 목록, `@태그`, 저장된 필터.

## 기능

| 기능 | 내용 |
| --- | --- |
| 빠른 추가 | 어느 탭에서나 + 버튼. `내일 저녁 7시 운동 매주 월수금 #건강 @외출 p2`처럼 적으면 날짜 · 반복 · 목록 · 태그 · 우선순위를 입력하는 동안 보여 줍니다. 연속 추가, 홈 화면 위젯에서도 바로 추가 |
| 할 일 | 우선순위 4색(높음 · 중간 · 낮음 · 없음), 하위 작업, 시작 조건, 소요 시간, 알림, 반복, 스와이프로 완료 · 일정 변경, 지운 항목은 실행 취소 |
| 집중 · 루틴 중 알림 | 집중이나 루틴 실행 중 방해금지를 켜고 허용 앱 알림만 Dayframe이 대신 알려 주기(방해금지 권한이 없으면 다른 앱 알림을 치웠다가 끝나면 조용히 되돌려 놓기), 또는 전부 조용히. 집중 중 앱 차단, 루틴 중 허용 앱만 열기 |
| AI 비서 | AI 하루 계획, AI로 다시 정리, AI로 쪼개기, 주간 돌아보기, 외부 AI 연동 (MCP) |
| 동기화 · 백업 · 위젯 | 오프라인 기록 후 순서대로 서버 반영, 일기 · 개인 기록 기기 간 동기화, 백업 파일 내보내기 · 가져오기, 홈 화면 위젯 6종 |
| 업데이트 | 코드 변경은 앱이 켜질 때 받아 다음 실행에 적용, 새 APK는 앱 안에서 내려받아 설치 |

## 설정

설정 검색과 계정 아래에 여섯 묶음이 있습니다.

| 묶음 | 화면 |
| --- | --- |
| 화면 · 탐색 | 테마 및 화면(시스템 · 라이트 · 다크, 강조색), 탭 바 및 시작 화면 |
| 할 일 · 오늘 | 할 일 · 시간 기준(출근하는 요일, 날짜별 출근 · 쉬는 날), 빠른 추가 · 제스처 |
| 집중 · 루틴 | 집중 타이머 · 소리 · 알림(집중 · 루틴 중 알림 포함), 앱 차단 · 루틴 허용 앱 |
| 알림 | 할 일 · 습관 알림 |
| AI · 연동 | AI 비서 설정, 외부 AI 연동 (MCP) |
| 데이터 · 앱 | 데이터 · 백업 · 동기화(마지막 동기화, 오류 기록 복사), 키보드 단축키, 앱 업데이트 및 정보(버전 · 실행 중인 업데이트 · 업데이트 확인) |

## 모양

밝은 회색 바탕에 흰 카드(라이트), 차콜 바탕에 한 단 밝은 카드(다크). 색은 강조색 하나(기본 블루), 우선순위 4색, 늦은 일과 삭제의 빨강뿐입니다. 테마는 기본으로 휴대폰 설정을 따르고, 시작 화면도 같은 색이라 켤 때 깜빡이지 않습니다. 모든 색은 [apps/mobile/src/theme/tokens.ts](apps/mobile/src/theme/tokens.ts)에 있고, 앱 밖에서 그리는 알림 · 위젯 · 떠 있는 창은 같은 값을 옮겨 씁니다.

## 설치 (Android)

1. [Releases](../../releases/latest)에서 `dayframe.apk`를 내려받습니다.
2. 파일을 열고, 처음 한 번 "이 출처 허용"을 켭니다.
3. 이후 새 버전은 앱의 **설정 → 앱 업데이트 및 정보 → 업데이트 확인**으로 받습니다. 브라우저를 열 필요가 없습니다.

현재 Android만 지원합니다.

## 저장소 구성

| 경로 | 역할 |
| --- | --- |
| [apps/mobile](apps/mobile) | Expo(React Native) 앱과 Android 네이티브 모듈. 개발 · 빌드 방법은 [apps/mobile/README.md](apps/mobile/README.md) |
| [supabase](supabase) | PostgreSQL 스키마와 Edge Function REST API. 실행 · 배포 방법은 [BACKEND_README.md](BACKEND_README.md) |
| [packages/shared/types.ts](packages/shared/types.ts) | 앱과 서버가 함께 쓰는 타입 |
| [API_CONTRACT.md](API_CONTRACT.md) · [openapi.yaml](openapi.yaml) | API 계약 |
| [.github/workflows](.github/workflows) | 검사(CI), APK 빌드 · 릴리스, 무선(OTA) 업데이트 배포 |

## 새 버전 배포

- **새 APK**: GitHub의 **Actions → Build Android APK → Run workflow**에서 `main`을 고르고 버전(예: `2.3.0`)을 입력합니다. [워크플로](.github/workflows/build-android-apk.yml)가 APK를 빌드 · 서명해 `v2.3.0` 태그와 GitHub Release를 만들고 `dayframe.apk`를 올립니다. `v2.3.0` 같은 태그를 직접 푸시해도 같습니다. 버전은 직전 릴리스보다 커야 하고(`v1.2.3` → versionCode `10203`), 저장소에 버전을 커밋할 필요는 없습니다.
- **무선 업데이트**: 네이티브 변경이 없으면 **Actions → Publish over-the-air update**로 코드만 내보냅니다. 네이티브가 바뀌었으면 워크플로가 멈추고 APK 릴리스를 요구합니다. 자세한 내용은 [apps/mobile/scripts/updates/README.md](apps/mobile/scripts/updates/README.md).

배포 전에 한 번만 준비할 것:

- **서버 주소**: `apps/mobile/release.config.json`에 Supabase URL과 공개(publishable) 키를 적습니다. 비어 있으면 릴리스가 중단됩니다.
- **서명 키**: 저장소 Secrets에 `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`를 등록합니다. 없으면 릴리스가 중단됩니다. 한 키로 설치한 앱은 다른 키로 서명한 APK로 업데이트할 수 없으므로, 이 키는 잃어버리지 않게 따로 보관해야 합니다.

## 검사

```sh
npm ci && npm run check && npm test                                     # 백엔드
cd apps/mobile && npm ci && npm run typecheck && npm run lint && npm test # 앱
```
