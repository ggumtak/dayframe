import { router } from 'expo-router';
import { memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, TextInput, type TextInputInstance, useWindowDimensions, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { Card, Chip, Icon, IconButton, type IconName, safeBack, SectionCard, Txt } from '@/components/ui';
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
import { appGuide, screenTitle, type ScreenOrigin } from '@/features/ai/appGuide';
import { assistantSource, useAssistantSource } from '@/features/ai/assistantSource';
import { ScreenFinder } from '@/features/ai/ScreenFinder';
import { useTabBarConfig } from '@/features/settings/tabBarStore';
import { AiScreen } from '@/features/ai/components';
import { useAiKeyStatus } from '@/features/ai/keyStore';
import { AI_ROUTES } from '@/features/ai/routes';
import { useAiChannelStatus } from '@/features/ai/useAiRequest';
import { KEY_PRIORITY, matchesCombo, useKeyHandler, useScreenFocused, useSubmitShortcut } from '@/features/keyboard';
import { VoiceButton, VoiceStrip } from '@/features/voice/VoiceInput';
import { stillListening, useVoice, useVoiceBusy, useVoiceState, voice } from '@/features/voice/useVoice';
import { VOICE_IDLE, type VoiceTarget } from '@/features/voice/voice';
import { haptic } from '@/lib/haptics';
import { fontFamily, radius, space, useTheme } from '@/theme';

type ToolChannel = 'organize' | 'plan' | 'breakdown' | 'review';

const TOOLS: readonly { icon: IconName; name: string; tag: string; route: string; channel: ToolChannel }[] = [
  { icon: 'edit-3', name: '메모 정리', tag: '메모 → 할 일', route: AI_ROUTES.organize, channel: 'organize' },
  { icon: 'clock', name: 'AI 하루 계획', tag: '빈 시간에 넣기', route: AI_ROUTES.plan, channel: 'plan' },
  { icon: 'layers', name: '큰 일 쪼개기', tag: '단계 나누기', route: AI_ROUTES.breakdown, channel: 'breakdown' },
  { icon: 'bar-chart-2', name: '주간 돌아보기', tag: '7일 요약', route: AI_ROUTES.review, channel: 'review' },
];

const SHORTCUT_ROUTES = [AI_ROUTES.ask, ...TOOLS.map((tool) => tool.route)] as const;

const ROOM_STATUS_LABEL: Record<ChatMessageStatus, string> = {
  applied: '적용됨',
  pending: '이전 제안',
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

function contextExample(source: ScreenOrigin): [string, string] {
  if (source.taskIds?.length) return ['선택한 일 바꾸기', '선택한 할 일을 내일로 옮겨 줘'];
  if (source.habitIds?.length) return ['습관 수정', '선택한 습관의 알림을 오전 8시로 바꿔 줘'];
  switch (source.screen) {
    case 'diary': return ['일기 쓰기', (source.date ?? '오늘') + ' 관찰일기에 이어서 적어 줘. '];
    case 'focus': return ['목표 바꾸기', '하루 집중 목표를 90분으로 바꿔 줘'];
    case 'habits': return ['습관 추가', '저녁에 산책 20분 습관을 추가해 줘'];
    case 'inbox': return ['목록 정리', '지금 보고 있던 목록에서 급한 일부터 정리해 줘'];
    case 'upcoming': return ['일정 확인', '보고 있던 기간의 일정을 요약해 줘'];
    default: return ['하루 정리', (source.date ?? '오늘') + ' 남은 일과 습관을 추천 순서대로 정리해 줘'];
  }
}

const HubPromptBar = memo(function HubPromptBar({ source, busy, input, textRef, speech }: {
  source: ScreenOrigin; busy: boolean; input: RefObject<TextInputInstance | null>; textRef: RefObject<string>; speech: VoiceTarget;
}) {
  const { colors } = useTheme();
  const [prompt, setPrompt] = useState('');
  useEffect(() => { textRef.current = prompt; }, [prompt, textRef]);
  const speaking = useVoiceBusy(speech);

  const submitPrompt = useCallback(() => {
    if (stillListening()) return;
    voice?.drop(speech);
    const trimmed = prompt.trim();
    if (!trimmed) {
      router.push(AI_ROUTES.ask);
      return;
    }
    if (busy) createChatRoom();
    setPrompt('');
    hubSubmitSeq += 1;
    router.push(`${AI_ROUTES.ask}?prompt=${encodeURIComponent(trimmed)}&submit=1&req=${hubSubmitSeq}` as never);
  }, [prompt, busy, speech]);
  useSubmitShortcut(submitPrompt, { canSubmit: !!prompt.trim() && !speaking });

  const [label, example] = contextExample(source);
  return (
    <>
      <View style={[styles.promptBar, { backgroundColor: colors.surfaceMuted }]}>
        <TextInput
          ref={input}
          value={prompt}
          onChangeText={(next) => { if (!voice?.typed(speech, next)) setPrompt(next); }}
          placeholder={busy ? '새 대화로 요청하기' : '무엇을 도와드릴까요?'}
          multiline submitBehavior="submit"
          placeholderTextColor={colors.textFaint}
          accessibilityLabel="무엇을 도와드릴까요?"
          returnKeyType="send"
          onSubmitEditing={submitPrompt}
          style={[styles.promptInput, { color: colors.text, fontFamily }]}
        />
        <VoiceButton target={speech} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="자유 대화"
          disabled={speaking}
          onPress={submitPrompt}
          style={({ pressed }) => [
            styles.sendBtn,
            { backgroundColor: colors.accent, opacity: speaking ? 0.45 : pressed ? 0.85 : 1 },
          ]}>
          <Icon name={prompt.trim() ? 'arrow-up' : 'message-circle'} size={19} color={colors.onAccent} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
        <Chip label="화면 안내" onPress={() => setPrompt('방금 보던 화면에서 무엇을 어디서 할 수 있어?')} />
        <Chip label={label} onPress={() => setPrompt(example)} />
        <Chip label="집중 시작" onPress={() => setPrompt('25분 집중 타이머 시작해 줘')} />
      </View>
    </>
  );
});

const ToolRow = memo(function ToolRow({
  icon,
  name,
  tag,
  running,
  needsKey,
  onPress,
}: {
  icon: IconName;
  name: string;
  tag: string;
  running: boolean;
  needsKey: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint={running ? '진행 중' : needsKey ? tag + ', AI 연결 키 필요' : tag}
      onPress={onPress}
      style={({ pressed }) => [styles.tool, { borderColor: colors.border, backgroundColor: pressed ? colors.surfaceMuted : colors.surface }]}>
      <View style={styles.roomTitleLine}>
        <Icon name={icon} size={19} color={colors.accentText} />
        <Icon name="arrow-up-right" size={14} color={colors.textFaint} />
      </View>
      <Txt variant="bodyStrong">{name}</Txt>
      {running ? (
        <View style={styles.runningBadge}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Txt variant="small" tone="accent" numberOfLines={1}>진행 중…</Txt>
        </View>
      ) : (
        <Txt variant="small" tone="muted">{tag}</Txt>
      )}
      {needsKey ? (
        <View style={styles.runningBadge}>
          <Icon name="key" size={13} color={colors.textMuted} />
          <Txt variant="small" tone="muted">AI 연결 키 필요</Txt>
        </View>
      ) : null}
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
  const title = room.messages.length === 0 && room.title === DEFAULT_ROOM_TITLE ? '대화 시작하기' : room.title;
  const lastMsg = room.messages.at(-1);
  const status = lastAssistantStatus(room);

  let statusText: string | null = null;
  let statusTone: 'accent' | 'muted' | 'faint' = 'faint';
  if (isRunning) {
    statusText = '답변 작성 중…';
    statusTone = 'accent';
  } else if (pendingDraftCount > 0) {
    statusText = `확인 대기 ${pendingDraftCount}개`;
    statusTone = 'accent';
  } else if (status) {
    statusText = ROOM_STATUS_LABEL[status];
    statusTone = status === 'applied' ? 'accent' : status === 'pending' ? 'muted' : 'faint';
  } else if (room.messages.length > 0) {
    statusText = `메시지 ${room.messages.length}개`;
    statusTone = 'faint';
  }

  const preview = pendingPrompt ? collapsePreview(pendingPrompt)
    : isRunning ? '답변을 준비하고 있어요'
    : lastMsg
      ? collapsePreview(lastMsg.text)
      : '할 일 수정 · 탭 정리 · 집중 시작';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title === '대화 시작하기' ? '자유 대화 열기' : `${title} 열기`}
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

  const tabBar = useTabBarConfig();
  const { width: tabWidth, fontScale } = useWindowDimensions();
  const guide = useMemo(() => appGuide(tabBar, Platform.OS === 'android', tabWidth, fontScale), [tabBar, tabWidth, fontScale]);
  const [source] = useState(assistantSource);
  useAssistantSource(isFocused, source);
  const selectionCount = (source.taskIds?.length ?? 0) + (source.habitIds?.length ?? 0);
  const screen = guide.find(entry => entry.id === source.screen);
  const chatState = askChat.useValue();
  const activeRoom = getActiveRoom(chatState);
  const askSummary = useAskGlobalSummary();
  const activeRuntime = useAskRoomRuntime(activeRoom.id);
  const promptInput = useRef<TextInputInstance>(null);
  const promptText = useRef('');
  const speech = useVoice(promptInput, { unsent: () => promptText.current });
  const speechShown = useVoiceState(speech, (state) => state.phase !== 'asking' && state !== VOICE_IDLE);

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
      title="AI 비서 에일리"
      footer={speechShown ? <VoiceStrip target={speech} stop /> : undefined}
      right={<IconButton name="settings" label="에일리 설정" onPress={() => router.push(AI_ROUTES.key)} color={colors.textMuted} />}>
      <Card style={{ gap: space.md }}>
        <View style={styles.roomTitleLine}>
          <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', flex: 1 }}>
            <View style={{ backgroundColor: colors.accentSoft, padding: space.sm, borderRadius: radius.md }}>
              <AiIcon size={23} color={colors.accentText} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt variant="bodyStrong">에일리</Txt>
              <Txt variant="meta" tone="muted" numberOfLines={2}>
                {[screenTitle(source.screen, guide), source.date, selectionCount ? selectionCount + '개 선택' : null].filter(Boolean).join(' · ')}
              </Txt>
            </View>
          </View>
          <ScreenFinder guide={guide} />
        </View>
        {!ready ? <ActivityIndicator color={colors.accent} /> : hasKey ? (
          <HubPromptBar input={promptInput} textRef={promptText} speech={speech} source={source} busy={activeRuntime.status === 'loading' || !!activeRuntime.drafts?.length} />
        ) : (
          <>
            <Txt variant="small" tone="muted">{screen?.description ?? '화면 찾기에서 탭별 기능과 설정 위치를 확인할 수 있어요.'}</Txt>
            <Pressable accessibilityRole="button" accessibilityLabel="먼저 AI 연결 키를 저장해 주세요" accessibilityHint="AI 연결 키로 에일리 연결"
              onPress={() => router.push(AI_ROUTES.key)}
              style={({ pressed }) => [styles.keyButton, { backgroundColor: colors.accent, opacity: pressed ? 0.7 : 1 }]}>
              <Icon name="key" size={16} color={colors.onAccent} />
              <Txt variant="bodyStrong" style={{ color: colors.onAccent }}>에일리 연결</Txt>
            </Pressable>
            <Txt variant="meta" tone="muted">대화와 AI 도구에는 AI 연결 키가 필요해요.</Txt>
          </>
        )}
      </Card>
      {ready && hasKey ? (
        <SectionCard
          flush
          title="최근 대화"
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
                pendingPrompt={roomState.pendingPrompt || (roomState.waiting.at(-1)?.text ?? '')}
                onOpen={openRoom} />
            );
          })}
          {chatState.rooms.length > 3 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`전체 대화 ${chatState.rooms.length}개 보기`}
              onPress={() => router.push((AI_ROUTES.ask + '?manage=1') as never)}
              style={({ pressed }) => [styles.moreRoomsRow, pressed && { backgroundColor: colors.surfaceMuted }]}>
              <Txt variant="small" tone="accent">전체 대화 보기 ({chatState.rooms.length}개)</Txt>
              <Icon name="chevron-right" size={14} color={colors.accentText} />
            </Pressable>
          ) : null}
        </SectionCard>
      ) : null}
      <Txt variant="section" accessibilityRole="header" style={{ marginTop: space.xs }}>AI 도구</Txt>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {TOOLS.map((tool) => (
          <ToolRow
            key={tool.route}
            icon={tool.icon}
            name={tool.name}
            tag={tool.tag}
            running={toolStatusByChannel[tool.channel]}
            needsKey={ready && !hasKey}
            onPress={() => router.push((ready && !hasKey ? AI_ROUTES.key : tool.route) as never)}
          />
        ))}
      </View>
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  keyButton: { minHeight: 48, borderRadius: radius.lg, gap: space.sm, flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  tool: { minWidth: '45%', flexBasis: 0, flexGrow: 1, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth,
    padding: space.lg, gap: space.xs },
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
    fontSize: 16,
    lineHeight: 22,
    maxHeight: 106,
    paddingVertical: 6,
  },
  sendBtn: {
    width: 44,
    height: 44,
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
    justifyContent: 'space-between',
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
