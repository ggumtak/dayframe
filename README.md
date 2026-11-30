# Dayframe (Quest Edition)

할 일, 습관, 집중, 일기, AI 비서를 **Habitica 스타일 RPG · 펫 진화/탐험 · 보스 레이드 · 보물상자 뽑기**로 즐기는 게임형 스케줄 관리 앱입니다.

| 기능 | 내용 |
| --- | --- |
| RPG Hero HUD & 퀘스트 | 습관·할 일·집중·일기 완료 즉시 +XP, +골드, 콤보, 크리티컬, 보스 타격, 랜덤 전리품(알·포션·먹이) 드랍과 레벨업·보스 처치 축하 연출 |
| 펫 부화·4단계 진화·탐험 | 8종 알 × 6종 부화 포션(48종 펫 도감), 선호 먹이 2배 성장, 최종 전설 탈것 각성, 일정 완료로 가속되는 펫 탐험 |
| 보스 레이드 & 4직업 스킬 | 10단계+ 연속 보스전, 전사·마법사·도적·치유사 전직 및 8종 액티브 MP 스킬, 여관 휴식·스트릭 보호막·공정 체력 회복 |
| 상점 · 뽑기 · 나만의 보상 | 아바타 외형이 바뀌는 25+종 장비, 천장 보장 럭키 보물상자 뽑기, Habitica식 나만의 현실 보상, 즉시 습관(±) |
| 빠른 추가 & 오늘·목록·예정 | 자연어 빠른 추가, 밀어서 완료/일정/삭제, 타임라인, 아이젠하워 매트릭스, 주·월·연 달력 스케줄 |
| 습관 · 집중 · 일기 · AI 비서 | 체크인 카드·17주 히트맵·루틴 러너, 포모도로 타이머, 생각일기·AI 주제 추천·카네기 실수노트, AI 비서 |
| 앱 업데이트 & 오프라인 | 설정의 "지금 업데이트"로 새 APK를 앱 안에서 내려받아 설치, 오프라인 대기열 동기화 |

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
