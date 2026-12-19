import { type Ref } from 'react';
import {
  Platform, StyleSheet, Text, TextInput, type TextInputInstance, type TextInputProps, View,
} from 'react-native';

import type { TaskToken } from '@/lib/shared';
import { fontFamily, useTheme } from '@/theme';

import { highlightOverlay, type PillKind, pills, segments } from './pills';

const LINE_HEIGHT = 28;

export type PillPalette = Record<PillKind, { background: string; foreground: string }>;

/**
 * A text field that highlights recognized schedule, project, tag and priority tokens as you type.
 *
 * Uses a single `<Text>` render pass with nested `<Text>` spans underneath a transparent `<TextInput>`
 * when tokens exist on single-paragraph text; automatically falls back to a standard visible `<TextInput>`
 * for plain text or multi-line pastes so long checklists scroll cleanly without overlay drift.
 *
 * On Android the field is always the plain visible `<TextInput>`: its color, position and typography never
 * depend on recognized tokens, so IME composition (the Samsung keyboard's underlined syllable), the cursor
 * and the selection stay with the native view. The chips below the field show what was recognized.
 */
export function HighlightInput({
  value, tokens, palette, disableHighlight, multilineEnter, onFocus, onSelectionChange, onSubmitEditing, ref, ...props
}: Omit<TextInputProps, 'style' | 'onFocus'> & {
  value: string;
  tokens: TaskToken[];
  palette: PillPalette;
  disableHighlight?: boolean;
  /** When true (e.g. Checklist Capture Mode), pressing Enter inserts a newline instead of submitting. */
  multilineEnter?: boolean;
  onFocus?: () => void;
  ref?: Ref<TextInputInstance>;
}) {
  const { colors } = useTheme();
  const useOverlay = highlightOverlay(Platform.OS, value, tokens.length, disableHighlight);
  const parts = useOverlay ? segments(value, pills(value, tokens)) : [];

  return (
    <View style={styles.clip}>
      {useOverlay ? (
        <Text
          style={[styles.text, styles.layer, { color: colors.text }]}
          pointerEvents="none"
          accessible={false} importantForAccessibility="no" aria-hidden>
          {parts.map((part, index) => (part.kind ? (
            <Text
              key={index}
              style={{ backgroundColor: palette[part.kind].background, color: palette[part.kind].foreground }}>
              {part.text}
            </Text>
          ) : (
            <Text key={index}>{part.text}</Text>
          )))}
        </Text>
      ) : null}
      <TextInput
        ref={ref}
        value={value}
        multiline
        // React Native Web still checks blurOnSubmit for multiline Enter. Its handler also guards IME composition.
        blurOnSubmit={Platform.OS === 'web' ? !multilineEnter : undefined}
        submitBehavior={multilineEnter ? 'newline' : 'submit'}
        returnKeyType={multilineEnter ? 'default' : 'done'}
        autoCapitalize="none"
        autoCorrect={false}
        placeholderTextColor={colors.textFaint}
        selectionColor={colors.accentSoft}
        cursorColor={colors.text}
        // Keep editing in place, with the chips in view: never hand the text to Android's full-screen landscape editor.
        underlineColorAndroid="transparent"
        disableFullscreenUI
        {...props}
        onFocus={onFocus}
        onSelectionChange={onSelectionChange}
        onSubmitEditing={multilineEnter ? undefined : onSubmitEditing}
        style={[
          styles.text,
          styles.input,
          multilineEnter && styles.inputTall,
          useOverlay && styles.overInput,
          { color: useOverlay ? 'transparent' : colors.text },
          Platform.select({ web: { caretColor: colors.text } as object, default: {} }),
        ]} />
    </View>
  );
}

const styles = StyleSheet.create({
  // Both layers share identical typography metrics so the caret always aligns with the glyphs.
  text: {
    fontFamily, fontSize: 17, lineHeight: LINE_HEIGHT, letterSpacing: 0, padding: 0, margin: 0, includeFontPadding: false,
    textAlignVertical: 'top', fontWeight: '400',
  },
  clip: { overflow: 'hidden' },
  layer: { minHeight: LINE_HEIGHT },
  overInput: { ...StyleSheet.absoluteFill, height: '100%', maxHeight: undefined },
  input: {
    // Keeps the input above the drawn text on the web, where positioned elements paint last.
    position: 'relative', zIndex: 1, minHeight: LINE_HEIGHT, maxHeight: LINE_HEIGHT * 5,
    backgroundColor: 'transparent', borderWidth: 0,
    ...Platform.select({ web: { outlineStyle: 'none' } as object, default: {} }),
  },
  inputTall: {
    maxHeight: LINE_HEIGHT * 7,
  },
});
