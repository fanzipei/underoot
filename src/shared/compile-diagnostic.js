/** Package/class failures require a compiler environment change, not a manuscript edit. */
export function missingTeXDependency(message) {
  return /\bFile\s+['\x60‘“]([^'’”\x60\r\n]+\.(?:sty|cls|bst|def|fd|tfm|fmt))['’”\x60]\s+not found\b/i.exec(String(message))?.[1] || null;
}

/** Select a small source window around a 1-based diagnostic line. */
export function diagnosticSource(text, line) {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  if (!Number.isSafeInteger(line) || line < 1 || line > starts.length) return null;
  const target = starts[line - 1];
  let from = Math.max(starts[Math.max(0, line - 5)], target - 1500);
  let to = Math.min(starts[line + 4] ?? text.length, from + 3500);
  if (/[\uDC00-\uDFFF]/.test(text[from])) from++;
  if (to > from && /[\uD800-\uDBFF]/.test(text[to - 1])) to--;
  return { from, to, content: text.slice(from, to), chars: to - from };
}
