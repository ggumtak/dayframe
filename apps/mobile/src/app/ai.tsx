import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, Share, View } from 'react-native';

import { useSession } from '@/data/session';
import { claimedAccountId, queryClient } from '@/data/client';
import { keys } from '@/data/keys';
import { recoveryAction } from '@/features/sync/mcpRecovery';
import { personalWorkoutAccess } from '@/features/workout/program/copy';
import { accountRpc, refreshAccount, useRecovery } from '@/features/sync/assistantSave';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Card, Header, IconButton, Loading, Row, safeBack, Screen, Sheet, Txt } from '@/components/ui';
import { MAX_CONNECTIONS, useConnections, useCreateConnection, useRemoveConnection } from '@/data/connections';
import { useScreenContext } from '@/features/keyboard';
import type { TimeFormat } from '@/features/settings/prefs';
import { usePersonalPrefs } from '@/features/settings/prefsStore';
import { showCopied } from '@/lib/copiedToast';
import { deviceTimeZone, formatTime, Temporal } from '@/lib/dates';
import type { McpConnection, NewMcpConnection } from '@/lib/shared';
import { showToast } from '@/lib/toast';
import { radius, space, useTheme } from '@/theme';

const assistants = ['Claude', 'ChatGPT', '다른 AI'];

const guides: { name: string; steps: string[] }[] = [
  {
    name: 'Claude',
    steps: [
      'claude.ai → 설정 → 커넥터',
      '커스텀 커넥터 추가 · 이름 Dayframe · 주소 붙여넣기 · 로그인 없음',
      '“오늘 할 일 보여줘”로 연결 확인',
    ],
  },
  {
    name: 'ChatGPT',
    steps: [
      'chatgpt.com → 설정 → 앱 및 커넥터 → 개발자 모드 켜기',
      '만들기 · 이름 Dayframe · MCP URL 붙여넣기 · 인증 없음',
      'Dayframe 선택 후 “오늘 할 일 보여줘”로 확인',
    ],
  },
];

function formatMoment(iso: string, timeFormat: TimeFormat): string {
  const moment = Temporal.Instant.from(iso).toZonedDateTimeISO(deviceTimeZone());
  return moment.month + '월 ' + moment.day + '일 ' + formatTime(moment.hour * 60 + moment.minute, timeFormat);
}

// The address is long and one wrong character makes the AI look for a sign-in page, so it is only ever
// copied or shared, never retyped.
async function copyAddress(url: string) {
  try {
    await Clipboard.setStringAsync(url);
    showCopied('연결 주소를 복사했어요.');
  } catch {
    showToast('복사하지 못했어요. 주소를 길게 눌러 직접 복사해 주세요.', { tone: 'error' });
  }
}

async function shareAddress(url: string) {
  try {
    await Share.share({ message: url });
  } catch {
    showToast('공유 창을 열지 못했어요. 주소를 길게 눌러 직접 복사해 주세요.', { tone: 'error' });
  }
}

function PersonalAccess({ id }: { id: string }) {
  const owner = useSession().account?.id;
  const [enabled, setEnabled] = useState<boolean>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    const read = new AbortController();
    request.current = read;
    if (owner) void accountRpc<boolean>(owner, 'dayframe_personal_access', { connection_id: id }, read.signal)
      .then(value => { if (!read.signal.aborted && typeof value === 'boolean') setEnabled(value); }).catch(() => {});
    return () => { request.current?.abort(); request.current = null; };
  }, [owner, id]);

  function change(next?: boolean) {
    if (!owner || busy) return;
    setBusy(true);
    request.current?.abort();
    const save = new AbortController();
    request.current = save;
    void accountRpc<boolean>(owner, 'dayframe_personal_access', { connection_id: id, enabled: next }, save.signal)
      .then(value => {
        if (save.signal.aborted) return;
        if (typeof value !== 'boolean') throw new Error('Access unknown');
        setEnabled(value);
      }).catch(() => {
        if (save.signal.aborted) return;
        setEnabled(undefined);
        showToast('개인 기록 권한을 확인하지 못했어요.', { tone: 'error' });
      }).finally(() => { if (!save.signal.aborted) setBusy(false); });
  }

  return <>
    <Button kind="secondary" disabled={busy}
      label={enabled === undefined ? '개인 기록 권한 확인' : enabled ? '개인 기록 공유 중 · 끄기' : '개인 기록 공유 설정'}
      onPress={() => enabled === false ? setConfirm(true) : change(enabled ? false : undefined)} />
    <ConfirmSheet visible={confirm} title="이 연결에 개인 기록을 공유할까요?"
      message={personalWorkoutAccess}
      confirmKind="primary" confirmLabel="공유" icon="book-open" onClose={() => setConfirm(false)} onConfirm={() => change(true)} />
  </>;
}

