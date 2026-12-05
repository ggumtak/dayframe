import { router } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Icon, IconButton, type IconName, safeBack, SectionCard, Txt } from '@/components/ui';
import {
  askChat,
  type ChatMessageStatus,
  type ChatRoom,
  createChatRoom,
  DEFAULT_ROOM_TITLE,
  getActiveRoom,
  switchChatRoom,
} from '@/features/ai/askChat';
import {
  getAskRoomRuntime,
  useAskGlobalSummary,
  useAskRoomRuntime,
} from '@/features/ai/askRuntime';
import { AiScreen } from '@/features/ai/components';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { AI_ROUTES } from '@/features/ai/routes';
import { useAiChannelStatus } from '@/features/ai/useAiRequest';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useScreenFocused } from '@/features/keyboard';
import { haptic } from '@/lib/haptics';
import { fontFamily, radius, space, useTheme } from '@/theme';

type ToolChannel = 'organize' | 'plan' | 'breakdown' | 'review';

const TOOLS: readonly { icon: IconName; name: string; tag: string; route: string; channel: ToolChannel }[] = [
  { icon: 'edit-3', name: '메모 정리', tag: '메모 → 할 일', route: AI_ROUTES.organize, channel: 'organize' },
  { icon: 'clock', name: 'AI 하루 계획', tag: '시간 배치', route: AI_ROUTES.plan, channel: 'plan' },
  { icon: 'layers', name: '큰 일 쪼개기', tag: '단계 나누기', route: AI_ROUTES.breakdown, channel: 'breakdown' },
  { icon: 'bar-chart-2', name: '주간 돌아보기', tag: '7일 요약', route: AI_ROUTES.review, channel: 'review' },
];

const SHORTCUT_ROUTES = [AI_ROUTES.ask, ...TOOLS.map((tool) => tool.route)] as const;

const ROOM_STATUS_LABEL: Record<ChatMessageStatus, string> = {
  applied: '적용됨',
  pending: '대기 중',
  undone: '취소됨',
};

let hubSubmitSeq = 0;

function collapsePreview(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function lastAssistantStatus(room: ChatRoom): ChatMessageStatus | null {
  for (let i = room.messages.length - 1; i >= 0; i -= 1) {
    const msg = room.messages[i];
    if (msg.role === 'assistant' && msg.status) return msg.status;
  }
  return null;
}

/** Isolated quick-prompt input so typing never re-renders the hub's room cards or tool list. */
const HubPromptBar = memo(function HubPromptBar() {
  const { colors } = useTheme();
  const [prompt, setPrompt] = useState('');

  const submitPrompt = useCallback(() => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      router.push(AI_ROUTES.ask);
      return;
    }
    setPrompt('');
    hubSubmitSeq += 1;
    router.push(`${AI_ROUTES.ask}?prompt=${encodeURIComponent(trimmed)}&submit=1&req=${hubSubmitSeq}` as never);
  }, [prompt]);

  return (
    <View style={[styles.promptBar, { backgroundColor: colors.surfaceMuted }]}>
      <AiIcon size={18} color={colors.accentText} />
      <TextInput
        value={prompt}
        onChangeText={setPrompt}
        placeholder="무엇을 도와드릴까요?"
        placeholderTextColor={colors.textFaint}
        accessibilityLabel="무엇을 도와드릴까요?"
        returnKeyType="send"
        onSubmitEditing={submitPrompt}
        style={[styles.promptInput, { color: colors.text, fontFamily }]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="자유 부탁"
        onPress={submitPrompt}
        style={({ pressed }) => [
          styles.sendBtn,
          { backgroundColor: colors.accent, opacity: pressed ? 0.85 : 1 },
        ]}>
        <Icon name="arrow-up" size={16} color={colors.onAccent} />
      </Pressable>
    </View>
  );
});

/** One tool: its icon, name, and quiet right-side tag (or live background progress), a hairline under it. */
const ToolRow = memo(function ToolRow({
  icon,
  name,
  tag,
  running,
  onPress,
}: {
  icon: IconName;
  name: string;
  tag: string;
  running: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint={running ? '진행 중' : tag}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <Icon name={icon} size={18} color={running ? colors.accentText : colors.textMuted} />
      <Txt variant="body" numberOfLines={1} style={{ flex: 1 }}>{name}</Txt>
      {running ? (
        <View style={styles.runningBadge}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Txt variant="small" tone="accent" numberOfLines={1}>진행 중…</Txt>
        </View>
      ) : (
        <Txt variant="small" tone="faint" numberOfLines={1}>{tag}</Txt>
      )}
      <Icon name="chevron-right" size={16} color={colors.textFaint} />
    </Pressable>
  );
});

