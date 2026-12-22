/** 把标题末尾的话题标签拆出来，便于在标题下方单独一行展示。 */
export function splitTitleTags(raw: string): { title: string; tags: string } {
  const text = (raw || "").trim();
  const match = text.match(/(?:^|\s)(#[^\s#]+(?:\s*#[^\s#]+)*)$/);
  if (!match || match.index === undefined) return { title: text, tags: "" };
  const title = text.slice(0, match.index).trim();
  if (!title) return { title: text, tags: "" };
  return { title, tags: match[1].trim() };
}
