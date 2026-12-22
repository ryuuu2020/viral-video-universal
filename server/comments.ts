import type { CommentTopic, CommentType, VideoComment, VideoItem } from "../shared/types.ts";
import { cleanJson, uid } from "./util.ts";

const NOISE = /^(来了|沙发|第一|前排|打卡|签到|666+|哈哈+|呵呵+|顶|好|赞|支持|收藏了|马克|mark|牛|绝了|哈哈哈|老师好|早上好|早|在吗)[!！~～。.。\s]*$/i;

export function isOpinionComment(text: string): boolean {
  const clean = text.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}]/gu, "").trim();
  if (clean.length < 4 || NOISE.test(clean)) return false;
  if (!/[\p{Script=Han}A-Za-z0-9]/u.test(clean)) return false;
  return true;
}

export function classifyComment(text: string): CommentType {
  if (/[?？]|怎么|为什么|请问|求问|吗$|哪位|哪里/.test(text)) return "question";
  if (/不认同|不对|不一定|未必|片面|错了|但是|可是|并不|反感|过于|太绝对|不适合|争议|反而/.test(text)) return "disagreement";
  if (/我也是|我之前|亲身|试过|用了|我们做|我的|自己|实测|真的有用|经历过|我们账号/.test(text)) return "experience";
  if (/求|想看|能不能|希望|出一期|讲讲|教程|资料|链接|更新|继续/.test(text)) return "request";
  return "support";
}

export function normalizeComments(input: { author?: string; text: string; likes?: number }[]): { comments: VideoComment[]; filtered: number } {
  const seen = new Set<string>();
  const comments: VideoComment[] = [];
  let filtered = 0;
  for (const item of input) {
    const text = String(item.text || "").replace(/\s+/g, " ").trim();
    if (!isOpinionComment(text)) { filtered++; continue; }
    const key = text.toLowerCase();
    if (seen.has(key)) { filtered++; continue; }
    seen.add(key);
    comments.push({
      id: uid(), author: item.author?.trim() || "匿名观众", text,
      likes: Number.isFinite(item.likes) ? Math.max(0, Number(item.likes)) : 0,
      type: classifyComment(text), viewpoint: text,
    });
  }
  comments.sort((a, b) => b.likes - a.likes);
  return { comments, filtered };
}

export function parseCommentText(text: string): { comments: VideoComment[]; filtered: number } {
  const trimmed = text.trim();
  if (!trimmed) return { comments: [], filtered: 0 };
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const data = JSON.parse(trimmed) as unknown;
      const rows = Array.isArray(data) ? data : (data as { comments?: unknown[] }).comments;
      if (Array.isArray(rows)) {
        return normalizeComments(rows.map((row) => {
          const item = row as Record<string, unknown>;
          return { author: String(item.author || item.nickname || ""), text: String(item.text || item.content || ""), likes: Number(item.likes || item.like_count || 0) };
        }));
      }
    } catch { /* treat as line-based text */ }
  }
  return normalizeComments(trimmed.split(/\r?\n/).map((line) => {
    const match = line.match(/^(.*?)[：:]\s*(.+)$/);
    return match ? { author: match[1].trim(), text: match[2].trim() } : { text: line.trim() };
  }));
}

const LABELS: Record<CommentType, string> = { support: "认同与共鸣", question: "疑问与边界", disagreement: "质疑与反例", experience: "经历与验证", request: "需求与期待" };

export function buildCommentTopics(comments: VideoComment[]): CommentTopic[] {
  const order: CommentType[] = ["experience", "disagreement", "question", "request", "support"];
  return order.map((type) => {
    const rows = comments.filter((comment) => comment.type === type);
    if (!rows.length) return null;
    const top = rows.slice().sort((a, b) => b.likes - a.likes)[0];
    return {
      type, label: LABELS[type],
      summary: `${rows.length} 条观点。代表声音：${top.text.slice(0, 72)}${top.text.length > 72 ? "…" : ""}`,
      commentIds: rows.map((comment) => comment.id),
    } satisfies CommentTopic;
  }).filter((topic): topic is CommentTopic => Boolean(topic));
}

