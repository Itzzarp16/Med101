// Sampling math for the online count when the crowd is too big to read in
// full. Firebase user ids are random 28-character strings over [0-9A-Za-z],
// so the ids starting with a few consecutive characters are a fair slice of
// everyone: count the entries in a slice, divide by the slice's share of the
// id space, and you have an estimate of the whole crowd.
export const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

// How many leading characters (out of 62) a slice should span so it is
// expected to contain about `target` entries, given the current estimate.
export function sliceWidth(estimate, target) {
  const e = Math.max(estimate, target);
  return Math.max(1, Math.min(ALPHABET.length, Math.round((ALPHABET.length * target) / e)));
}

// A random slice [startAt, endAt] of that width, and the share of ids it covers.
export function pickSlice(width, rand = Math.random) {
  const i = Math.floor(rand() * (ALPHABET.length - width + 1));
  return { lo: ALPHABET[i], hi: `${ALPHABET[i + width - 1]}\uf8ff`, width };
}

// Whole-crowd estimate from the number of fresh entries seen in a slice.
export function estimateFromSlice(countInSlice, width) {
  return (countInSlice * ALPHABET.length) / width;
}
