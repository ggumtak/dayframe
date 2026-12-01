# Dayframe

할 일, 습관, 집중, 일기를 하루 한 장에 담는 개인용 Android 앱입니다. 빠르게 적고, 하루를 조용히 실행합니다. 화면 규칙은 [DESIGN.md](DESIGN.md)를 따릅니다.

| 기능 | 내용 |
| --- | --- |
| 빠른 추가 | 어느 탭에서나 + 버튼. `내일 저녁 7시 운동 매주 월수금 #건강 @외출 p2`처럼 적으면 날짜·반복·목록·태그·우선순위를 입력하는 동안 표시합니다. 한국어와 영어를 모두 이해합니다. |
| 오늘 · 목록 · 예정 | 리스트·타임라인·아이젠하워 매트릭스·오늘 정리, 스와이프로 완료·일정 변경, 드래그 정렬과 다중 선택, 하위 작업, 지난 일을 한 번에 오늘로, 주·월·연 달력 |
| 습관 · 루틴 | 체크인 카드, 연속 기록, 17주 히트맵, 출근/쉬는 날, 루틴 실행 |
| 집중 | 포모도로·타이머·스톱워치, 할 일이나 습관 연결, 상태바 타이머, 집중 중 앱 차단·방해금지 |
| 일기 · AI 비서 | 생각일기와 AI 주제 추천, 카네기 실수노트, 깨달음, AI 하루 계획·정리·주간 돌아보기, 외부 AI 연동 (MCP) |
| 동기화 · 백업 · 위젯 | 오프라인 기록 후 순서대로 서버 반영, 일기·개인 기록 기기 간 동기화, 백업 파일 내보내기·가져오기, 홈 화면 위젯 |
| 앱 업데이트 | 설정의 "지금 업데이트"로 새 APK를 앱 안에서 내려받아 설치 |

## 설치 (Android)

1. [Releases](../../releases/latest)에서 `dayframe.apk`를 내려받습니다.
2. 파일을 열고, 처음 한 번 "이 출처 허용"을 켭니다.
3. 이후 새 버전은 앱의 **설정 → 앱 업데이트 → 지금 업데이트**로 받습니다. 브라우저를 열 필요가 없습니다.

현재 Android만 지원합니다.

## 저장소 구성

| 경로 | 역할 |
| --- | --- |
| [apps/mobile](apps/mobile) | Expo(React Native) 앱. 개발·빌드 방법은 [apps/mobile/README.md](apps/mobile/README.md) |
| [supabase](supabase) | PostgreSQL 스키마와 Edge Function REST API. 실행·배포 방법은 [BACKEND_README.md](BACKEND_README.md) |
| [packages/shared/types.ts](packages/shared/types.ts) | 앱과 서버가 함께 쓰는 타입 |
| [API_CONTRACT.md](API_CONTRACT.md) · [openapi.yaml](openapi.yaml) | API 계약 |
| [.github/workflows](.github/workflows) | 검사(CI)와 APK 빌드·릴리스 |

## 새 버전 배포

GitHub의 **Actions → Build Android APK → Run workflow**에서 `main`을 선택하고 버전(예: `1.0.1`)을 입력해 실행하면, [워크플로](.github/workflows/build-android-apk.yml)가 APK를 빌드·서명해 `v1.0.1` 태그와 GitHub Release를 만들고 `dayframe.apk`를 올립니다. 설치된 앱은 이 Release를 보고 업데이트를 안내합니다. `v1.0.1` 같은 태그를 직접 푸시해도 같은 결과가 됩니다.

버전은 이전보다 커야 합니다. 같은 서명 키로 서명된 더 높은 버전만 기존 앱 위에 설치됩니다.

배포 전에 한 번만 준비할 것:

- **서버 주소**: `apps/mobile/release.config.json`에 Supabase URL과 공개(publishable) 키를 적습니다. 비어 있으면 릴리스가 중단됩니다.
- **서명 키**: 저장소 Secrets에 `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`를 등록합니다. 없으면 릴리스가 중단됩니다. 한 키로 설치한 앱은 다른 키로 서명한 APK로 업데이트할 수 없으므로, 이 키는 잃어버리지 않게 따로 보관해야 합니다.

## 검사

```sh
npm ci && npm run check && npm test                                     # 백엔드
cd apps/mobile && npm ci && npm run typecheck && npm run lint && npm test # 앱
```
