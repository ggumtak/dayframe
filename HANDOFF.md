# 개발 인수인계

## 시작할 때

저장소와 브랜치를 확인하고 원격의 최신 커밋과 비교합니다. 로컬 변경이나 아직 푸시하지 않은 커밋은 보존합니다. [공통 지침](AGENTS.md), [앱 설명](README.md), [구조](ARCHITECTURE.md), [결정](DECISIONS.md), [변경 이력](CHANGELOG.md)을 확인합니다.

```sh
git status --short --branch
git fetch origin
git log --oneline --left-right HEAD...origin/main
```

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
