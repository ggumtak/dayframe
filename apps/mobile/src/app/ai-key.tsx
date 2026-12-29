import * as Clipboard from 'expo-clipboard';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, TextInput, View } from 'react-native';

import { AiIcon } from '@/components/AiIcon';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { Button, Card, Icon, IconButton, Txt } from '@/components/ui';
import { type CheckResult, checkConnection } from '@/features/ai/client';
import { AiScreen, ErrorDetail, TimeStepper } from '@/features/ai/components';
import { AI_ERROR_TEXT } from '@/features/ai/errors';
import { deleteKey, saveKey, useAiKeyStatus } from '@/features/ai/keyStore';
import { AI_MODELS, cleanKey, looksLikeKey, PRICING } from '@/features/ai/models';
import { setAiPrefs, useAiPrefs } from '@/features/ai/prefs';
import { Spot } from '@/features/settings/Spot';
import { showCopied } from '@/lib/copiedToast';
import { say } from '@/lib/say';
import { showToast } from '@/lib/toast';
import { fontFamily, radius, space, useTheme } from '@/theme';

const CONSOLE_URL = 'https://console.anthropic.com/settings/keys';

function Section({ title, detail, children }: { title: string; detail?: string; children: ReactNode }) {
  return (
    <Spot name={title}>
      <View style={{ gap: space.sm, marginTop: space.md }}>
        <View style={styles.sectionHead}>
          <Txt variant="eyebrow" tone="muted" accessibilityRole="header">{title}</Txt>
          {detail ? <Txt variant="caption" tone="faint">{detail}</Txt> : null}
        </View>
        {children}
      </View>
    </Spot>
  );
}

