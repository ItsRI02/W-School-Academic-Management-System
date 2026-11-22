/** True if [startA, endA) and [startB, endB) overlap. Times must be comparable strings ("HH:mm") or Dates. */
export function timeRangesOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
): boolean {
  return startA < endB && startB < endA;
}
