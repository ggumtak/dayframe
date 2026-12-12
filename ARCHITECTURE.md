# Dayframe 구조

## 앱과 데이터

- [앱 진입점](apps/mobile/src/app/_layout.tsx)에서 로그인 상태, 화면 경로, 쓰기 대기열을 복원합니다. [하단 탭](apps/mobile/src/app/%28tabs%29/_layout.tsx)은 계정에 저장된 순서와 표시 여부를 따릅니다.
- [데이터 모듈](apps/mobile/src/data)은 TanStack Query로 서버 자료를 읽고 변경을 대기열에 보관합니다. [로컬 기록 동기화](apps/mobile/src/features/sync)와 [계정 설정](apps/mobile/src/features/settings/accountPreferences.ts)은 별도로 관리합니다.
- [공유 타입](packages/shared/types.ts)과 [API 계약](API_CONTRACT.md)이 앱과 [서버](supabase/functions/api)의 경계입니다. 날짜를 다룰 때는 사용자의 시간대와 하루 시작 시각을 함께 고려합니다.
- [디자인 규칙](DESIGN.md)과 [공통 컴포넌트](apps/mobile/src/components/ui.tsx)를 먼저 확인합니다. Android의 알림, 타이머, 위젯은 [네이티브 모듈](apps/mobile/modules)과도 연결됩니다.

## 화면과 AI 비서

1. 여섯 탭과 상세 화면이 [현재 화면 정보](apps/mobile/src/features/ai/assistantSource.tsx)를 갱신합니다. 에일리를 연 시점의 날짜, 보기, 목록, 선택 항목과 행 순서를 사용합니다. 앱 화면을 캡처하거나 기기 전체를 읽지 않습니다.
2. [화면 안내](apps/mobile/src/features/ai/appGuide.ts)는 실제 탭 구성과 [설정 목록](apps/mobile/src/features/settings/settingsIndex.ts)을 합칩니다. 기기 안에서 동작하는 화면 검색과 AI가 같은 정보를 씁니다.
3. [대화 화면](apps/mobile/src/app/assistant/ask.tsx)에서 요청 시점의 데이터를 모읍니다. [프롬프트](apps/mobile/src/features/ai/prompts.ts)와 [응답 규격](apps/mobile/src/features/ai/schemas.ts)을 사용해 Anthropic에 요청합니다. 사용자 키는 Android 보안 저장소에서 읽습니다.
4. [화면·기록 명령](apps/mobile/src/features/ai/workspaceCommands.ts)은 허용된 화면과 실제 대상만 제안으로 바꿉니다. [삭제 확인](apps/mobile/src/features/ai/commandMeta.ts)과 선택 단계를 거쳐 [실행 코드](apps/mobile/src/features/ai/workspaceRuntime.ts)가 기존 저장소와 집중 타이머를 호출합니다. 할 일·습관 등의 기존 작업은 대화 화면의 적용 함수에서 처리합니다.
5. 이 흐름은 앱 안의 에일리 대화에 적용됩니다. [외부 AI 연결](supabase/functions/api/mcp.ts)은 권한과 지원 도구를 별도로 관리합니다.

## 완료와 하루의 기록

- [Blender 원본 생성기](apps/mobile/scripts/art/ailey.py)로 24프레임을 렌더링하고 투명 PNG 한 장에 담습니다. [에일리](apps/mobile/src/components/AileyCheer.tsx)는 이 이미지를 이동해 재생합니다. 실행 중 3D 엔진이나 원격 자원을 사용하지 않습니다.
- [하루 한눈에](apps/mobile/src/features/today/DayPanel.tsx)는 기존 날짜별 집계와 타이머를 연결합니다. [주간 집계](apps/mobile/src/features/tasks/planningDays.ts)는 목록·예정이, [남은 습관](apps/mobile/src/features/habits/remaining.ts)은 할 일·습관·집중이 공유합니다.
- [집중 추천](apps/mobile/src/features/focus/suggestions.ts)과 [회고 문구](apps/mobile/src/features/diary/dayReview.ts)는 기기에 있는 데이터로 계산합니다. 회고 삽입은 기존 일기의 저장 절차를 따릅니다.

## 검증과 배포

[모바일 검사](apps/mobile/AGENTS.md), [화면 확인](apps/mobile/scripts/preview/README.md), [저장소 배포 절차](AGENTS.md)를 따릅니다. 앱의 버전 확인은 서버와 GitHub Releases를 함께 조회합니다. [업데이트 비교](apps/mobile/src/features/update/version.ts)에서 출처, 버전과 설치 후보를 확인합니다.
