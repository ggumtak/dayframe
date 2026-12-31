import { memo, useEffect, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';

import { Segmented, Txt } from '@/components/ui';
import { type DiarySection, notebookGrid, SECTION_OPTIONS } from '@/features/diary/sections';
import { space } from '@/theme';

const labels = SECTION_OPTIONS.map(option => option.label).join('\n');
const weights = ['500', '700'] as const;

export const NotebookSelector = memo(function NotebookSelector({ value, onChange }: {
  value: DiarySection; onChange: (next: DiarySection) => void;
}) {
  const [width, setWidth] = useState(0);
  const [widest, setWidest] = useState(0);
  const [tallest, setTallest] = useState(0);
  const [hidden, setHidden] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setHidden(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setHidden(false));
    // It may have opened or closed between the first render and here.
    setHidden(Keyboard.isVisible());
    return () => { show.remove(); hide.remove(); };
  }, []);

  const { columns, labelWidth } = notebookGrid(width, widest);
  const wraps = labelWidth > 0 && labelWidth < widest;
  return (
    <View style={[styles.wrap, hidden && styles.hidden]} aria-hidden={hidden} pointerEvents={hidden ? 'none' : 'auto'}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}>
      {/* Measure both faces independently of the selected tab. Only measure wrapping if two columns are still tight. */}
      <View style={styles.measure} pointerEvents="none" accessible={false} aria-hidden>
        <View onLayout={event => setWidest(Math.ceil(event.nativeEvent.layout.width))}>
          {weights.map(fontWeight => <Txt key={fontWeight} variant="smallStrong" style={{ fontWeight }}>{labels}</Txt>)}
        </View>
        {wraps ? (
          <View style={styles.probes} onLayout={event => setTallest(Math.ceil(event.nativeEvent.layout.height))}>
            {weights.flatMap(fontWeight => SECTION_OPTIONS.map(option => (
              <Txt key={option.value + fontWeight} variant="smallStrong" style={{ width: labelWidth, flexShrink: 0, fontWeight }}>{option.label}</Txt>
            )))}
          </View>
        ) : null}
      </View>
      <Segmented value={value} options={SECTION_OPTIONS} onChange={onChange}
        grid={{ columns, minHeight: wraps ? Math.max(48, tallest) : 48 }} />
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { marginHorizontal: space.lg, marginBottom: space.xs },
  hidden: { height: 0, marginBottom: 0, overflow: 'hidden' },
  measure: { position: 'absolute', left: 0, right: 0, height: 1, overflow: 'hidden', opacity: 0, alignItems: 'flex-start' },
  probes: { flexDirection: 'row' },
});
