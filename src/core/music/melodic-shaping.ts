/**
 * Shape a proposed scale-degree position without changing the stored motif.
 * Strong cell starts can settle on a nearby planned chord tone; other notes retain
 * their passing colour. Following a leap of at least a fourth (3 degrees),
 * avoid another large leap or continuing in the same direction by stepping
 * back. Recovery takes precedence over the accent's harmonic preference.
 *
 * `previous` and `interval` refer only to actually sounded melody notes,
 * not rests or the separate counter-voice. Range is measured in degrees.
 */
export function shapeMelodyPosition(
  target: number,
  range: number,
  chordDegree: number,
  strong: boolean,
  previous: number | null,
  interval: number,
  tones: readonly number[] = [chordDegree, chordDegree + 2, chordDegree + 4],
): number {
  const limit = Math.max(0, Math.floor(range));
  const clamp = (pos: number) => Math.max(0, Math.min(limit, pos));
  let result = clamp(target);
  // If the user has narrowed the range, the old position is no longer a
  // valid starting point for a stepwise recovery.
  if (
    previous !== null &&
    previous >= 0 &&
    previous <= limit &&
    Math.abs(interval) >= 3
  ) {
    const move = result - previous;
    if (Math.abs(move) >= 3 || (target - previous) * interval > 0) {
      return clamp(previous - Math.sign(interval));
    }
    return result;
  }
  if (strong) {
    const isChordTone = (pos: number) => {
      return tones.some((tone) => (((pos - tone) % 7) + 7) % 7 === 0);
    };
    if (!isChordTone(result)) {
      // Prefer the smaller change, with a downward tie break. Never leave
      // the selected range and never jump more than one degree to harmonize.
      if (result > 0 && isChordTone(result - 1)) result--;
      else if (result < limit && isChordTone(result + 1)) result++;
    }
  }
  return result;
}
