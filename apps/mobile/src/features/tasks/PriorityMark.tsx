import { type StyleProp, Text, type TextStyle } from 'react-native';

import type { Priority } from '@/lib/shared';
import { priorityMarkStyle, priorityTone, useTheme } from '@/theme';

import { priorityMark } from './priority';

/**
 * The `!!!` / `!!` / `!` mark in its priority's text colour (DESIGN.md "우선순위 4색"), bold sans whatever the title's face.
 * Nested in a title it takes the title's size; on its own pass a size in `style`. Nothing for 없음. `muted` draws it in
 * the surrounding text colour (a checked task fades as a whole).
 */
export function PriorityMark({ priority, style, trailingSpace = true, muted = false }: {
  priority: Priority; style?: StyleProp<TextStyle>; trailingSpace?: boolean; muted?: boolean;
}) {
  const { colors } = useTheme();
  if (priority >= 4) return null;
  return (
    <Text style={[priorityMarkStyle, muted ? null : { color: priorityTone(colors, priority).text }, style]}>
      {priorityMark(priority) + (trailingSpace ? ' ' : '')}
    </Text>
  );
}
