# 개발 인수인계

## 시작할 때

저장소와 브랜치를 확인하고 원격의 최신 커밋과 비교합니다. 로컬 변경이나 아직 푸시하지 않은 커밋은 보존합니다. [공통 지침](AGENTS.md), [앱 설명](README.md), [구조](ARCHITECTURE.md), [결정](DECISIONS.md), [변경 이력](CHANGELOG.md)을 확인합니다.

```sh
git status --short --branch
git fetch origin
git log --oneline --left-right HEAD...origin/main
```

## 버킷리스트 동기화와 파일 전송 검토

- 기준은 3.4.1의 `ef96cf7`입니다. `feat/bucket-sync-transfer`에서 서명과 버전은 유지합니다. Ailey의 검토 전에는 병합하거나 배포하지 않습니다.
- `apps/mobile/src/features/bucket`에서 계정별 v1 원본을 남기고 v2로 읽습니다. 같은 계정의 기존 `dayframe_exchange_records`에 `dayframe-bucket-v1` 하나를 교환합니다. 공통 기준과 로컬 편집, 서버 응답을 ID로 대조합니다. 삭제 ID는 오래된 편집보다 우선하며 파일 속 삭제 표식은 대상의 기존 자료를 지우지 않습니다. 양쪽에서 바꾼 제목은 보조 제목으로 남깁니다. 버킷은 할 일, 예정, 알림에 등록하지 않습니다.
- `features/backup`의 v2는 평문 JSON Lines입니다. 끝의 행 수와 CRC32는 중단과 손상을 검출하며 파일 작성자를 인증하지 않습니다. 신뢰하는 파일만 선택하세요. 최대 128 MiB, 25만 행, 개별 값 16M자입니다. 이전 v1 단일 JSON은 16 MiB까지 읽습니다. 파일 전체 바이트는 청크로 처리하고 미리보기와 중복 대조를 위해 해석한 자료는 메모리에 둡니다.
- 새 기기에서는 온라인으로 같은 계정에 먼저 로그인해야 합니다. 이후 오프라인에서는 기기의 캐시와 보관분만 내보냅니다. 서버에만 남은 과거 기록까지 옮길 때는 원본 기기를 온라인으로 두고 내보내세요. Android는 시스템 선택기가 허용한 폴더와 파일만 사용합니다. 설치 APK는 별도입니다.
- 할 일·하위 항목·목록·섹션·태그·습관·체크인·집중 기록·완료 이력, 일기·개인 기록, 버킷과 허용된 설정을 담습니다. 영구 저장된 바이너리 첨부가 없는 모델입니다. 일시적 첨부, 인증·키·토큰, 권한, 기기 앱 연결, 진행 중 타이머는 옮기지 않습니다. 자유 입력 본문은 그대로 담기므로 직접 쓴 민감 정보에 주의하세요.
- 기존 항목과 프로필이 우선합니다. 일기 등 기존 계정 기록과 버킷은 기존 동기화로 반영합니다. 나머지는 계정별 보관본에서 보여 주며 사용자가 **계정에 없는 항목 추가**를 누르면 기존 인증과 RLS로 원본 ID를 유지해 8개 테이블에 INSERT만 합니다. 계정 변경이나 중단 시 다시 시도합니다. 서버에 과거 완료 이력을 직접 쓰지 않고 기기에 보관합니다. 이동한 반복 일정의 신규 삽입 시 서버 트리거가 기준 시각을 재계산합니다. 스키마·함수 변경은 없습니다.
- `apps/mobile`에서 `npm run test`, `npm run typecheck`, `npm run lint`로 확인합니다. PR 전용 AVD 검사는 3.4.1 같은 코드 덮어쓰기, 로그인 차단, 독립 합성 자료의 앱 내부 파일 및 재시작 화면을 검사합니다. 실제 USB 폴더 선택과 로그인된 기기의 계정 간 동기화는 별도 검증 대상입니다.

## 완료와 하루 돌아보기

