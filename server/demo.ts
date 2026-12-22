import type { VideoItem } from "../shared/types.ts";

const transcript = [
  [0, 3.4, "你以为爆款靠运气，其实观众在前三秒就已经决定要不要留下。"],
  [3.4, 7.8, "很多创作者一开口先介绍自己，等你说到重点，人已经划走了。"],
  [7.8, 12.5, "问题不是观众没有耐心，而是他还没看见这条视频和自己有什么关系。"],
  [12.5, 17.8, "先把最终结果拿出来：三天，账号从五百播放到五万播放。"],
  [17.8, 23.2, "再告诉他你改了哪一步，让结果看起来可信，也让方法可以复制。"],
  [23.2, 28.6, "注意，不是把课程目录念一遍，而是只讲最能改变结果的那一个动作。"],
  [28.6, 33.5, "但真正让完播率上升的，不是更强的钩子，而是中段兑现了开头的承诺。"],
  [33.5, 39.2, "如果开头说三天做到，中段却一直讲心态，观众会觉得被欺骗。"],
  [39.2, 45.4, "所以每五到八秒检查一次：新信息、新画面，或者一个新问题，至少出现一样。"],
  [45.4, 51.6, "结尾别急着要关注，先用一句话回扣结果，让观众确认自己没有白看。"],
  [51.6, 56.8, "最后留一个具体问题，让有同样经历的人愿意在评论区补充。"],
  [56.8, 61.2, "你可以从今天发布的那条视频开始，只改开头和兑现顺序，再对比后台数据。"],
] as const;

