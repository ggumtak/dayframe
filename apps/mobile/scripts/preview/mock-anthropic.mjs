// Stand-in for `POST https://api.anthropic.com/v1/messages` in preview shots, so the AI 비서 screens can be
// captured without a key or network. Nothing here talks to Anthropic: run.mjs routes the request here.
//
// Replies are canned but built from what the app sent (the task ids, window and facts in the user message),
// so they look like answers to the fixture data. The request itself is checked against the rules of the
// models the app uses (no sampling parameters, no forced tool choice, no budget_tokens, structured output
// with an effort level, the fallback beta for Opus/Sonnet); a request that breaks one gets the 400 the real
// API would send, which makes the shot fail visibly.
//
// Keys: a key containing "wrong" is answered 401, one containing "nocredit" 400 with the low-balance
// message, one containing "busy" 529, and one containing "nofallback" refuses `fallbacks` with a 400
// invalid_request_error (to show the client retrying without it). Anything else is accepted.

export const isAnthropicMessages = (url) => {
  try {
    const parsed = new URL(url);
    return parsed.hostname === 'api.anthropic.com' && parsed.pathname === '/v1/messages';
  } catch {
    return false;
  }
};

const error = (status, type, message) => ({ status, json: { type: 'error', error: { type, message }, request_id: 'req_preview' } });

/** "지금: 2026-11-24 화요일 14:07 (...)" → { date, minutes }. */
function readNow(text) {
  const match = /지금: (\d{4}-\d{2}-\d{2}) \S+ (\d{2}):(\d{2})/.exec(text);
  if (!match) return { date: new Date().toISOString().slice(0, 10), minutes: 12 * 60 };
  return { date: match[1], minutes: Number(match[2]) * 60 + Number(match[3]) };
}

const addDays = (iso, days) => {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const weekday = (iso) => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7; // 0 = Monday
const hhmm = (minutes) => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
/** 이/가, 을/를, 는/은 after a Hangul word (enough for the fixture titles). */
const josa = (word, withFinal, withoutFinal) => {
  const code = word.trim().charCodeAt(word.trim().length - 1) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 !== 0 ? withFinal : withoutFinal;
};
const toMinutes = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));

function organize(user) {
  const { date } = readNow(user);
  const lists = /<lists>(.*)<\/lists>/.exec(user)?.[1]?.split(', ') ?? [];
  const list = (name) => (lists.includes(name) ? name : null);
  const friday = addDays(date, ((4 - weekday(date)) + 7) % 7 || 7);
  const saturday = addDays(date, ((5 - weekday(date)) + 7) % 7 || 7);
  return {
    tasks: [
      { title: '치과 예약 전화하기', date: addDays(date, 1), time: '10:00', list: list('개인'), priority: 2, duration_minutes: 10, subtasks: [] },
      { title: '분기 보고서 초안 마무리', date: friday, time: null, list: list('업무'), priority: 1, duration_minutes: 120,
        subtasks: ['매출 표 최신본으로 교체', '결론 요약 한 페이지로 쓰기'] },
      { title: '장보기', date: saturday, time: null, list: list('개인'), priority: 4, duration_minutes: null, subtasks: ['우유', '계란', '사과'] },
      { title: '저녁 운동', date, time: '19:30', list: list('건강'), priority: 3, duration_minutes: 30, subtasks: [] },
      { title: '엄마한테 안부 전화', date: null, time: null, list: list('개인'), priority: 4, duration_minutes: null, subtasks: [] },
    ],
  };
}

