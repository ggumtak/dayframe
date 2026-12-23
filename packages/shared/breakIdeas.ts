// Things to do on a break (stretch, water, a short walk). Read by the app and the MCP server.
export interface BreakIdea { id: string; text: string }

export const MAX_BREAK_IDEA_CHARS = 120;

/** The stored list; an entry in a shape this version does not know is left out. */
export const parseBreakIdeas = (value: unknown): BreakIdea[] => (Array.isArray(value) ? value : []).filter((item): item is BreakIdea =>
  !!item && typeof item === 'object' && typeof (item as BreakIdea).id === 'string' && typeof (item as BreakIdea).text === 'string');

/** The same idea typed twice, whatever its spaces and case. */
export const sameIdea = (a: string, b: string) => {
  const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  return plain(a) === plain(b);
};