export function demoVideo(): VideoItem {
  const now = new Date().toISOString();
  return {
    id: "demo-retention-structure",
    ref: "BV–0001",
    title: "为什么你的视频，前 3 秒就被划走了？",
    author: "示例创作者 · 非真实案例",
    platform: "local",
    duration: 61.2,
    importedAt: now,
    updatedAt: now,
    status: "complete",
    favorite: true,
    tags: ["完播率", "口播", "脚本"],
    collection: "结构研究",
    notes: "这是一条用于体验分析工作台的虚构示例，数据和评论均不代表真实作品。",
    transcript: transcript.map(([start, end, text], id) => ({ id, start, end, text })),
    transcriptSource: "示例文稿",
    metrics: {},
    comments: [
      { id: "dc1", author: "剪辑学习者", text: "我就是开头先自我介绍，原来不是内容不行，是重点出现得太晚了。", likes: 38, type: "experience", viewpoint: "自我介绍延迟了重点，与自身经历吻合。" },
      { id: "dc2", author: "小北", text: "结果前置会不会让观众知道结局以后反而提前划走？知识类视频也适用吗？", likes: 24, type: "question", viewpoint: "担心结果前置提前满足好奇心，并询问知识类的适用边界。" },
      { id: "dc3", author: "阿凯", text: "不完全是钩子的问题，有些账号靠人物信任，慢慢讲也能留住人。", likes: 19, type: "disagreement", viewpoint: "人物信任可以弥补弱钩子，方法并非普遍定律。" },
      { id: "dc4", author: "运营阿珍", text: "想看一期专门讲中段怎么安排的，尤其是六十秒以上的干货视频。", likes: 31, type: "request", viewpoint: "需要更具体的中段节奏拆解，聚焦长一点的知识视频。" },
      { id: "dc5", author: "三文鱼", text: "每五到八秒就必须有新东西会不会太密？有时候停顿反而能让重点被记住。", likes: 16, type: "disagreement", viewpoint: "固定节奏可能过密，停顿也有认知价值。" },
      { id: "dc6", author: "橙子", text: "我用结果前置改过两条，确实比铺背景更容易让人继续看，但数字必须真实。", likes: 42, type: "experience", viewpoint: "实测支持结果前置，同时强调结果必须真实。" },
      { id: "dc7", author: "大白", text: "结尾提问比直接要关注自然，至少能知道观众真正关心什么。", likes: 12, type: "support", viewpoint: "赞同用问题收集观众需求，而不是直接求关注。" },
    ],
    commentsMeta: { fetchedAt: now, source: "虚构示例评论", total: 9, filtered: 2 },
    analysis: {
      summary: "这条口播用“前三秒决定去留”的反常识判断开场，以结果前置法为核心方法，随后把真正的留存关键翻转为“开头承诺必须在中段兑现”。结构重点不在制造焦虑，而在建立并兑现观看预期。",
      audience: "正在优化口播与知识类短视频、但缺少结构检查方法的创作者。",
      hook: { type: "反常识 + 痛点", quote: transcript[0][2], start: 0, end: 3.4, strength: "突出", analysis: "先否定“爆款靠运气”的常见归因，再给出明确时间窗口；观众能立刻判断视频与自己的创作问题有关。示例未提供画面，视觉钩子仍需人工核对。" },
      beats: [
        { id: "b1", kind: "hook", start: 0, end: 3.4, title: "否定运气归因", summary: "用反常识判断制造认知缺口。", evidence: transcript[0][2], technique: "反常识 + 明确时效" },
        { id: "b2", kind: "content", note: "铺垫", start: 3.4, end: 12.5, title: "把问题还给观众", summary: "从自我介绍反例转向“与我何干”的观看动机。", evidence: transcript[2][2], technique: "痛点复述" },
        { id: "b3", kind: "viewpoint", start: 12.5, end: 28.6, title: "给出结果前置法", summary: "用数字示例解释先结果、再方法、只讲关键动作。", evidence: transcript[3][2], technique: "数字承诺 + 方法步骤" },
        { id: "b4", kind: "content", note: "反转", start: 28.6, end: 39.2, title: "从钩子翻到兑现", summary: "否定“只靠强钩子”的预期，把注意力引向中段。", evidence: transcript[6][2], technique: "认知反转" },
        { id: "b5", kind: "content", note: "兑现", start: 39.2, end: 56.8, title: "给出可检查的节奏", summary: "提供五到八秒检查法，并用结尾回扣和问题完成闭环。", evidence: transcript[8][2], technique: "量化检查 + 回扣" },
        { id: "b6", kind: "content", note: "行动引导", start: 56.8, end: 61.2, title: "单变量实验", summary: "建议只改开头与兑现顺序，再比较后台数据。", evidence: transcript[11][2], technique: "低门槛行动" },
      ],
      highlights: [
        { id: "h1", start: 12.5, end: 23.2, title: "结果前置到底怎么做", reason: "数字示例和两步方法完整，能独立理解。", score: 88, tags: ["方法", "结果前置"], text: transcript.slice(3, 5).map((s) => s[2]).join("") },
        { id: "h2", start: 28.6, end: 39.2, title: "真正留住人的不是钩子", reason: "核心反转在此发生，清楚交代钩子与兑现的关系。", score: 94, tags: ["反转", "完播"], text: transcript.slice(6, 8).map((s) => s[2]).join("") },
        { id: "h3", start: 39.2, end: 45.4, title: "每 5–8 秒做一次检查", reason: "规则具体，适合作为创作检查项，但应结合内容节奏验证。", score: 85, tags: ["节奏", "检查清单"], text: transcript[8][2] },
      ],
      strengths: ["开头目标人群与问题都明确，观看收益容易被理解。", "第 28.6 秒的反转不是新话题，而是对前文方法的补充和纠偏。", "结尾行动只改变两个变量，便于创作者用后台数据验证。"],
      risks: ["“前三秒决定”与“五到八秒”是经验框架，不应被当作所有品类的固定阈值。", "数字示例是虚构演示；真实仿写时必须能证明结果，避免夸大承诺。", "当前只有文稿证据，画面变化、语气和字幕动效尚未纳入判断。"],
      opportunities: ["评论质疑“结果前置是否提前泄底”，可作为后续研究同类视频的比较维度。", "评论对中段节奏的需求集中，素材库可增加“中段兑现方式”标签。", "人物信任能否替代强钩子存在分歧，适合收集慢热型账号作对照。"],
      commentTopics: [
        { type: "experience", label: "亲身验证", summary: "创作者关注重点出现时机与结果真实性。", commentIds: ["dc1", "dc6"] },
        { type: "disagreement", label: "方法边界", summary: "固定节奏和强钩子并非所有账号都适用。", commentIds: ["dc3", "dc5"] },
        { type: "question", label: "适用条件", summary: "观众希望弄清结果前置对知识类内容的影响。", commentIds: ["dc2"] },
        { type: "request", label: "进一步需求", summary: "需要更具体的中段结构案例。", commentIds: ["dc4"] },
      ],
      engine: "人工编写的示例分析",
      createdAt: now,
    },
    isDemo: true,
  };
}