/** One room entry inside the AI Hub's 자유 부탁 채팅방 card. */
const ChatRoomEntry = memo(function ChatRoomEntry({
  room,
  isActive,
  isLast,
  isRunning,
  pendingDraftCount,
  pendingPrompt,
  onOpen,
}: {
  room: ChatRoom;
  isActive: boolean;
  isLast: boolean;
  isRunning: boolean;
  pendingDraftCount: number;
  pendingPrompt: string;
  onOpen: (roomId: string) => void;
}) {
  const { colors } = useTheme();
  const title = room.messages.length === 0 && room.title === DEFAULT_ROOM_TITLE ? '채팅방 열기' : room.title;
  const lastMsg = room.messages.at(-1);
  const status = lastAssistantStatus(room);

  let statusText: string | null = null;
  let statusTone: 'accent' | 'muted' | 'faint' = 'faint';
  if (isRunning) {
    statusText = '응답 작성 중…';
    statusTone = 'accent';
  } else if (pendingDraftCount > 0) {
    statusText = `적용 대기 ${pendingDraftCount}개`;
    statusTone = 'accent';
  } else if (status) {
    statusText = ROOM_STATUS_LABEL[status];
    statusTone = status === 'applied' ? 'accent' : status === 'pending' ? 'muted' : 'faint';
  } else if (room.messages.length > 0) {
    statusText = `메시지 ${room.messages.length}개`;
    statusTone = 'faint';
  }

  const preview = isRunning
    ? (pendingPrompt ? collapsePreview(pendingPrompt) : '답변을 준비하고 있어요')
    : lastMsg
      ? collapsePreview(lastMsg.text)
      : '이전 요청과 적용 결과를 확인할 수 있어요';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title === '채팅방 열기' ? '자유 부탁 채팅방 열기' : `${title} 채팅방 열기`}
      onPress={() => onOpen(room.id)}
      style={({ pressed }) => [
        styles.roomRow,
        !isLast && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
        pressed && { backgroundColor: colors.surfaceMuted },
      ]}>
      <View style={styles.roomIcon}>
        {isRunning ? (
          <ActivityIndicator size="small" color={colors.accent} />
        ) : pendingDraftCount > 0 ? (
          <Icon name="alert-circle" size={17} color={colors.accentText} />
        ) : (
          <Icon name="message-circle" size={17} color={isActive ? colors.accentText : colors.textMuted} />
        )}
      </View>
      <View style={styles.roomText}>
        <View style={styles.roomTitleLine}>
          <Txt variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
            {title}
          </Txt>
          {statusText ? (
            <Txt variant="caption" tone={statusTone} numberOfLines={1}>
              {statusText}
            </Txt>
          ) : null}
        </View>
        <Txt variant="small" tone="muted" numberOfLines={1}>
          {preview}
        </Txt>
      </View>
      <Icon name="chevron-right" size={16} color={colors.textFaint} />
    </Pressable>
  );
});

