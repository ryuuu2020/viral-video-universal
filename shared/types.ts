export type Platform = "douyin" | "xiaohongshu" | "channels" | "x" | "youtube" | "local" | "other";
export type VideoStatus = "downloading" | "ready" | "transcribing" | "analyzing" | "complete" | "error";
/** 爆款结构标注：钩子 / 观点 / 内容 为核心；setup/turn/payoff/cta 为可选的补充判断；value 兼容旧数据。 */
export type BeatKind = "hook" | "viewpoint" | "content" | "setup" | "turn" | "payoff" | "cta" | "value";
export const CORE_BEAT_KINDS: BeatKind[] = ["hook", "viewpoint", "content"];
export type CommentType = "support" | "question" | "disagreement" | "experience" | "request";

export interface Segment {
  id: number;
  start: number;
  end: number;
  text: string;
}

export interface StructureBeat {
  id: string;
  kind: BeatKind;
  start: number;
  end: number;
  title: string;
  summary: string;
  evidence: string;
  technique: string;
  /** 可选补充判断（铺垫 / 反转 / 兑现 / 行动等），由模型按原稿证据决定是否标注 */
  note?: string;
}

export interface Highlight {
  id: string;
  start: number;
  end: number;
  title: string;
  reason: string;
  score: number;
  tags: string[];
  text: string;
}

export interface VideoComment {
  id: string;
  author: string;
  text: string;
  likes: number;
  type: CommentType;
  viewpoint: string;
  /** 经 AI 判定为与视频内容相关的有效观点（评论精选观点）；未判定时缺省 */
  viewpointSelected?: boolean;
}

export interface CommentTopic {
  type: CommentType;
  label: string;
  summary: string;
  commentIds: string[];
}

export interface AnalysisSignals {
  charsPerSecond: number;
  sentenceCount: number;
  questionCount: number;
  numberCount: number;
  contrastCount: number;
  ctaCount: number;
  averageSegmentChars: number;
  topic: string;
  techniques: string[];
}

export interface VideoAnalysis {
  summary: string;
  audience: string;
  hook: {
    type: string;
    quote: string;
    start: number;
    end: number;
    strength: "待加强" | "清晰" | "突出";
    analysis: string;
  };
  beats: StructureBeat[];
  highlights: Highlight[];
  strengths: string[];
  risks: string[];
  opportunities: string[];
  commentTopics: CommentTopic[];
  signals?: AnalysisSignals;
  engine: string;
  createdAt: string;
  warning?: string;
  templateName?: string;
  migration?: string;
}

export interface InsightsVideoRow {
  id: string;
  ref: string;
  title: string;
  author: string;
  platform: Platform;
  duration: number;
  hookType: string;
  hookStrength: string;
  topic: string;
  beats: number;
  charsPerSecond: number;
  techniques: string[];
  metrics: VideoMetrics;
  engagementScore: number;
  commentCount: number;
  commentDigest: string[];
}

export interface InsightsReport {
  generatedAt: string;
  total: number;
  analyzed: number;
  hookTypes: { name: string; count: number }[];
  hookFamilies: { name: string; count: number }[];
  hookStrengths: { name: string; count: number }[];
  topics: { name: string; count: number }[];
  techniques: { name: string; count: number }[];
  averages: { duration: number; beats: number; charsPerSecond: number; engagementScore: number };
  metrics: { videos: number; likes: number; comments: number; favorites: number; shares: number; plays: number };
  videos: InsightsVideoRow[];
  summary?: { text: string; engine: string; generatedAt: string; warning?: string };
}

export interface VideoMetrics {
  plays?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  favorites?: number;
}

export interface Viewpoint {
  id: string;
  text: string;
  evidence: string;
  source: "video" | "comment" | "custom";
  included: boolean;
  start?: number;
  end?: number;
  commentType?: CommentType;
  /** 用户输入或 AI 改写的新内容，用于替代原文进入仿写脚本 */
  rewrite?: string;
}

export interface ScriptParagraph {
  id: string;
  kind: BeatKind;
  text: string;
  /** 原始依据（兼容旧数据与导出兜底） */
  reference: string;
  note: string;
  source?: Viewpoint["source"];
  /** 这一段对应的观点（选观点步骤中勾选的那条） */
  viewpointId?: string;
  viewpoint?: string;
  /** 原片内容对照：单独拎出的原片观点，与 viewpoint 同编号 */
  referenceViewpoint?: string;
  /** 原片内容对照：原片对应段落的完整正文（不再只截几句话） */
  referenceContent?: string;
}

export interface ReviewItem {
  id: string;
  paragraphId?: string;
  status: "pass" | "improve" | "risk";
  title: string;
  detail: string;
  suggestion: string;
}

export interface ReviewReport {
  id: string;
  summary: string;
  machineSummary: string;
  items: ReviewItem[];
  boundaries: string[];
  engine: string;
  createdAt: string;
}

export interface ScriptDraft {
  id: string;
  topic: string;
  audience: string;
  tone: string;
  targetChars: number;
  paragraphs: ScriptParagraph[];
  engine: string;
  createdAt: string;
  updatedAt: string;
  review?: ReviewReport;
}

/** 内容预检里的本地规则（可在「本地规则」弹窗中修改，保存在本机 data/review-rules.json）。 */
export interface LocalReviewRule {
  id: string;
  title: string;
  /** 正则表达式字符串，命中即命中该规则 */
  pattern: string;
  status: "risk" | "improve";
  detail: string;
  suggestion: string;
  enabled: boolean;
}

