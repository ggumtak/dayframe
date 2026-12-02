package com.ggumtak.dayframe.hardwarekeys;

/**
 * Where Ctrl+Backspace and Ctrl+Delete stop. Plain Java with no Android types, so `npm test` can compile and run it
 * (src/features/keyboard/wordDeletion.test.ts).
 *
 * A word is a run of anything but whitespace, the way desktop editors chunk a sentence: Korean eojeol (`일기를`,
 * `Dayframe으로`), English words and the punctuation stuck to them (`썼다.`, `hello,`) each go in one press. Backward:
 * the spaces before the cursor, then the word before them. Forward mirrors it. A line break is a word of its own, and
 * spaces never take the line break with them, so a press never joins two lines and removes a word at once. Only
 * whitespace is a boundary, and whitespace is never part of a surrogate pair, so an emoji is never split.
 */
final class WordDeletion {
  private WordDeletion() {}

  /** Start of the range Ctrl+Backspace removes, ending at {@code cursor}. */
  static int start(CharSequence text, int cursor) {
    int i = clamp(text, cursor);
    final int from = i;
    while (i > 0) {
      int cp = Character.codePointBefore(text, i);
      if (lineBreak(cp)) {
        if (i != from) return i;
        return cp == '\n' && i >= 2 && text.charAt(i - 2) == '\r' ? i - 2 : i - 1;
      }
      if (!space(cp)) break;
      i -= Character.charCount(cp);
    }
    while (i > 0) {
      int cp = Character.codePointBefore(text, i);
      if (space(cp)) break;
      i -= Character.charCount(cp);
    }
    return i;
  }

  /** End of the range Ctrl+Delete removes, starting at {@code cursor}. */
  static int end(CharSequence text, int cursor) {
    final int n = text.length();
    int i = clamp(text, cursor);
    final int from = i;
    while (i < n) {
      int cp = Character.codePointAt(text, i);
      if (lineBreak(cp)) {
        if (i != from) return i;
        return cp == '\r' && i + 1 < n && text.charAt(i + 1) == '\n' ? i + 2 : i + 1;
      }
      if (!space(cp)) break;
      i += Character.charCount(cp);
    }
    while (i < n) {
      int cp = Character.codePointAt(text, i);
      if (space(cp)) break;
      i += Character.charCount(cp);
    }
    return i;
  }

  private static int clamp(CharSequence text, int cursor) {
    return Math.max(0, Math.min(cursor, text.length()));
  }

  private static boolean lineBreak(int cp) {
    return cp == '\n' || cp == '\r' || cp == ' ' || cp == ' ';
  }

  // Character.isWhitespace leaves out no-break spaces; isSpaceChar adds them (and the ideographic space).
  private static boolean space(int cp) {
    return Character.isWhitespace(cp) || Character.isSpaceChar(cp);
  }
}
