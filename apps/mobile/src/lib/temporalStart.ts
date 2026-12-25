import { withFixedZones } from './fixedZones';

// First in index.ts: Temporal must load here, before any other module imports it.
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  withFixedZones(() => require('@js-temporal/polyfill'));
} catch {
  // Only slower: whoever imports Temporal next loads it with the system's formatters.
}
