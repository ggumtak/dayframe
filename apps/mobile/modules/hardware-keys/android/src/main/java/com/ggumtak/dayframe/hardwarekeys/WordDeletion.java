package com.ggumtak.dayframe.hardwarekeys;

final class WordDeletion {
  private WordDeletion() {}

  // Korean eojeol and English words are separated by spaces. Stop at line boundaries.
  static int start(CharSequence text, int cursor) {
    int i = cursor;
    while (i > 0) {
      int cp = Character.codePointBefore(text, i);
      if (cp == '\n' || cp == '\r') {
        if (i != cursor) return i;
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

  private static boolean space(int cp) {
    return Character.isWhitespace(cp) || Character.isSpaceChar(cp);
  }
}