function McpRecovery({ owner }: { owner: string }) {
  const moved = useRecovery(owner, 'dayframe-overdue-previous-v1');
  const cleared = useRecovery(owner, 'dayframe-cleared-previous-v1');
  const tasks = useMemo(() => recoveryAction('overdue', moved), [moved]);
  const entry = useMemo(() => recoveryAction('cleared', cleared), [cleared]);
  const [choice, choose] = useState<ReturnType<typeof recoveryAction>>();
  const [busy, setBusy] = useState(false);
  if (!tasks && !entry && !choice) return null;

  async function restore() {
    if (busy || !choice || claimedAccountId() !== owner) return;
    if (queryClient.isMutating({ mutationKey: ['write'] })) {
      showToast('아직 보내지 않은 변경 내용이 있어요. 동기화한 뒤 다시 시도해 주세요.', { tone: 'error' });
      return;
    }
    const { operation, expected, habit } = choice;
    setBusy(true);
    try {
      const count = await accountRpc<number>(owner, 'dayframe_mcp_change', { operation, expected });
      if (claimedAccountId() !== owner) return;
      if (!Number.isSafeInteger(count) || count < 1) throw new Error('Unknown result');
      for (const queryKey of habit ? [keys.habitLogs(habit), keys.habitStats(habit)] : [keys.tasks]) {
        void queryClient.invalidateQueries({ queryKey });
      }
      showToast('이전 상태로 되돌렸어요.', { why: 'unseen' });
    } catch {
      if (claimedAccountId() === owner) showToast('복원됐는지 확인하지 못했어요. 이후 바뀐 내용은 덮어쓰지 않아요. 동기화 후 확인해 주세요.', { tone: 'error' });
    } finally {
      if (claimedAccountId() === owner) await refreshAccount(owner).catch(() => {});
      setBusy(false);
    }
  }

  return <Card style={{ gap: space.sm }}>
    <Txt variant="bodyStrong">외부 AI 변경 되돌리기</Txt>
    <Txt variant="small" tone="muted">지난 할 일 옮기기와 습관 기록 삭제를 각각 마지막 한 번까지 되돌릴 수 있어요.</Txt>
    {[tasks, entry].map(item => item && <Button key={item.operation} label={item.label}
      kind="secondary" disabled={busy} onPress={() => choose(item)} />)}
    <ConfirmSheet visible={!!choice} title="이전 상태로 되돌릴까요?"
      message={choice?.label + '\n이후 할 일이 바뀌었거나 새 습관 기록이 있으면 복원하지 않아요.'}
      confirmKind="primary" confirmLabel="되돌리기" icon="rotate-ccw" onClose={() => choose(undefined)} onConfirm={() => void restore()} />
  </Card>;
}

