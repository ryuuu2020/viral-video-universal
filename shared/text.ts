/** 按句号/问号/叹号/省略号/换行切句，保留标点。用于「抄开头」按句号节点照搬。 */
export function splitSentences(text: string): string[] {
  const normalized = text.replace(/\r/g, "").trim();
  if (!normalized) return [];
  return (normalized.match(/[^。！？!?…\n]+[。！？!?…]*/g) || [])
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}
