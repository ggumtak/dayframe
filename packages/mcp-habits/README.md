# DayFrame 외부 MCP 지원 범위

**검토용 초안** — [기존 서버](../../supabase/functions/api/mcp.ts)의 12개 도구와 앱의 연결 주소는 그대로다. 이 패키지는 [운영 진입점](../../supabase/functions/api/index.ts)에 등록하지 않았다. 모의 인증과 메모리 PostgreSQL에서만 실행했다.

## 무엇을 어디서 바꿀 수 있나

| 대상 | 저장 방식과 현재 외부 MCP | 1단계 후보와 보류 이유 |
|---|---|---|
| 계획·일정·반복·하위 할 일 | [tasks](../../supabase/migrations/20261121000000_core.sql)에 저장한다. `list_tasks`, `add_task`, `update_task`, `complete_task`, `reopen_task`, `move_overdue_to_today`, `delete_task`가 있다. | 별도 계획 ID는 없다. 기존 도구를 유지하고 신규 권한에는 이 도구들을 포함하지 않는다. |
| 하루 계획 제안·오늘 정리 | [AI 제안](../../apps/mobile/src/app/assistant/plan.tsx)은 화면에서 검토한다. [오늘 정리](../../apps/mobile/src/features/tasks/PlanDaySheet.tsx)도 적용하면 개별 할 일의 일정이 바뀐다. | 제안 자체를 저장하거나 지우는 API가 없다. 오늘의 핵심 할 일·저녁 선택은 [별도 계정 기록](../../apps/mobile/src/features/tasks/mitStore.ts)이다. |
| 목록·섹션·태그·체크리스트 | [서버](../../supabase/functions/api/routes.ts)에 개별 행이 있다. `list_projects`는 목록·태그 이름을 보여 준다. 할 일 추가 시 목록·태그를 만들고 `parent_task_id`로 하위 항목을 추가할 수 있다. | 전체 편집은 별도 권한과 연쇄 영향 검토가 필요하다. 목록 삭제는 하위 자료도 지운다. 템플릿·색상·정렬·저장 필터는 앱의 동기화 기록이다. |
| 습관 본체·체크 기록 | `habits`, `habit_logs`에 저장한다. `list_habits`는 활성 항목만 보여 준다. `add_habit`, `log_habit`, `remove_habit`으로 생성·기록·기록 지우기·보관·영구 삭제가 가능하다. | **활성·보관 목록, 이름 변경, 단독 습관 보관·복원**만 허용한다. 목표·주기·시작일·시간대·기록은 고정한다. [앱의 목표 변경](../../apps/mobile/src/features/habits/habitGoalChange.ts)은 새 ID로 기록과 참조를 이관한다. |
| 추천 루틴·습관 순서·요일 | [추천 루틴](../../apps/mobile/src/app/routines.tsx)을 선택하면 습관과 [부가 정보](../../apps/mobile/src/features/habits/habitMeta.ts)를 만든다. 순서·선행 관계·요일·하루 유형·실행 앱은 계정 기록 여러 개에 나뉜다. | 독립된 루틴 행이 없다. 습관 하나를 전체 루틴으로 취급하지 않는다. [연결 복구](../../apps/mobile/src/features/habits/deletePlan.ts)는 앱에 맡긴다. |
| 뽀모도로·집중·알림 | [교대 그룹](../../apps/mobile/src/features/routineRun/rotations.ts)과 진행률·알림 시각은 계정에 동기화된다. 집중 기록은 `focus_sessions`에 있다. [실행 엔진](../../apps/mobile/src/features/routineRun/run.ts), 미전송 완료 항목, 실제 알림·위젯은 기기에 있다. | 저장된 그룹은 배열 단위로 동기화된다. 개별 그룹을 안전하게 변경할 계약이 없다. 원격 실행·앱 제어·알림 변경을 제공하지 않는다. |
| 버킷리스트·일기·실수 노트의 개선 계획·대화·리뷰 | [버킷리스트](../../apps/mobile/src/features/bucket/state.ts)는 별도 병합·삭제 규칙을 쓴다. [기타 기록](../../apps/mobile/src/features/sync/records.ts)은 날짜별 또는 기능별로 동기화한다. | 외부 도구로 읽거나 쓰지 않는다. 기능별 동의·충돌·복구 설계가 먼저 필요하다. |
| 설정·연결·키·백업 | 일부 [환경설정](../../apps/mobile/src/features/settings/usePreferenceSync.ts)은 계정에, 보안 키와 백업 파일은 기기에 있다. | 권한 판정과 도구 대상에서 제외한다. |