export default function AiConnections() {
  const owner = useSession().account?.id;
  const { colors } = useTheme();
  const { timeFormat } = usePersonalPrefs();
  const { data: connections, isPending, isError, refetch } = useConnections();
  const create = useCreateConnection();
  const remove = useRemoveConnection();
  const [choosing, setChoosing] = useState(false);
  const [fresh, setFresh] = useState<NewMcpConnection | null>(null);
  const [removing, setRemoving] = useState<McpConnection | null>(null);
  const full = (connections?.length ?? 0) >= MAX_CONNECTIONS;
  useScreenContext('settings');

  return (
    <Screen>
      <Header title="외부 AI 연결" wrapTitle left={<IconButton name="arrow-left" label="뒤로" onPress={safeBack} />} />
      <ScrollView contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxl * 2 }}>
        <Txt variant="small" tone="muted">연결 주소로 할 일·습관·하루 유형·피부와 운동 루틴을 관리하고 집중 기록을 볼 수 있어요.</Txt>

        {fresh ? (
          <Card style={{ gap: space.md }}>
            <View style={{ gap: 2 }}>
              <Txt variant="bodyStrong">{fresh.label} 연결 주소</Txt>
              <Txt variant="small" tone="muted">지금 한 번만 표시돼요. 외부에 공유하지 마세요.</Txt>
            </View>
            <View style={{ backgroundColor: colors.surfaceMuted, borderRadius: radius.sm, padding: space.md }}>
              <Txt variant="small" selectable accessibilityLabel="연결 주소">{fresh.url}</Txt>
            </View>
            <Button label="연결 주소 복사" icon="copy" onPress={() => void copyAddress(fresh.url)} />
            {Platform.OS !== 'web' ? (
              <Button label="컴퓨터로 공유" kind="secondary" icon="share-2" onPress={() => void shareAddress(fresh.url)} />
            ) : null}
            <Button label="등록 완료" kind="secondary" onPress={() => setFresh(null)} />
          </Card>
        ) : (
          <View style={{ gap: space.sm }}>
            <Button
              label="새 연결 주소 만들기" icon="plus" loading={create.isPending} disabled={full || isPending}
              onPress={() => setChoosing(true)} />
            {full ? <Txt variant="small" tone="muted">최대 {MAX_CONNECTIONS}개까지 연결할 수 있어요.</Txt> : null}
          </View>
        )}

        {owner ? <McpRecovery key={owner} owner={owner} /> : null}
        <View style={{ gap: space.sm }}>
          <Txt variant="section" tone="muted">연결된 AI</Txt>
          {isPending ? <Loading /> : isError && !connections ? (
            <Card style={{ gap: space.md }}>
              <Txt tone="muted">연결 목록을 불러오지 못했어요.</Txt>
              <Button label="다시 시도" kind="secondary" onPress={() => void refetch()} />
            </Card>
          ) : connections?.length ? (
            <Card style={{ gap: space.md }}>
              {connections.map((connection) => (
                <View key={connection.id} style={{ gap: space.sm }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Txt variant="bodyStrong" numberOfLines={1}>{connection.label}</Txt>
                    <Txt variant="small" tone="muted">
                      {connection.last_used_at ? '마지막 사용 ' + formatMoment(connection.last_used_at, timeFormat) : '사용 기록 없음'}
                      {' · 등록 ' + formatMoment(connection.created_at, timeFormat)}
                    </Txt>
                  </View>
                  <Button label="해제" kind="danger" style={{ minHeight: 36, paddingHorizontal: space.md }} onPress={() => setRemoving(connection)} />
                </View>
                <PersonalAccess id={connection.id} />
                </View>
              ))}
            </Card>
          ) : (
            <Card><Txt tone="muted">아직 연결된 AI가 없어요.</Txt></Card>
          )}
        </View>

        <View style={{ gap: space.sm }}>
          <Txt variant="section" tone="muted">등록 방법</Txt>
          {guides.map((guide) => (
            <Card key={guide.name} style={{ gap: space.sm }}>
              <Txt variant="bodyStrong">{guide.name}</Txt>
              {guide.steps.map((step, index) => (
                <View key={step} style={{ flexDirection: 'row', gap: space.sm }}>
                  <Txt variant="small" tone="faint">{index + 1}</Txt>
                  <Txt variant="small" tone="muted" style={{ flex: 1 }}>{step}</Txt>
                </View>
              ))}
            </Card>
          ))}
        </View>
      </ScrollView>

      <Sheet visible={choosing} onClose={() => setChoosing(false)} title="어느 AI에 연결할까요?">
        {assistants.map((label) => (
          <Row
            key={label} icon="link" label={label}
            onPress={() => {
              setChoosing(false);
              create.mutate(label, { onSuccess: setFresh });
            }} />
        ))}
      </Sheet>

      <ConfirmSheet
        visible={!!removing}
        title={(removing?.label ?? '') + ' 연결을 해제할까요?'}
        message="연결을 해제하면 이 주소는 사용할 수 없어요."
        confirmLabel="해제"
        onConfirm={() => {
          if (removing) remove.mutate(removing.id);
          if (removing && fresh?.id === removing.id) setFresh(null);
        }}
        onClose={() => setRemoving(null)}
      />
    </Screen>
  );
}