- [PR #83](../../pull/83)의 작업 브랜치는 `feat/dayframe-check-in`입니다. 버전 3.4.0에서 여섯 탭과 완료 효과를 다뤘습니다. 기존 탭 순서와 사용자 설정을 보존합니다.
- 에일리 애니메이션은 `apps/mobile`에서 `scripts/art/ailey.py` 머리말의 Blender 4.3과 FFmpeg 명령으로 다시 만들 수 있습니다. 한 칸은 180×180이며 가로 6칸, 세로 4칸입니다. 마지막 칸은 정지용입니다. 빌드는 저장소의 PNG를 그대로 씁니다.
- 새 화면 연결을 수정할 때 하루 한눈에, 날짜 없는 일, 남은 습관, 하루 돌아보기의 재진입도 확인합니다. AI 명령 수는 56개로 유지되며 완료 효과를 포함해 설정 키 35개를 지원합니다.
- 검증은 아래 명령과 예시 계정에서 진행합니다. 실기기의 동작 줄이기, 큰 글자, 연속 체크와 취소, 주간 목표 달성 직후와 날짜 경계의 회고를 우선 점검합니다.

## 에일리와 하루 화면

- [PR #82](../../pull/82)에 두 작업을 담았습니다. 작업 브랜치는 `feat/dayframe-daily-navigation`입니다. 병합 커밋과 현재 배포 버전은 PR 및 Releases에서 확인합니다.
- 에일리의 56가지 동작은 기본 명령 34개와 화면·기록 명령 22개입니다. 새 명령은 파서, 안내 문구, 표시 이름, 미리보기, 실행과 취소를 함께 점검합니다.
- 화면이나 탭 위치를 바꾸면 [화면 안내](apps/mobile/src/features/ai/appGuide.ts)와 각 화면의 `useAssistantSource` 호출을 맞춥니다. 선택된 ID와 화면에 표시되는 순서를 구분합니다. 목록 순서는 앞 80개, 최근 일기와 실수노트는 각 30건의 메타데이터, 저장 필터는 최대 60개로 제한합니다.
- 동작 확인에는 [예시 데이터](apps/mobile/scripts/preview/README.md)를 사용합니다. 미리보기의 AI 요청은 모의 응답입니다. 실제 계정의 기록이나 API 키를 테스트 자료로 커밋하지 않습니다.
- [시간대별 빠른 추가](apps/mobile/src/features/tasks/todayList.ts)는 선택 날짜를 기본 시간과 함께 전달합니다. 오전 9시가 지난 뒤에도 오늘 오전에 저장되는지 확인합니다. 전체 탭의 날짜 없는 시간 입력은 기존 파서 규칙을 따릅니다.
- 앱 내부 대화가 사용하는 기존 Anthropic 키가 필요합니다. 기기 내 화면 찾기는 키가 없어도 동작합니다. 서버 스키마, 외부 MCP 도구, Android 권한, 의존성은 이번에 바꾸지 않았습니다.

## 재현

```sh
cd apps/mobile
npm ci
npm run typecheck
npm run lint
npm test
node --test "scripts/updates/*.test.mjs"
node scripts/preview/run.mjs
node scripts/preview/run.mjs --skip-build --dark
node scripts/preview/run.mjs --skip-build --shots scripts/preview/progress-shots.mjs
node scripts/preview/run.mjs --skip-build --dark --shots scripts/preview/progress-shots.mjs
node scripts/preview/run.mjs --skip-build --shots scripts/preview/daily-ux-shots.mjs
node scripts/preview/run.mjs --skip-build --shots scripts/preview/ai-shots.mjs --only ai-from-focus,ai-find-screen,ai-change-tabs,ai-focus-preview,ai-ask-delete-list-confirm
```

완료 시 실제 작업과 검증 결과, 확인하지 못한 부분, 브랜치·커밋·푸시 여부를 남깁니다. [다음 확인 항목](TODO.md)은 작업이 바뀔 때 갱신합니다.