/** AI 비서: quick prompt bar, direct access to 자유 부탁 chat rooms with live status, and one line per tool. */
export default function AssistantHub() {
  const { colors } = useTheme();
  const isFocused = useScreenFocused();
  const { ready, hasKey } = useAiKeyStatus();

  const chatState = askChat.useValue();
  const activeRoom = getActiveRoom(chatState);
  const askSummary = useAskGlobalSummary();
  const activeRuntime = useAskRoomRuntime(activeRoom.id);

  const organizeStatus = useAiChannelStatus('organize');
  const planStatus = useAiChannelStatus('plan');
  const breakdownStatus = useAiChannelStatus('breakdown');
  const reviewStatus = useAiChannelStatus('review');

  const toolStatusByChannel: Record<ToolChannel, boolean> = {
    organize: organizeStatus === 'loading',
    plan: planStatus === 'loading',
    breakdown: breakdownStatus === 'loading',
    review: reviewStatus === 'loading',
  };

  const recentRooms = useMemo(() => {
    const rooms = chatState.rooms;
    const hasActivity = rooms.length > 1
      || rooms.some((room) => room.messages.length > 0)
      || askSummary.activeCount > 0
      || askSummary.pendingDraftCount > 0;
    if (!hasActivity) return [activeRoom];

    const top = rooms.slice(0, 3);
    if (!top.some((room) => room.id === activeRoom.id)) {
      return [activeRoom, ...top.slice(0, 2)];
    }
    return top;
  }, [chatState.rooms, activeRoom, askSummary.activeCount, askSummary.pendingDraftCount]);

  const openRoom = useCallback((targetRoomId: string) => {
    haptic.tap();
    switchChatRoom(targetRoomId);
    router.push(AI_ROUTES.ask);
  }, []);

  const startNewRoom = useCallback(() => {
    haptic.tap();
    createChatRoom();
    router.push(AI_ROUTES.ask);
  }, []);

  useKeyHandler(
    (event) => {
      if (event.editing) return false;
      if (!event.ctrl && !event.alt && !event.meta && !event.shift && ['1', '2', '3', '4', '5'].includes(event.key)) {
        const route = SHORTCUT_ROUTES[Number(event.key) - 1];
        if (route) {
          if (!event.repeat) router.push(route as never);
          return true;
        }
      }
      if (matchesCombo(event, 'escape') || matchesCombo(event, 'backspace')) {
        if (!event.repeat) safeBack();
        return true;
      }
      return false;
    },
    { priority: KEY_PRIORITY.screen, enabled: isFocused },
  );

  return (
    <AiScreen
      title="AI 비서"
      right={<IconButton name="settings" label="AI 비서 설정" onPress={() => router.push(AI_ROUTES.key)} color={colors.textMuted} />}>
      {!ready ? (
        <View accessible={false} style={[styles.promptBar, { backgroundColor: colors.surfaceMuted, opacity: 0.5 }]} />
      ) : !hasKey ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="먼저 키를 저장해 주세요"
            accessibilityHint="Anthropic API 키 필요"
            onPress={() => router.push(AI_ROUTES.key)}
            style={({ pressed }) => [styles.row, { borderBottomColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }]}>
            <Icon name="key" size={18} color={colors.accentText} />
            <Txt variant="body" tone="accent" style={{ flex: 1 }}>먼저 키를 저장해 주세요</Txt>
            <Icon name="chevron-right" size={16} color={colors.textFaint} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="자유 부탁"
            onPress={() => router.push(AI_ROUTES.ask)}
            style={({ pressed }) => [styles.row, { borderBottomColor: colors.border }, pressed && { backgroundColor: colors.surfaceMuted }]}>
            <AiIcon size={18} color={colors.textMuted} />
            <Txt variant="body" style={{ flex: 1 }}>자유 부탁</Txt>
            <Icon name="chevron-right" size={16} color={colors.textFaint} />
          </Pressable>
        </>
      ) : (
        <>
          <HubPromptBar />

          <SectionCard
            flush
            title="자유 부탁 채팅방"
            count={chatState.rooms.length > 1 ? chatState.rooms.length : undefined}
            action={(
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="새 대화"
                hitSlop={8}
                onPress={startNewRoom}
                style={({ pressed }) => [styles.newRoomBtn, pressed && { opacity: 0.65 }]}>
                <Icon name="plus" size={14} color={colors.accentText} />
                <Txt variant="smallStrong" tone="accent">새 대화</Txt>
              </Pressable>
            )}>
            {recentRooms.map((room, index) => {
              const roomState = room.id === activeRoom.id ? activeRuntime : getAskRoomRuntime(room.id);
              const isRunning = roomState.status === 'loading' || askSummary.runningRoomIds.includes(room.id);
              const pendingDraftCount = roomState.drafts?.length ?? 0;
              const isLastRow = index === recentRooms.length - 1 && chatState.rooms.length <= 3;
              return (
                <ChatRoomEntry
                  key={room.id}
                  room={room}
                  isActive={room.id === activeRoom.id}
                  isLast={isLastRow}
                  isRunning={isRunning}
                  pendingDraftCount={pendingDraftCount}
                  pendingPrompt={roomState.pendingPrompt}
                  onOpen={openRoom} />
              );
            })}
            {chatState.rooms.length > 3 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`전체 대화 ${chatState.rooms.length}개 보기`}
                onPress={() => router.push(AI_ROUTES.ask)}
                style={({ pressed }) => [styles.moreRoomsRow, pressed && { backgroundColor: colors.surfaceMuted }]}>
                <Txt variant="small" tone="accent">전체 대화 보기 ({chatState.rooms.length}개)</Txt>
                <Icon name="chevron-right" size={14} color={colors.accentText} />
              </Pressable>
            ) : null}
          </SectionCard>
        </>
      )}

      <View>
        {TOOLS.map((tool) => (
          <ToolRow
            key={tool.route}
            icon={tool.icon}
            name={tool.name}
            tag={tool.tag}
            running={toolStatusByChannel[tool.channel]}
            onPress={() => router.push(tool.route as never)}
          />
        ))}
      </View>
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  runningBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  promptBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderRadius: radius.lg,
    paddingLeft: space.md,
    paddingRight: 6,
    paddingVertical: 6,
    minHeight: 52,
  },
  promptInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 6,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newRoomBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingVertical: 4,
    paddingHorizontal: 4,
  },
  roomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: 58,
  },
  roomIcon: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roomText: {
    flex: 1,
    gap: 2,
    minWidth: 0,
  },
  roomTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  moreRoomsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: space.sm,
    minHeight: 40,
  },
});