function plan(user) {
  const window = /<window>(\d{2}:\d{2})–(\d{2}:\d{2})<\/window>/.exec(user);
  const start = window ? toMinutes(window[1]) : 9 * 60;
  const end = window ? toMinutes(window[2]) : 22 * 60;
  const rows = (/<tasks>\n([\s\S]*?)\n<\/tasks>/.exec(user)?.[1] ?? '').split('\n').filter(Boolean).map((row) => {
    const field = (name) => new RegExp(`(?:^| \\| )${name}=([^|]*?)(?: \\||$)`).exec(row)?.[1]?.trim() ?? null;
    return { id: field('id'), title: field('title'), priority: Number(field('priority') ?? 4), fixed: field('fixed'), duration: Number(field('duration') ?? 0) || null };
  });
  const fixed = rows.filter((row) => row.fixed).map((row) => ({ start: toMinutes(row.fixed), minutes: row.duration ?? 30, id: row.id }));
  const blocks = fixed.map((block) => ({ task_id: block.id, start: hhmm(block.start), minutes: block.minutes }));
  const left = [];
  let cursor = start;
  const flexible = rows.filter((row) => !row.fixed).sort((a, b) => a.priority - b.priority);
  for (const row of flexible) {
    const minutes = row.duration ?? (/보고서|정리|글/.test(row.title ?? '') ? 60 : /전화|사기|메일/.test(row.title ?? '') ? 20 : 30);
    // Step past any fixed block this one would run into.
    for (const block of fixed) if (cursor < block.start + block.minutes && block.start < cursor + minutes) cursor = block.start + block.minutes + 10;
    if (cursor + minutes > end || blocks.length >= 6) {
      left.push({ task_id: row.id, reason: row.priority >= 4 ? '내일로 미루는 편이 낫습니다' : '오늘 남은 시간이 부족합니다' });
      continue;
    }
    blocks.push({ task_id: row.id, start: hhmm(cursor), minutes });
    cursor += minutes + (minutes >= 60 ? 15 : 10);
  }
  const first = flexible.find((row) => blocks.some((block) => block.task_id === row.id));
  return {
    blocks, left_out: left,
    note: first ? `가장 급한 ‘${first.title}’부터 시작하고, 정해 둔 일정 사이사이에 짧은 일을 넣었습니다.` : '정해 둔 일정에 맞춰 하루를 배치했습니다.',
  };
}

function breakdown(user) {
  const title = /<task>(.*)<\/task>/.exec(user)?.[1] ?? '';
  if (/보고서/.test(title)) {
    return {
      steps: [
        { title: '재무팀에 최신 매출 표 요청하기', minutes: 10 },
        { title: '매출 표 교체하고 수치 맞추기', minutes: 30 },
        { title: '본문 초안 쓰기', minutes: 60 },
        { title: '결론 요약 한 페이지로 줄이기', minutes: 30 },
        { title: '숫자와 맞춤법 마지막 확인', minutes: 15 },
      ],
    };
  }
  return {
    steps: [
      { title: '해야 할 범위 적어 보기', minutes: 10 },
      { title: '필요한 자료 모으기', minutes: 20 },
      { title: '첫 단계 30분만 하기', minutes: 30 },
      { title: '남은 일 다시 나누기', minutes: 10 },
    ],
  };
}