[계정 기록](../../supabase/migrations/20261130121811_account_records.sql)의 revision은 기능별 JSON이나 일기 날짜에 붙는다. 모바일은 오프라인 변경을 병합한다. 원격에서 JSON 전체를 교체하면 아직 전송되지 않은 수정이나 알 수 없는 필드를 잃을 수 있다.

## 검증한 경계

- [도구와 데이터 처리](habits.ts)에서 `habits:read`로 `list_habit_targets`를 제공한다. 페이지당 최대 50건이며 ID·이름·보관 상태·revision만 반환한다. `update_habit`, `archive_habit`, `restore_habit`은 각각 읽기 외에 `habits:rename`, `habits:archive`, `habits:restore`가 필요하다. 이름이 겹치면 사용자가 대상을 고른다.
- [요청 처리](handler.ts)는 전용 리소스와 만료·취소 여부를 확인하며, 인증된 계정에 [행 수준 보안](https://supabase.com/docs/guides/database/postgres/row-level-security)과 소유자 조건을 함께 적용한다. 호출 본문이나 연결 이름으로 권한을 늘릴 수 없다.
- 소유자·연결·대상·행 상태를 묶은 revision을 한 행 잠금 아래 비교한다. 다른 곳에서 바뀌었으면 재조회하고 다시 확인한다. 같은 상태로 다시 요청해도 추가로 쓰지 않는다. [PostgreSQL xmin](https://www.postgresql.org/docs/current/ddl-system-columns.html)은 순환할 수 있어 이 값은 단기 충돌 감지용이다.
- 보관·복원은 동기화된 연결·실행 설정·알림·진행 기록이나 실행 중인 집중 세션이 있으면 앱으로 돌려보낸다. 판정 결과만 사용한다. UUID가 설명에 우연히 있어도 보수적으로 차단할 수 있다. 오프라인 기기에서만 실행 중인 타이머나 미전송 편집은 서버에서 확인할 수 없다.

## 실제 제공 전 결정할 일

1. 연결별로 사용자가 범위를 선택하고 철회하는 [MCP 인증](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)과 전용 리소스를 승인해야 한다. 기존 URL에는 권한을 더하지 않는다. `WithGrant`의 운영 구현은 발급자·대상·계정·범위·만료를 검증하고, 취소와 경합하지 않게 권한을 잠근 뒤 소유자의 짧은 트랜잭션을 실행해야 한다.
2. 운영용 권한 저장 방식, 최소 권한 데이터 접근 경로와 서버 배포는 별도 승인이 필요하다. 앱의 오프라인·실행 중 동작을 정한 뒤 격리된 테스트 계정으로 ChatGPT·Claude 각각의 연결, 도구 탐색과 취소를 검증한다.
3. **영구 삭제는 신규 도구에서 제외했다.** 기존 `delete_task`는 하위 항목까지, `remove_habit(mode=delete)`는 기록까지 지울 수 있다. 기존 연결의 이 위험은 남아 있다. 향후 삭제가 필요하면 복구 가능한 휴지통을 우선 설계한다. 연쇄 영향 미리보기 후 사용자가 직접 확인한 소유자·연결·대상·revision·영향 목록에 한정해 짧은 일회용 확인을 발급하고, 실행 시 한 트랜잭션에서 다시 비교하고 소진해야 한다. 일괄 삭제는 제공하지 않는다.

저장소 루트에서 `npm run check`와 `npm test`로 재현할 수 있다. [모의 테스트](../../tests/mcp-habits.test.ts)는 실제 마이그레이션을 메모리에 적용하고 외부 서비스 호출 없이 HTTP 요청부터 저장 결과까지 확인한다.