const SMALL_TALK = /(来了|沙发|打卡|签到|前排|早上好|晚上好|老师好|大佬|膜拜|跪了|收藏了|关注了|转发了|求更新|互粉|回关|加我|私信|领取|微信|vx|VX|代运营|哈哈|呵呵|666)/;
const PRAISE = /(太牛|牛逼|真牛|好牛|太棒|真棒|很棒|厉害|优秀|支持|喜欢|感谢|谢谢|干货|有用|受益|学到了|讲得(真|太)?好|说得(真|太)?好|表达太|准确了|到位|通透|清醒|赞|强|崇拜|大佬)/;
const REASONING = /(因为|所以|但是|不过|其实|本质|关键|不是.{1,16}而是|而是|应该|需要|觉得|认为|认同|不认同|不同意|不一定|未必|确实|如果|只要|只有|才能|比如|例如|经验|试过|发现|导致|取决|区别|问题|风险|前提|核心|价值|逻辑|适用|边界|反而|片面|绝对|代表|不能|并不是|在于|角度|看法|观点|才算|依赖|让.{1,12}(看见|看见|付费|留下|买到|知道))/;

/** 规则兜底：模型不可用时，粗筛出可能表达了观点且与内容相关的评论，避免把夸赞/寒暄都列进观点。 */
export function isLikelyViewpoint(text: string): boolean {
  const clean = text.replace(/\[[^\]]{1,8}\]/g, "").replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}]/gu, "").trim();
  if (clean.length < 12 || SMALL_TALK.test(clean)) return false;
  if (!REASONING.test(clean)) return false;
  const dense = clean.replace(/[\s，。！？、；：,.!?;:"“”'‘’（）()]/g, "");
  if (dense.length < 11) return false;
  if (PRAISE.test(clean) && dense.length < 22 && !/(但是|不过|可是|而是|其实|反而|不认同|不一定|问题|风险)/.test(clean)) return false;
  // 自述粉丝数/播放量的普通吐槽，没有给出可复用判断时不算观点
  if (/(我.{0,14}(粉丝|播放|涨粉)|粉丝.{0,4}(只有|才))/.test(clean) && !/(但是|不过|其实|关键|本质|因为|所以|问题|风险|建议|方法)/.test(clean)) return false;
  return true;
}

const JUDGE_SYSTEM = `你是内容研究助理。下面是同一条视频的标题、内容概要和观众评论。请判断哪些评论属于“与这条视频相关的有效观点”，用于后续仿写选题。

判定为有效观点（true）需要同时满足：
1. 与视频主题或内容直接相关；
2. 有明确的看法、判断、理由、经验结论、反驳或针对性追问，而不是单纯情绪或附和；
3. 表达完整可读，能提炼成一条可用于仿写的观点。

不要选入（false）：
- 纯夸赞、情绪、表情、称呼、玩梗（如“太牛了”“支持”“666”“老师好”）；
- 打卡、寒暄、与视频主题无关的闲聊或自我倾诉；
- 广告、引流、求资料、互粉、重复刷屏、无意义碎片；
- 只是复述原片、没有新增判断的评论。

只输出 JSON 数组，包含选中的评论序号（从 1 开始），不要任何解释；没有符合条件的评论就输出 []。`;

export function commentViewpointPrompt(video: VideoItem, comments: VideoComment[]): { system: string; user: string } {
  const analysis = video.analysis;
  const context = [
    `视频标题：${video.title}`,
    analysis?.summary ? `内容概要：${analysis.summary}` : "",
    analysis?.hook?.quote ? `开头原话：${analysis.hook.quote}` : "",
    video.transcript.length ? `口播节选：${video.transcript.slice(0, 14).map((segment) => segment.text).join("").slice(0, 420)}` : "",
  ].filter(Boolean).join("\n");
  const list = comments.slice(0, 80).map((comment, index) => `${index + 1}. [赞 ${comment.likes}] ${comment.text}`).join("\n");
  return { system: JUDGE_SYSTEM, user: `${context}\n\n评论列表：\n${list}` };
}

export function parseViewpointIndexes(raw: string, count: number): Set<number> | null {
  let data: unknown;
  try { data = cleanJson(raw); } catch { return null; }
  const candidate = Array.isArray(data)
    ? data
    : data && typeof data === "object"
      ? ((data as Record<string, unknown>).selected ?? (data as Record<string, unknown>).indexes ?? (data as Record<string, unknown>).indices ?? (data as Record<string, unknown>).viewpoints)
      : null;
  if (!Array.isArray(candidate)) return null;
  const picked = new Set<number>();
  for (const item of candidate) {
    const rawNo = typeof item === "number" ? item
      : typeof item === "string" ? Number(item)
        : item && typeof item === "object" ? Number((item as Record<string, unknown>).index ?? (item as Record<string, unknown>).id ?? (item as Record<string, unknown>).no)
          : NaN;
    if (Number.isFinite(rawNo)) {
      const no = Math.floor(rawNo);
      if (no >= 1 && no <= count) picked.add(no);
    }
  }
  return picked;
}
