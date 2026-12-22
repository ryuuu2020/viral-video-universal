import type { AnalysisSignals, Segment } from "../shared/types.ts";

const QUESTION = /[?？]/g;
const NUMBER = /\d+(?:\.\d+)?\s*(?:万|亿|千|百|倍|%|％)?/g;
const CONTRAST = /但是|但其实是|然而|没想到|反而|其实|真正|事实上|问题是|并不是|不是[^，。！？]{0,12}而是/g;
const CTA = /关注|评论|点赞|收藏|分享|私信|链接|试试|去测|对比|告诉我|留言/g;
const LIST_MARK = /第一[，、,]|第二[，、,]|第三[，、,]|首先|其次|最后[，、,]|一是|二是/;
const STORY_MARK = /我有个朋友|举个例子|比如说|讲个故事|案例|有一次|曾经/;
const CONTRAST_STRUCTURE = /不是[^，。！？]{0,16}而是|相比|相比之下|与其|不只是|不仅/;
const EMPATHY = /你一定|你有没有|我们每个人|谁没有|大家是不是/;

const TOPICS: [string, RegExp][] = [
  ["AI 与科技", /AI|人工智能|大模型|模型|算法|自动化|Agent|智能体|编程|代码|科技|GPT|DeepSeek|算力/],
  ["搞钱与商业", /赚钱|变现|生意|商业|创业|副业|流量|营销|品牌|客户|销售|定价|收入|IP|自媒体|商业模式|利润|成本/],
  ["个人成长与认知", /认知|思维|成长|学习|读书|自律|习惯|效率|目标|人生|意义|哲学|情绪|心理/],
  ["职场与管理", /职场|面试|简历|跳槽|升职|管理|团队|公司|打工|老板|同事|汇报|加薪/],
  ["人际关系与情感", /情感|恋爱|婚姻|关系|沟通|社交|朋友|家庭|父母|孩子|教育/],
  ["健康与生活", /健康|运动|减肥|睡眠|饮食|养生|旅行|生活|做饭/],
];

function count(text: string, pattern: RegExp): number {
  return (text.match(pattern) || []).length;
}

export function detectTopic(text: string): string {
  let best = "其他 / 未分类";
  let bestHits = 0;
  for (const [name, pattern] of TOPICS) {
    const hits = count(text, pattern);
    if (hits > bestHits) { best = name; bestHits = hits; }
  }
  return bestHits > 0 ? best : "其他 / 未分类";
}

export function buildSignals(segments: Segment[], duration: number): AnalysisSignals {
  const text = segments.map((segment) => segment.text).join("");
  const safeDuration = Math.max(1, duration || segments[segments.length - 1]?.end || 1);
  const chars = text.replace(/\s/g, "").length;
  const opening = segments.filter((segment) => segment.start < Math.min(5, safeDuration)).map((segment) => segment.text).join("");
  const tail = segments.filter((segment) => segment.start > safeDuration * 0.8).map((segment) => segment.text).join("");
  const techniques: string[] = [];
  if (count(opening, QUESTION) > 0 || /你是不是|为什么|怎么办|如何/.test(opening)) techniques.push("提问开场");
  if (count(opening, NUMBER) > 0 || /结果|做到|涨了|赚了|完成/.test(opening)) techniques.push("结果前置");
  if (count(text, NUMBER) >= 3) techniques.push("数字例证");
  if (count(text, CONTRAST) >= 1) techniques.push("反常识转折");
  if (CONTRAST_STRUCTURE.test(text)) techniques.push("对比结构");
  if (LIST_MARK.test(text)) techniques.push("清单结构");
  if (STORY_MARK.test(text)) techniques.push("故事案例");
  if (EMPATHY.test(text)) techniques.push("情绪共鸣");
  if (count(tail, CTA) > 0) techniques.push("行动指令");

  const sentences = text.split(/[。！？!?；;\n]+/).map((item) => item.trim()).filter(Boolean);
  return {
    charsPerSecond: Math.round((chars / safeDuration) * 100) / 100,
    sentenceCount: sentences.length,
    questionCount: count(text, QUESTION),
    numberCount: count(text, NUMBER),
    contrastCount: count(text, CONTRAST),
    ctaCount: count(text, CTA),
    averageSegmentChars: Math.round((chars / Math.max(1, segments.length)) * 10) / 10,
    topic: detectTopic(`${text}`),
    techniques: techniques.slice(0, 6),
  };
}