function KeyEditor({ onDone, onEdit, canCancel }: { onDone: () => void; onEdit?: () => void; canCancel: boolean }) {
  const { colors } = useTheme();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const paste = async () => {
    try {
      const value = cleanKey(await Clipboard.getStringAsync());
      if (value) {
        onEdit?.();
        setText(value);
        setProblem(null);
      } else showToast('복사된 내용이 없어요.', { why: 'blocked' });
    } catch {
      showToast('붙여넣지 못했어요. 입력란을 길게 눌러 직접 붙여 넣어 주세요.', { tone: 'error' });
    }
  };

  const save = async () => {
    const key = cleanKey(text);
    if (!looksLikeKey(key)) {
      setProblem('sk-ant-로 시작하는 AI 연결 키를 입력해 주세요.');
      return;
    }
    onEdit?.();
    setSaving(true);
    try {
      await saveKey(key);
      setText('');
      say('AI 연결 키를 저장했어요.');
      onDone();
    } catch {
      setProblem('AI 연결 키를 저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ gap: space.sm }}>
      <View style={[styles.field, { backgroundColor: colors.surfaceMuted, borderColor: problem ? colors.danger : 'transparent' }]}>
        <TextInput
          value={text} onChangeText={(value) => { onEdit?.(); setText(value); setProblem(null); }}
          placeholder="sk-ant-로 시작하는 키" placeholderTextColor={colors.textFaint} accessibilityLabel="AI 연결 키"
          secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no"
          spellCheck={false} textContentType="password" returnKeyType="done" onSubmitEditing={() => void save()}
          style={[styles.input, { color: colors.text, fontFamily }]} />
        <Pressable accessibilityRole="button" accessibilityLabel="붙여넣기" onPress={() => void paste()} hitSlop={6} style={styles.paste}>
          <Icon name="clipboard" size={16} color={colors.accentText} />
          <Txt variant="smallStrong" tone="accent">붙여넣기</Txt>
        </Pressable>
      </View>
      {problem ? <Txt variant="small" tone="danger">{problem}</Txt> : null}
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {canCancel ? <Button label="취소" kind="secondary" onPress={onDone} style={{ flex: 1 }} /> : null}
        <Button label="저장" icon="check" onPress={() => void save()} loading={saving} disabled={!text.trim()} style={{ flex: 2 }} />
      </View>
    </View>
  );
}

function CheckLine({ result }: { result: CheckResult }) {
  const { colors } = useTheme();
  if (result.ok) {
    const name = AI_MODELS.find((model) => model.id === result.model)?.name ?? result.model;
    return (
      <View style={styles.check}>
        <Icon name="check-circle" size={18} color={colors.textMuted} />
        <Txt variant="small" style={{ flex: 1 }}>연결됨 · {name}</Txt>
      </View>
    );
  }
  const text = AI_ERROR_TEXT[result.kind];
  return (
    <View style={styles.check}>
      <Icon name="alert-circle" size={18} color={colors.danger} />
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="smallStrong">{text.title}</Txt>
        {text.message ? <Txt variant="small" tone="muted">{text.message}</Txt> : null}
        <ErrorDetail detail={result.detail} align="left" />
      </View>
    </View>
  );
}

/** Every way writing reaches the AI. The 실수노트 one needs no tap, so it must stay. */
const WRITING_SENT = [
  "에일리 대화에서 '일기·돌아보기'를 켤 때만 관찰일기, 실수노트, 개선 계획과 오늘의 한 줄, 깨달음의 '그때 나는'·'내 말로 풀면'을 보내요. 일정 돌아보기는 일정이나 계획을 이야기할 때만 함께 보내요.",
  "에일리 대화의 '자료'에서는 관찰일기나 주간 메모 중 고른 것만 보내요.",
  "관찰일기에서 'AI에 보내서 다듬기'는 기본으로 켜져 있고, 켠 상태로 말하면 방금 말한 내용만 AI에 보내요.",
  "관찰일기에서 'AI 주제 받기'를 누르면 최근 글 일부와 쓰고 있는 글을 보내요.",
  '실수노트는 AI 연결 키를 저장하면 따로 누르지 않아도 AI가 정리하도록 자동으로 보내요.',
  "주간 메모에서 'AI로 정리'를 누르면 그 주 메모와 개선 계획, 그 주 실수노트에 적은 각 실수의 짧은 부분을 AI에게 보내요.",
  'AI 하루 계획에서는 일정 돌아보기를 켜고 요청할 때만 오늘과 어제 내용을 보내요.',
  '우정잉 일기는 AI로 보내지 않아요.',
];
/** Always sent with a chat, and the app list of `needsInstalledApps`: the phone's apps plus any linked to a habit. */
const CHAT_SENT = '에일리와 대화할 때는 화면에 보이는 내용과 선택한 항목, 할 일, 습관, 저장 필터, 설정, 최근 깨달음과 다짐 등을 AI를 만든 회사 Anthropic에 항상 보내요.';
const APPS_SENT = '대화에서 앱, 집중, 루틴, 설정 이야기를 할 때는 휴대폰에 있는 앱 이름과 에일리가 앱을 구분할 코드, 습관에 연결된 앱을 보내요. 앱 안에서 하는 일은 보내지 않아요.';

/** AI 비서 설정: the owner's Anthropic key, the model, the hours AI 하루 계획 plans within, and privacy/billing facts. */
export default function AiKeySettings() {
  const { colors } = useTheme();
  const { ready, hasKey, masked } = useAiKeyStatus();
  const prefs = useAiPrefs();
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const abortCheck = () => {
    controller.current?.abort();
    controller.current = null;
    setChecking(false);
    setCheck(null);
  };

  const runCheck = async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setChecking(true);
    setCheck(null);
    const result = await checkConnection(current.signal);
    if (controller.current !== current) return;
    controller.current = null;
    setChecking(false);
    if (!(!result.ok && result.kind === 'cancelled')) setCheck(result);
  };

  const remove = async () => {
    setConfirmDelete(false);
    abortCheck();
    try {
      await deleteKey();
      say('AI 연결 키를 삭제했어요.');
    } catch {
      showToast('AI 연결 키를 삭제하지 못했어요.', { tone: 'error' });
    }
  };

  const copyConsole = async () => {
    try {
      await Clipboard.setStringAsync(CONSOLE_URL);
      showCopied('발급 페이지 주소를 복사했어요.');
    } catch {
      showToast('복사하지 못했어요.', { tone: 'error' });
    }
  };

  const openConsole = async () => {
    try {
      await Linking.openURL(CONSOLE_URL);
    } catch {
      await copyConsole();
    }
  };

  const consoleRow = (
    <View style={[styles.infoRow, styles.infoDivider, { borderTopColor: colors.border }]}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Anthropic 키 발급 페이지 열기"
        onPress={() => void openConsole()}
        style={({ pressed }) => [styles.consoleLink, pressed && { opacity: 0.65 }]}>
        <Icon name="external-link" size={16} color={colors.accentText} />
        <Txt variant="smallStrong" tone="accent" style={{ flex: 1 }}>Anthropic 키 발급 페이지 열기</Txt>
      </Pressable>
      <IconButton name="copy" label="발급 페이지 주소 복사" size={16} color={colors.textMuted} onPress={() => void copyConsole()} />
    </View>
  );

  return (
    <AiScreen title="에일리 설정">
      <Section title="AI 연결 키">
        {!ready ? null : hasKey && !editing ? (
          <Card style={{ gap: space.md }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
              <Icon name="key" size={18} color={colors.textMuted} />
              <Txt variant="bodyStrong" accessibilityLabel="저장된 AI 연결 키" style={{ flex: 1 }}>{masked}</Txt>
            </View>
            {check ? <CheckLine result={check} /> : null}
            <Button
              label={checking ? '연결 확인 중' : '연결 확인'} leading={<AiIcon size={16} color={colors.text} />} kind="secondary" loading={checking}
              onPress={() => void runCheck()} />
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button
                label="키 바꾸기"
                kind="secondary"
                onPress={() => {
                  abortCheck();
                  setEditing(true);
                }}
                style={{ flex: 1 }} />
              <Button label="삭제" kind="danger" onPress={() => setConfirmDelete(true)} style={{ flex: 1 }} />
            </View>
          </Card>
        ) : (
          <Card style={{ gap: space.sm }}>
            <KeyEditor
              canCancel={hasKey}
              onEdit={abortCheck}
              onDone={() => {
                abortCheck();
                setEditing(false);
              }} />
            {/* The key is made there, so without one the way there is right under the field. */}
            {!hasKey ? consoleRow : null}
          </Card>
        )}
      </Section>

      <Section title="모델" detail="입력 / 출력 · 100만 토큰당">
        <Card style={{ paddingVertical: space.xs }}>
          {AI_MODELS.map((model, index) => {
            const selected = prefs.model === model.id;
            const price = PRICING[model.id];
            return (
              <Pressable
                key={model.id}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`${model.name}, ${model.note}, 100만 토큰당 입력 ${price.input}달러 출력 ${price.output}달러`}
                onPress={() => {
                  abortCheck();
                  setAiPrefs({ model: model.id });
                }}
                style={({ pressed }) => [styles.model, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
                  pressed && { opacity: 0.6 }]}>
                <View style={[styles.radio, { borderColor: selected ? colors.accent : colors.control }]}>
                  {selected ? <View style={[styles.radioDot, { backgroundColor: colors.accent }]} /> : null}
                </View>
                <View style={{ flex: 1 }}>
                  <Txt variant="bodyStrong">{model.name}</Txt>
                  <Txt variant="small" tone="muted">{model.note}</Txt>
                </View>
                <Txt variant="caption" tone="faint" tabular style={{ textAlign: 'right' }}>
                  {`$${price.input} / $${price.output}`}
                </Txt>
              </Pressable>
            );
          })}
        </Card>
      </Section>

      <Section title="AI 하루 계획 활동 시간">
        <TimeStepper label="시작 시간" value={prefs.dayStart} min={0} max={prefs.dayEnd - 60} onChange={(dayStart) => setAiPrefs({ dayStart })} />
        <TimeStepper label="끝나는 시간" value={prefs.dayEnd} min={prefs.dayStart + 60} max={24 * 60} onChange={(dayEnd) => setAiPrefs({ dayEnd })} />
      </Section>

      <Card style={{ paddingVertical: space.xs, marginTop: space.lg }}>
        <View style={styles.infoRow}>
          <Icon name="lock" size={16} color={colors.textMuted} />
          <Txt variant="small" style={{ flex: 1 }}>AI 연결 키는 기기에 암호화해 저장해요.</Txt>
        </View>
        <View style={[styles.infoRow, styles.infoDivider, { borderTopColor: colors.border }]}>
          <Icon name="send" size={16} color={colors.textMuted} />
          <View style={{ flex: 1, gap: space.xs }}>
            <Txt variant="small">{CHAT_SENT}</Txt>
            <Txt variant="small">{APPS_SENT}</Txt>
          </View>
        </View>
        <View style={[styles.infoRow, styles.infoDivider, { borderTopColor: colors.border, alignItems: 'flex-start', paddingVertical: space.md }]}>
          <Icon name="book-open" size={16} color={colors.textMuted} />
          <View style={{ flex: 1, gap: space.xs }}>
            <Txt variant="smallStrong">언제 AI로 글을 보내나요?</Txt>
            {WRITING_SENT.map(text => <Txt key={text} variant="small">{text}</Txt>)}
          </View>
        </View>
        <View style={[styles.infoRow, styles.infoDivider, { borderTopColor: colors.border }]}>
          <Icon name="credit-card" size={16} color={colors.textMuted} />
          <Txt variant="small" style={{ flex: 1 }}>쓴 만큼 요금 청구 (100만 토큰당 요금 기준)</Txt>
        </View>
        {hasKey ? consoleRow : null}
      </Card>

      <ConfirmSheet
        visible={confirmDelete}
        title="AI 연결 키를 삭제할까요?"
        message="기기에 저장된 키만 삭제돼요. 키 자체를 없애려면 Anthropic 키 발급 페이지에서 삭제해 주세요."
        confirmLabel="삭제"
        onConfirm={() => void remove()}
        onClose={() => setConfirmDelete(false)} />
    </AiScreen>
  );
}

const styles = StyleSheet.create({
  sectionHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: space.sm },
  // With large text 붙여넣기 goes under the field, which would otherwise have no room left.
  field: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', borderRadius: radius.md, borderWidth: 1, paddingLeft: space.md, minHeight: 48 },
  input: { flexGrow: 1, flexShrink: 1, flexBasis: 150, minWidth: 0, fontSize: 16, paddingVertical: space.sm },
  paste: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.md, minHeight: 44 },
  check: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
  model: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44, paddingVertical: space.xs },
  infoDivider: { borderTopWidth: StyleSheet.hairlineWidth },
  consoleLink: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 36 },
});
