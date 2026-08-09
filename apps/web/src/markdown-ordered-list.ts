/** Digits past two in the list's widest marker (`String` keeps a negative marker's minus sign). */
export function orderedListMarkerExtraDigits(start: number | undefined, itemCount: number): number {
  const first = start ?? 1;
  const last = first + Math.max(itemCount - 1, 0);
  return Math.max(String(first).length, String(last).length, 2) - 2;
}