function review(user) {
  const completed = (/<completed>\n([\s\S]*?)\n<\/completed>/.exec(user)?.[1] ?? '').split('\n').filter((line) => line.startsWith('- '));
  const overdue = (/<still_overdue>\n([\s\S]*?)\n<\/still_overdue>/.exec(user)?.[1] ?? '').split('\n').filter((line) => line.startsWith('- '));
  const habits = (/<habits[^>]*>\n([\s\S]*?)\n<\/habits>/.exec(user)?.[1] ?? '').split('\n').filter((line) => line.startsWith('- ')).map((line) => ({
    name: /^- (.*?):/.exec(line)?.[1] ?? '', done: Number(/(?:완료|기록) (\d+)/.exec(line)?.[1] ?? 0),
  }));
  const focus = (/<focus>(.*)<\/focus>/.exec(user)?.[1] ?? '').split(', ').map((entry) => Number(/(\d+)분/.exec(entry)?.[1] ?? 0));
  const focusTotal = focus.reduce((a, b) => a + b, 0);
  const activeDays = focus.filter((minutes) => minutes > 0).length;
  const best = habits.slice().sort((a, b) => b.done - a.done)[0];
  const worst = habits.slice().sort((a, b) => a.done - b.done)[0];
  const overdueTitle = /^- (.*?) \(마감/.exec(overdue[0] ?? '')?.[1];
  return {
    headline: `집중은 ${activeDays}일 동안 ${Math.round(focusTotal / 60 * 10) / 10}시간으로 꾸준했지만, ${overdueTitle ? `‘${overdueTitle}’${josa(overdueTitle, '이', '가')} 아직 남아 있습니다` : '지연된 할 일은 없습니다'}.`,
    wins: [
      `할 일 ${completed.length}개를 끝냈습니다.`,
      best ? `‘${best.name}’${josa(best.name, '을', '를')} 7일 중 ${best.done}일 지켰습니다.` : null,
      `집중 기록이 ${activeDays}일 있었고, 하루 평균 ${Math.round(focusTotal / Math.max(activeDays, 1))}분입니다.`,
    ].filter(Boolean),
    slipped: [
      overdueTitle ? `‘${overdueTitle}’${josa(overdueTitle, '은', '는')} 마감이 지난 채 남아 있습니다.` : null,
      worst && worst !== best ? `‘${worst.name}’${josa(worst.name, '은', '는')} 이번 주 ${worst.done}번에 그쳤습니다.` : null,
    ].filter(Boolean),
    patterns: ['집중은 오전 10시 전후에 가장 길게 이어졌습니다.', '업무 목록의 일은 주 초반에, 개인 일은 주말에 몰렸습니다.'],
    suggestions: [
      { title: overdueTitle ? `${overdueTitle} 30분만 먼저 하기` : '다음 주 가장 중요한 일 하나 정하기', as_task: true },
      { title: worst ? `${worst.name} 시간을 아침으로 옮겨 보기` : '습관 하나만 골라 집중하기', as_task: false },
      { title: '금요일 오후에 다음 주 일정 훑어보기', as_task: true },
    ],
  };
}

function parseCommandLists(user) {
  const block = /<lists>([\s\S]*?)<\/lists>/.exec(user)?.[1]?.trim() ?? '';
  if (!block || block === '(없음)') return [];
  if (block.includes('id=')) {
    return block.split('\n').map((row) => ({
      id: /(?:^| \| )id=([^|]*?)(?: \||$)/.exec(row)?.[1]?.trim() ?? null,
      name: /(?:^| \| )name=([^|]*?)(?: \||$)/.exec(row)?.[1]?.trim() ?? null,
    })).filter((item) => item.name);
  }
  return block.split(', ').map((name) => name.trim()).filter((name) => name && name !== '(없음)').map((name) => ({ id: null, name }));
}

function commandAction(kind, targetId = '', entries = []) {
  return {
    kind,
    target_id: targetId ?? '',
    params: entries
      .filter(([, value]) => value !== null && value !== undefined && value !== '')
      .map(([key, value]) => ({ key, value: String(value) })),
  };
}

function command(user) {
  const { date } = readNow(user);
  const lists = parseCommandLists(user);
  const list = (name) => (lists.some((item) => item.name === name) ? name : null);
  const taskRows = (/<tasks>\n([\s\S]*?)\n<\/tasks>/.exec(user)?.[1] ?? '').split('\n').filter((row) => row && row !== '(없음)');
  const firstTask = taskRows.length ? {
    id: /(?:^| \| )id=([^|]*?)(?: \||$)/.exec(taskRows[0])?.[1]?.trim() ?? null,
    title: /(?:^| \| )title=([^|]*?)(?: \||$)/.exec(taskRows[0])?.[1]?.trim() ?? null,
  } : null;
  const habitRows = (/<habits>\n([\s\S]*?)\n<\/habits>/.exec(user)?.[1] ?? '').split('\n').filter((row) => row && row !== '(없음)');
  const habits = habitRows.map((row) => ({
    id: /(?:^| \| )id=([^|]*?)(?: \||$)/.exec(row)?.[1]?.trim() ?? null,
    name: /(?:^| \| )name=([^|]*?)(?: \||$)/.exec(row)?.[1]?.trim() ?? null,
  })).filter((habit) => habit.id);
  const requestText = /<request>\n([\s\S]*?)\n<\/request>/.exec(user)?.[1]?.trim() ?? '';

  if (['plant care', '코드 리뷰', '코드에 피드백 줘', '오늘 일기를 편지 초안으로 바꿔 줘', '내일 계획', '응 그대로 해 줘'].includes(requestText)) {
    return { intent: 'answer', reply: user.includes('fixture-feedback') ? 'fixture-private-reply' : '확인했어요.', actions: [] };
  }

  const split = /^하위 (\S+) 이름 바꾸고 (\S+) 끝내고 떼어 내 줘$/.exec(requestText);
  if (split) {
    const id = (title) => new RegExp('\\bid=(\\S+)[^\\n]*title=' + title).exec(user)?.[1] ?? '';
    return { intent: 'apply', reply: '이렇게 바꿀게요.', actions: [commandAction('update_task', id(split[1]), [['title', '주말 ' + split[1]]]),
      commandAction('complete_task', id(split[2])), commandAction('promote_subtask', id(split[1]))] };
  }

  if (requestText === '빨래 널기 추가해 줘') {
    return { intent: 'apply', reply: '추가할게요.', actions: [commandAction('add_task', '', [['title', '빨래 널기']])] };
  }

  if (requestText === '화면 보기 설정을 정리해 줘') {
    const settings = { today_view: 'matrix', today_sort: 'manual', upcoming_view: 'month', new_task_date: 'none',
      quick_add_presets: '오늘 | 내일 | 저녁 7시', focus_mode: 'stopwatch', plan_day_window: '08:30-24:00' };
    return { intent: 'apply', reply: '이렇게 바꿀게요.',
      actions: Object.entries(settings).map(([key, value]) => commandAction('update_setting', '', [['setting_key', key], ['setting_value', value]])) };
  }

  if (requestText === '오늘 스케줄 피드백 지워 줘') {
    return { intent: 'apply', reply: '피드백을 확인해 주세요.',
      actions: [commandAction('set_schedule_feedback', date, [['diary_mode', 'clear']])] };
  }

  if (requestText === '오늘 스케줄 피드백에 오전 산책을 기록해 줘') {
    const state = JSON.parse(/<screen_state>\n([^\n]+)\n<\/screen_state>/.exec(user)[1]);
    const today = state.scheduleFeedback.find(day => day.date === date);
    return { intent: 'apply', reply: '피드백을 확인해 주세요.',
      actions: [commandAction('set_schedule_feedback', today.date, [['diary_content', '오전에 산책했어요.']])] };
  }

  if (requestText.startsWith('기록이랑 루틴 고쳐 줘')) {
    const state = JSON.parse(/<screen_state>\n([^\n]+)\n<\/screen_state>/.exec(user)[1]);
    const link = state.attachment && JSON.parse(state.attachment.excerpt);
    const line = (text) => link.sections.flatMap((section) => section.lines).find((item) => item.text === text).id;
    return { intent: 'apply', reply: '이렇게 고칠게요.', actions: !link ? [commandAction('delete_focus_record', state.focusRecords[0].id, [])] : link.week ? [
      commandAction('edit_skin_routine', line('구름콩 젤'), [['skin_action', 'replace'], ['skin_text', '구름콩 크림']]),
      commandAction('edit_skin_routine', line('다 쓴 통은 바구니로'), [['skin_action', 'add_after'], ['skin_text', '새 통은 두 번째 서랍 맨 앞줄에']]),
      commandAction('edit_skin_routine', line('꽃구름 밤'), [['skin_action', 'remove']]),
      commandAction('edit_skin_routine', 'skin-week', [['skin_action', 'week'], ['skin_day', '3'], ['skin_half', 'morning'], ['skin_routine', 'c']]),
      ...link.sections.filter((section) => section.in.startsWith('운동하는 날 · ')).map((section) =>
        commandAction('edit_skin_routine', section.lines[0].id, [['skin_action', 'replace'], ['skin_text', '순한 폼']])),
    ] : [
      commandAction('edit_workout_routine', 'plan-0-0-0', [['exercise_sets', '12.5x10, 12.5x8'], ['exercise_note', '천천히']]),
      commandAction('add_workout_routine', '', [['title', '저녁별'], ['exercise_lines', '별 앉기 | 80x5, 80x5 | 180\n구름 들기 | x12 | 60 | 가볍게']]),
      commandAction('delete_workout_record', 'log-0', []),
    ] };
  }

  if (requestText === '목록이랑 섹션 순서 바꾸고 복제도 해 줘') {
    const ids = (tag) => (new RegExp('<' + tag + '>\\n([\\s\\S]*?)\\n</' + tag + '>').exec(user)?.[1] ?? '').split('\n')
      .map((row) => /(?:^| \| )id=([^|]*?)(?: \||$)/.exec(row)?.[1]?.trim());
    return { intent: 'apply', reply: '이렇게 바꿀게요.', actions: [
      commandAction('reorder_lists', '', [['ordered_ids', ids('lists').slice(1).join(',')]]),
      commandAction('reorder_sections', '', [['ordered_ids', ids('sections').reverse().join(',')]]),
      commandAction('duplicate_task', firstTask.id),
      commandAction('add_template', '', [['title', '주말 청소'], ['subtask', '창문 닦기'], ['subtask', '이불 빨기']]),
    ] };
  }

  if (requestText === '이번 주 다짐은 그림으로 바꿔 줘') return { intent: 'apply', reply: '이렇게 바꿀게요.', actions: [
    commandAction('set_practice_pledge', '00000000-0000-4000-8010-000000000004', [['pledge_text', '하루에 한 장씩 그리기']])] };
  if (requestText === '다음 주 한 가지 다짐 바꿔 줘') return { intent: 'apply', reply: '이렇게 바꿀게요.', actions: [
    commandAction('set_week_commitment', '', [['commitment', '물도 마시기']])] };
  if (requestText === '오늘 연습이랑 이번 주 다짐 적어 줘' || requestText === '발표는 이뤘고 바다는 지워 줘') {
    const id = '00000000-0000-4000-8010-000000000001';
    return { intent: 'apply', reply: '이렇게 바꿀게요.', actions: requestText.startsWith('발표')
      ? [commandAction('update_wish', 'talk', [['wish_done', 'true']]), commandAction('delete_wish', 'sea')]
      : [commandAction('log_practice', id, [['did', '두 번째 문단까지 말하기'], ['next', '세 번째 문단'], ['duration_minutes', '15'], ['measured', '95']]),
        commandAction('set_practice_pledge', id, [['pledge_text', '발표 첫 이 분을 원고 없이 녹음하기']]),
        commandAction('update_practice', id, [['goal', '영어로 십 분 발표하기'], ['target_date', '2099-05-01']])] };
  }
  if (requestText === '쉬는 시간이랑 루틴 시간, 앱 연결 정리해 줘') {
    const idea = JSON.parse(/"breakIdeas":(\[.*?\])/.exec(user)?.[1] ?? '[]')[0];
    return { intent: 'apply', reply: '이렇게 바꿀게요.', actions: [
      commandAction('add_break_idea', '', [['title', '창밖 보기']]),
      commandAction('delete_break_idea', idea?.id ?? ''),
      commandAction('add_run_length', '', [['duration_minutes', '40']]),
      commandAction('remove_run_length', '', [['duration_minutes', '90']]),
      commandAction('add_rotation', '', [['rotation_name', '언어'], ['rotation_subjects', '단어 외우기|25|com.example.books, 듣기|15']]),
    ] };
  }

  if (requestText === '교차 과목 앱 바꿔 줘') {
    const habit = (name) => new RegExp('(?:^|\\| )id=([^| \\n]+)[^\\n]*' + name, 'm').exec(/<habits>\n([\s\S]*?)\n<\/habits>/.exec(user)?.[1] ?? '')?.[1] ?? '';
    return { intent: 'apply', reply: '이렇게 바꿀게요.', actions: [
      commandAction('update_habit', habit('독서 20분'), [['habit_pomodoro_subjects', '단어, 듣기||com.example.books']]),
      commandAction('update_habit', habit('명상 10분'), [['priority', '1'], ['habit_pomodoro_subjects', '호흡|25|없는 앱, 걷기|25']]),
    ] };
  }

  const runCommand = new Map([['할 일 순서대로 시작', 'start_run_focus'], ['다음 할 일로', 'advance_run_focus'],
    ['순서대로 집중 종료', 'stop_run_focus']]).get(requestText);
  if (runCommand) return { intent: 'apply', reply: requestText, actions: [commandAction(runCommand)] };

  // The note that fits the question is the first one attached, and a new note comes back as a proposal.
  const note = /^자유노트에 써 줘: (.+)$/.exec(requestText);
  if (note) {
    const state = JSON.parse(/<screen_state>\n([^\n]+)\n<\/screen_state>/.exec(user)[1]);
    const found = state.attachment && JSON.parse(state.attachment.excerpt).notes[0].title;
    return { intent: 'apply', reply: found ? `‘${found}’ 글을 읽었어요.` : '새 글을 확인해 주세요.',
      actions: [commandAction('add_free_note', '', [['note_title', '에일리가 적은 글'], ['note_text', note[1] + '\n\n둘째 문단이에요.']])] };
  }

  const writing = /^(?:오늘 )?종이별 돌리기 (메모|팁): (.+)$/.exec(requestText);
  if (writing) {
    const state = JSON.parse(/<screen_state>\n([^\n]+)\n<\/screen_state>/.exec(user)[1]);
    const targets = JSON.parse(state.attachment.excerpt).writing;
    const memo = writing[1] === '메모';
    const target = targets.find(t => t.name === '종이별 돌리기' && (memo ? 'memo' in t : 'tip' in t));
    const fields = [['diary_content', writing[2]]];
    if (memo) fields.push(['date', target.date]);
    return { intent: 'apply', reply: '운동 기록을 확인해 주세요.',
      actions: [commandAction(memo ? 'set_workout_memo' : 'set_workout_tip', target.target_id, fields)] };
  }

  if (requestText === '물 8잔 마시기에 물통 정리 항목 추가해 줘') {
    const habit = habits.find(item => item.name === '물 8잔 마시기');
    return { intent: 'apply', reply: '물통 정리', actions: [commandAction('add_habit_step', habit.id, [['title', '물통 정리']])] };
  }
  if (requestText === '아침 루틴을 지키는 다짐을 제안해 줘') {
    return { intent: 'suggest', reply: '다짐과 첫 할 일을 준비했습니다.', actions: [
      commandAction('add_insight', '', [['insight_kind', 'commitment'],
        ['insight_text', '아침에 시간이 부족해도 루틴을 건너뛰지 않고 오늘 꼭 해야 할 일 하나를 골라서 가장 먼저 시작하겠습니다. 바쁜 날에는 첫 단계만이라도 마치겠습니다.']]),
      commandAction('add_task', '', [['title', '아침에 일어나서 휴대폰을 보기 전에 루틴을 확인하고 오늘 가장 중요한 일 하나를 고르기']]),
    ] };
  }
  if (requestText === '집중 탭을 두 번째로 옮기고 설정 열어 줘') {
    const state = JSON.parse(/<screen_state>\n([^\n]+)\n<\/screen_state>/.exec(user)[1]);
    return {
      intent: 'apply', reply: '집중을 할 일 바로 옆으로 옮기고 탭 설정을 열 준비가 됐습니다.',
      actions: [
        commandAction('reorder_tabs', '', [['ordered_ids', ['focus', ...state.tabOrder.filter(tab => tab !== 'focus')].join(',')]]),
        commandAction('open_screen', 'settings.tabBar'),
      ],
    };
  }
  if (requestText === '25분 집중 타이머 시작해 줘') {
    return { intent: 'apply', reply: '25분 집중 타이머를 준비했습니다.',
      actions: [commandAction('start_focus', '', [['focus_mode', 'timer'], ['duration_minutes', '25']])] };
  }
  if (/목록/.test(requestText) && /삭제|지워|없애/.test(requestText)) {
    const matchedList = lists.find((item) => item.id && item.name && requestText.includes(item.name))
      ?? lists.find((item) => item.id);
    if (matchedList?.id) {
      return {
        intent: 'suggest',
        reply: `#${matchedList.name} 목록을 삭제할 준비를 했습니다. 목록 안의 할 일과 섹션이 함께 삭제되며 되돌릴 수 없습니다.`,
        actions: [commandAction('delete_list', matchedList.id)],
      };
    }
  }

  if (/삭제|지워|없애/.test(requestText)) {
    if (requestText === '보관한 습관 전부 삭제해줘') {
      // As a model might get it wrong: one in use by mistake, one twice, one that does not exist.
      const old = habitRows.filter(row => row.includes('archived=true')).map(row => /^id=([^| ]+)/.exec(row)[1]);
      return { intent: 'suggest', reply: '삭제할 습관을 확인해 주세요.',
        actions: [...old, habits[0].id, old[0], 'made-up'].map(id => commandAction('delete_habit', id)) };
    }
    if (requestText === '습관 36개 삭제해줘') {
      return { intent: 'suggest', reply: '삭제할 습관을 확인해 주세요.',
        actions: habits.slice(0, 36).map(habit => commandAction('delete_habit', habit.id)) };
    }
    const matchedHabit = habits.find((habit) => habit.name && requestText.includes(habit.name))
      ?? (/습관/.test(requestText) ? habits[0] : null);
    if (matchedHabit?.id) {
      return {
        intent: 'suggest',
        reply: `‘${matchedHabit.name}’ 습관을 삭제할 준비를 했습니다. 삭제하면 모든 기록이 함께 사라지며 되돌릴 수 없습니다.`,
        actions: [commandAction('delete_habit', matchedHabit.id)],
      };
    }
  }

  if (/뽀모도로|포모도로/.test(requestText) || /다음 루틴|연결/.test(requestText)) {
    return {
      intent: 'suggest',
      reply: '아침 발성연습(뽀모도로 25/5 2회)과 이어지는 독서 습관을 준비했습니다.',
      actions: [
        commandAction('add_habit', '', [
          ['title', '발성연습'],
          ['habit_cadence', 'daily'],
          ['habit_target', '1'],
          ['habit_time_of_day', 'morning'],
          ['habit_pomodoro', '25/5/2'],
        ]),
        commandAction('add_habit', '', [
          ['title', '독서 20분'],
          ['habit_cadence', 'daily'],
          ['habit_target', '1'],
          ['habit_after', 'new:발성연습'],
          ['habit_minutes', '20'],
        ]),
      ],
    };
  }

  const actions = [
    commandAction('add_task', '', [
      ['title', '치과 예약'],
      ['date', addDays(date, 1)],
      ['time', '15:00'],
      ['duration_minutes', '60'],
      ['priority', '2'],
      ['list', list('개인')],
      ['reminder_minutes', '30'],
    ]),
  ];

  if (firstTask?.id) {
    actions.push(commandAction('update_task', firstTask.id, [
      ['time', '14:00'],
      ['reminder_minutes', '15'],
    ]));
  }

  return {
    intent: 'suggest',
    reply: firstTask?.title
      ? `내일 오후 3시 치과 예약(30분 전 알람)을 추가하고, ‘${firstTask.title}’ 시간을 오후 2시(15분 전 알람)로 변경할 준비를 했습니다.`
      : '내일 오후 3시 치과 예약과 30분 전 알람을 추가할 준비를 했습니다.',
    actions,
  };
}

function diaryPrompts() {
  return {
    prompts: [
      '오늘 하루 중 유독 오래 마음에 머문 순간은 언제였나요?',
      '요즘 자꾸 신경이 쓰이지만 아직 꺼내놓지 못한 고민이 있나요?',
      '내일의 나에게 가장 먼저 건네고 싶은 한 마디는 무엇인가요?',
    ],
  };
}

function mistakeOrganize(user) {
  const rows = (/<week_mistakes>\n([\s\S]*?)\n<\/week_mistakes>/.exec(user)?.[1] ?? '')
    .split('\n')
    .filter((row) => row && row !== '(없음)')
    .map((row) => {
      const id = /(?:^| \| )id=([^|]*?)(?: \||$)/.exec(row)?.[1]?.trim() ?? '';
      const raw = /(?:^| \| )raw=([^|]*?)(?: \||$)/.exec(row)?.[1]?.trim() ?? '';
      return { id, raw };
    })
    .filter((row) => row.id);
  const priorText = /<prior_weeks>\n([\s\S]*?)\n<\/prior_weeks>/.exec(user)?.[1] ?? '';
  const items = rows.map((row, idx) => {
    const isSleep = /수면|늦게|유튜브|쇼츠|폰/.test(row.raw);
    const isTalk = /회의|말|소통|끼어들/.test(row.raw);
    const category = isSleep ? '습관' : isTalk ? '소통' : '집중';
    const repeated = isSleep && /수면|유튜브|폰|취침/.test(priorText);
    return {
      id: row.id,
      raw_part: row.raw,
      order: idx + 1,
      summary: row.raw.endsWith('.') ? row.raw : `${row.raw} — 다음엔 미리 기준을 정해두는 편이 좋습니다.`,
      category,
      repeated,
      repeat_note: repeated ? '지난주에도 늦은 시간 스마트폰 사용으로 취침이 밀렸습니다.' : null,
    };
  });
  return {
    weekly_insight: '이번 주에는 피로가 쌓인 저녁 시간대에 습관과 집중이 흔들리는 흐름이 보였습니다.',
    items,
  };
}

/** Speech with "딴소리" in it is answered with something else, as a model should not. */
function tidySpoken(user) {
  const spoken = /<spoken_entry>\n([\s\S]*)\n<\/spoken_entry>/.exec(user)[1];
  if (spoken.includes('딴소리')) return { text: '오늘 하루도 고생 많으셨어요. 푹 쉬세요.' };
  return { text: spoken.replace(/(^|\s)(음|어|뭐|그러니까)(?=\s)/g, '').trim() + '.' };
}

function mistakeMemoOrganize(user) {
  const existing = (/<existing_memo>\n([\s\S]*?)\n<\/existing_memo>/.exec(user)?.[1] ?? '').trim();
  const planRows = (/<written_plans>\n([\s\S]*?)\n<\/written_plans>/.exec(user)?.[1] ?? '')
    .split('\n')
    .filter((row) => row && row !== '(없음)')
    .map((row) => /plan=([^|]*?)(?: \||$)/.exec(row)?.[1]?.trim() ?? '')
    .filter((plan) => plan && !/^\d+번(과|이랑|와)\s*(같음|동일)|^위와\s*(같음|동일)/.test(plan));
  const merged = [...new Set([
    ...(existing && existing !== '(비어 있음)' ? existing.split('\n').map((l) => l.replace(/^\d+\.\s*/, '').trim()).filter(Boolean) : []),
    ...planRows,
  ])];
  const organized = merged.length > 0
    ? merged.map((line, idx) => `${idx + 1}. ${line}`).join('\n')
    : '1. 기록된 개선 방법을 꾸준히 실천한다.';
  return { organized_memo: organized };
}

/** Validates the request the way the API would, then answers it. `headers` are lower-cased. */
export function handleAnthropic(method, headers, body, log) {
  if (method !== 'POST') return error(405, 'invalid_request_error', 'Method not allowed');
  // SDK 1.x sends the key as `Authorization: Bearer`; older clients use x-api-key. Accept either.
  const key = headers['x-api-key'] ?? (headers.authorization ?? '').replace(/^Bearer /i, '');
  const model = body?.model;
  const betas = (headers['anthropic-beta'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  log?.push({ model, effort: body?.output_config?.effort, format: !!body?.output_config?.format, max_tokens: body?.max_tokens,
    betas, fallbacks: body?.fallbacks ?? null, keys: Object.keys(body ?? {}).sort().join(','), auth: headers['x-api-key'] ? 'x-api-key' : headers.authorization ? 'bearer' : 'none' });

  if (!key) return error(401, 'authentication_error', 'missing API key');
  if (key.includes('wrong')) return error(401, 'authentication_error', 'invalid x-api-key');
  if (key.includes('nocredit')) return error(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.');
  if (key.includes('busy')) return error(529, 'overloaded_error', 'Overloaded');
  if (key.includes('nofallback') && body?.fallbacks !== undefined) {
    return error(400, 'invalid_request_error', `Unexpected value(s) \`${betas.join(',')}\` for the \`anthropic-beta\` header.`);
  }
  if (!['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'].includes(model)) return error(404, 'not_found_error', 'model: ' + model);
  for (const banned of ['temperature', 'top_p', 'top_k']) if (banned in body) return error(400, 'invalid_request_error', banned + ' is not supported');
  if (body.tool_choice && ['any', 'tool'].includes(body.tool_choice.type)) return error(400, 'invalid_request_error', 'tool_choice: type "tool" and "any" are not supported for this model.');
  if (body.thinking && body.thinking.type !== 'adaptive') return error(400, 'invalid_request_error', 'thinking.type must be adaptive');
  if (body.messages?.at(-1)?.role !== 'user') return error(400, 'invalid_request_error', 'prefill is not supported');
  if (body.fallbacks !== undefined) {
    if (model === 'claude-haiku-5-5') return error(400, 'invalid_request_error', 'fallbacks: not supported for this model');
    if (!betas.includes('server-side-fallback-2026-07-01')) return error(400, 'invalid_request_error', 'fallbacks: Extra inputs are not permitted');
  }

  const user = typeof body.messages[0].content === 'string' ? body.messages[0].content
    : body.messages[0].content.map((block) => block.text ?? '').join('');
  const properties = body.output_config?.format?.schema?.properties ?? {};
  let reply;
  if ('tasks' in properties) reply = organize(user);
  else if ('blocks' in properties) reply = plan(user);
  else if ('steps' in properties) reply = breakdown(user);
  else if ('headline' in properties) reply = review(user);
  else if ('actions' in properties) reply = command(user);
  else if ('prompts' in properties) reply = diaryPrompts();
  else if ('weekly_insight' in properties) reply = mistakeOrganize(user);
  else if ('organized_memo' in properties) reply = mistakeMemoOrganize(user);
  else if ('text' in properties) reply = tidySpoken(user);
  else reply = null; // the connection check: plain text

  const text = reply ? JSON.stringify(reply) : 'OK';
  const input = Math.round((JSON.stringify(body.system ?? '').length + user.length) / 1.6) + 12;
  return {
    status: 200,
    json: {
      id: 'msg_preview_' + Math.random().toString(36).slice(2, 10), type: 'message', role: 'assistant', model,
      content: [{ type: 'thinking', thinking: '', signature: 'preview' }, { type: 'text', text }],
      stop_reason: 'end_turn', stop_sequence: null, stop_details: null,
      usage: { input_tokens: input, output_tokens: Math.round(text.length / 1.4) + 380, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  };
}