export interface VideoItem {
  id: string;
  ref: string;
  title: string;
  author: string;
  platform: Platform;
  sourceUrl?: string;
  shareText?: string;
  mediaPath?: string;
  coverPath?: string;
  duration: number;
  importedAt: string;
  updatedAt: string;
  status: VideoStatus;
  favorite: boolean;
  tags: string[];
  collection: string;
  notes: string;
  error?: string;
  transcript: Segment[];
  transcriptSource?: string;
  analysis?: VideoAnalysis;
  comments: VideoComment[];
  commentsMeta?: { fetchedAt: string; source: string; total: number; filtered: number };
  /** 评论观点判定的输入指纹，用于判断是否需要重新让模型筛选 */
  commentViewpointKey?: string;
  scripts?: ScriptDraft[];
  viewpoints?: Viewpoint[];
  metrics: VideoMetrics;
  isDemo?: boolean;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
}

export interface PublicSettings {
  aiBaseUrl: string;
  aiModel: string;
  aiConfigured: boolean;
  apiKeyConfigured: boolean;
  llmProvider: LlmProvider;
  /** WorkBuddy 桌面端通道使用的模型名（留空用默认模型） */
  workbuddyModel?: string;
  localAsrAvailable: boolean;
  /** 是否已保存腾讯元宝 Cookie（用于解析视频号视频流） */
  yuanbaoConfigured: boolean;
}

export type LlmProvider = "auto" | "doubao" | "kimi" | "workbuddy" | "api";

export interface ProviderAvailability {
  doubao: boolean;
  kimi: boolean;
  workbuddy: boolean;
}

export interface JobProgress {
  active: boolean;
  stage: "download" | "transcribe" | "analyze";
  startedAt: string;
  updatedAt: string;
  lastProgressAt: string;
  completedSeconds: number;
  totalSeconds: number;
  progress?: number;
  etaSeconds?: number;
  currentChunk?: number;
  totalChunks?: number;
  message: string;
  stalled: boolean;
  error?: string;
}

export interface Health {
  ok: boolean;
  ytDlp: boolean;
  ffmpeg: boolean;
  localAsr: boolean;
  browserAvailable: boolean;
  providers: ProviderAvailability;
  settings: PublicSettings;
}

export type DependencyName = "ffmpeg" | "coli";

export interface DependencyStatus {
  installed: boolean;
  installing: boolean;
  message: string;
  error?: string;
  success?: boolean;
}

export interface DependenciesStatus {
  ffmpeg: DependencyStatus;
  coli: DependencyStatus;
}

export interface UpdateCheckResult {
  configured: boolean;
  repo: string;
  currentVersion: string;
  latestVersion?: string;
  releaseName?: string;
  notes?: string;
  publishedAt?: string;
  releaseUrl?: string;
  downloadUrl?: string;
  hasUpdate: boolean;
  error?: string;
}

export const PLATFORM_LABELS: Record<Platform, string> = {
  douyin: "抖音",
  xiaohongshu: "小红书",
  channels: "视频号",
  x: "X / Twitter",
  youtube: "YouTube",
  local: "本地上传",
  other: "其他平台",
};

export const STATUS_LABELS: Record<VideoStatus, string> = {
  downloading: "下载中",
  ready: "待转录",
  transcribing: "转录中",
  analyzing: "分析中",
  complete: "已完成",
  error: "需处理",
};

export const BEAT_LABELS: Record<BeatKind, string> = {
  hook: "钩子",
  viewpoint: "观点",
  content: "内容",
  setup: "铺垫",
  value: "内容",
  turn: "反转",
  payoff: "兑现",
  cta: "行动",
};

export type SubscriptionPlatform = "douyin";

export interface SubscriptionFeedItem {
  id: string;
  title: string;
  url: string;
  duration?: number;
  coverUrl?: string;
  likes?: number;
  imported: boolean;
  discoveredAt: string;
}

export type RemakeStatus = "waiting" | "running" | "succeeded" | "failed" | "blocked" | "cancelled";
export type RemakeAspect = "9:16" | "16:9" | "1:1";
export type RemakeArtifactKind = "video" | "image" | "project" | "other";

export interface RemakeArtifact {
  path: string;
  name: string;
  kind: RemakeArtifactKind;
  size: number;
  url: string;
}

export interface RemakeJob {
  id: string;
  ref: string;
  videoId: string;
  videoRef: string;
  videoTitle: string;
  status: RemakeStatus;
  stage: string;
  stageLabel: string;
  progress: number;
  message: string;
  error?: string;
  driver: string;
  driverLabel: string;
  scriptId?: string;
  scriptTopic?: string;
  aspect: RemakeAspect;
  note?: string;
  workDir: string;
  outputPath?: string;
  outputUrl?: string;
  artifacts: RemakeArtifact[];
  pid?: number;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  updatedAt: string;
}

export interface RemakeDriverInfo {
  id: string;
  label: string;
  available: boolean;
  detail: string;
}

export interface RemakeOptions {
  drivers: RemakeDriverInfo[];
  selectedDriver: string;
  skillInstalled: boolean;
  skillPath: string;
  cliAvailable: boolean;
  notes: string[];
}

export interface Subscription {
  id: string;
  platform: SubscriptionPlatform;
  externalId: string;
  name: string;
  uniqueId?: string;
  avatar?: string;
  profileUrl: string;
  enabled: boolean;
  autoImport: boolean;
  tags: string[];
  collection: string;
  intervalMinutes: number;
  lastCheckedAt?: string;
  lastSuccessAt?: string;
  lastError?: string;
  seenIds: string[];
  feed: SubscriptionFeedItem[];
  createdAt: string;
  updatedAt: string;
}
