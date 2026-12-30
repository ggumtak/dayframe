export type Box = { x: number; y: number; width: number; height: number };

// Coordinates are relative to the editor, which already excludes the tab bar and safe area.
// Pin one edge so line wrapping cannot move the menu across its anchor.
export function menuPlacement(frame: Box, anchor: Box, rows: number, scale: number) {
  const inset = 8, gap = 2;
  const width = Math.min(frame.width - inset * 2, Math.round(224 * scale));
  const left = Math.max(inset, Math.min(anchor.x + anchor.width - frame.x - width, frame.width - width - inset));
  const y = anchor.y - frame.y;
  const above = y - gap - inset;
  const below = frame.height - y - anchor.height - gap - inset;
  // The padding and two dividers, then the rows.
  const needed = 32 + rows * Math.max(48, Math.ceil(22 * scale) + 12);
  if (below < needed && above > below) {
    return { left, width, bottom: frame.height - y + gap, maxHeight: above };
  }
  return { left, width, top: y + anchor.height + gap, maxHeight: below };
}
