import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  DEEPSEEK_BASE_URL,
  DEFAULT_AI_MODEL,
  GEMINI_BASE_URL,
  OPENAI_BASE_URL,
  type AiGateway,
} from '@m3/shared';
import type {
  AiChatActionDirective,
  AiChatBackend,
  AiChatConfigPublic,
  AiChatConfigUpdate,
  AiChatHistoryMessage,
  AiChatIntent,
  AiChatRequest,
  AiChatResponse,
  AiChatTestResult,
  CanonicalTrack,
  GeminiThinkingLevel,
  ProviderId,
} from '@m3/shared';
import type { ProviderRegistry } from '../providers/registry.js';
import type { M3Database } from '../storage/db.js';
import { getRecommendations, unifiedSearch } from './aggregator.js';

const execFileAsync = promisify(execFile);

export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const DEFAULT_AI_BACKEND: AiChatBackend = 'openai-compat';
export const DEFAULT_PERSONA_STYLE = '克制、懂音乐、不啰嗦';
export const AI_CONFIG_KEY = 'ai_chat_config';

const VALID_BACKENDS = new Set<AiChatBackend>([
  'gemini-api',
  'openai-compat',
  'agy-cli',
]);
const VALID_THINKING_LEVELS = new Set<GeminiThinkingLevel>([
  'low',
  'medium',
  'high',
  'xhigh',
]);
const VALID_INTENTS = new Set<AiChatIntent>([
  'chat',
  'recommend',
  'play_now',
  'play_next',
  'add_to_queue',
  'play_chart',
  'explain_current',
  'create_playlist',
]);
const VALID_PROVIDERS = new Set<ProviderId>([
  'qqmusic',
  'ytmusic',
  'apple',
  'netease',
  'bilibili',
  'deezer',
  'lrclib',
  'musicbrainz',
  'local',
  'subsonic',
  'spotify',
  'lastfm',
]);

interface StoredAiChatRecord {
  backend?: AiChatBackend;
  model?: string;
  baseUrl?: string;
  thinkingLevel?: GeminiThinkingLevel;
  personaStyle?: string;
  apiKey?: string;
  savedGateways?: (AiGateway & { apiKey?: string })[];
}

export interface ResolvedAiChatConfig {
  backend: AiChatBackend;
  model: string;
  baseUrl: string;
  thinkingLevel: GeminiThinkingLevel;
  personaStyle: string;
  apiKey: string;
  source: 'db' | 'env' | 'cli' | 'none';
}

export interface StructuredAiPlan {
  reply: string;
  intent: AiChatIntent;
  queries: string[];
  chartProvider?: ProviderId;
  playlistName?: string;
  followUps: string[];
}

function defaultBaseUrlForBackend(backend: AiChatBackend): string {
  return backend === 'openai-compat'
    ? DEEPSEEK_BASE_URL
    : GEMINI_BASE_URL;
}

function defaultModelForBackend(backend: AiChatBackend): string {
  return backend === 'openai-compat'
    ? DEFAULT_AI_MODEL
    : DEFAULT_GEMINI_MODEL;
}

export function validateApiBaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!trimmed) throw new Error('请填写 Base URL');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Base URL 格式无效');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Base URL 不能包含凭据、查询参数或片段');
  }
  if (parsed.protocol === 'https:') {
    return parsed.toString().replace(/\/+$/, '');
  }
  if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    if (host === '127.0.0.1' || host === 'localhost' || host === '[::1]') {
      return parsed.toString().replace(/\/+$/, '');
    }
    throw new Error('仅允许 HTTPS 地址或本机 localhost/127.0.0.1 HTTP 代理');
  }
  throw new Error('Base URL 仅支持 http/https 协议');
}

function readAiRecord(db: M3Database): StoredAiChatRecord {
  const record = db.getAppSetting<StoredAiChatRecord>(AI_CONFIG_KEY) ?? {};
  // Retire the former bundled gateway without reusing its credentials.
  if (!record.savedGateways && record.model === 'fast' && record.baseUrl === 'http://127.0.0.1:3426/v1') {
    return { personaStyle: record.personaStyle, thinkingLevel: record.thinkingLevel };
  }
  return record;
}

function resolveAiRecord(raw: StoredAiChatRecord): ResolvedAiChatConfig {
  const backend: AiChatBackend =
    raw.backend && VALID_BACKENDS.has(raw.backend)
      ? raw.backend
      : DEFAULT_AI_BACKEND;
  const model =
    typeof raw.model === 'string' && raw.model.trim()
      ? raw.model.trim()
      : defaultModelForBackend(backend);
  const baseUrl =
    typeof raw.baseUrl === 'string' && raw.baseUrl.trim()
      ? raw.baseUrl.trim().replace(/\/+$/, '')
      : defaultBaseUrlForBackend(backend);
  const thinkingLevel: GeminiThinkingLevel =
    raw.thinkingLevel && VALID_THINKING_LEVELS.has(raw.thinkingLevel)
      ? raw.thinkingLevel
      : 'medium';
  const personaStyle =
    typeof raw.personaStyle === 'string' && raw.personaStyle.trim()
      ? raw.personaStyle.trim()
      : DEFAULT_PERSONA_STYLE;

  const dbKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
  let envKey = '';
  if (backend === 'gemini-api' && baseUrl === GEMINI_BASE_URL) {
    envKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
  } else if (backend === 'openai-compat') {
    if (baseUrl === DEEPSEEK_BASE_URL) envKey = process.env.DEEPSEEK_API_KEY?.trim() || '';
    if (baseUrl === OPENAI_BASE_URL) envKey = process.env.OPENAI_API_KEY?.trim() || '';
    if (baseUrl === 'https://openrouter.ai/api/v1') {
      envKey = process.env.OPENROUTER_API_KEY?.trim() || '';
    }
  }

  const apiKey = dbKey || envKey;
  let source: ResolvedAiChatConfig['source'] = 'none';
  if (backend === 'agy-cli') {
    source = 'cli';
  } else if (dbKey) {
    source = 'db';
  } else if (envKey) {
    source = 'env';
  }

  return {
    backend,
    model,
    baseUrl,
    thinkingLevel,
    personaStyle,
    apiKey,
    source,
  };
}

export function getStoredAiChatConfig(db: M3Database): ResolvedAiChatConfig {
  return resolveAiRecord(readAiRecord(db));
}

export function getPublicAiChatConfig(db: M3Database): AiChatConfigPublic {
  const raw = readAiRecord(db);
  const cfg = resolveAiRecord(raw);
  const hasApiKey = cfg.apiKey.length > 0;
  const configured = cfg.backend === 'agy-cli' ? true : hasApiKey;
  return {
    backend: cfg.backend,
    model: cfg.model,
    baseUrl: cfg.baseUrl,
    savedGateways: raw.savedGateways?.map(({ backend, model, baseUrl, apiKey }) => ({
      backend, model, baseUrl, hasApiKey: !!apiKey,
    })),
    thinkingLevel: cfg.thinkingLevel,
    personaStyle: cfg.personaStyle,
    hasApiKey,
    ...(hasApiKey ? { apiKeyMasked: '••••••••' } : {}),
    configured,
    source: cfg.source,
  };
}

export function saveAiChatConfig(
  db: M3Database,
  patch: AiChatConfigUpdate,
): AiChatConfigPublic {
  const existing = readAiRecord(db);
  const previous = resolveAiRecord(existing);
  const nextBackend = patch.backend ?? previous.backend;
  if (!VALID_BACKENDS.has(nextBackend)) {
    throw new Error(`Unsupported backend: ${nextBackend}`);
  }
  const nextThinkingLevel = patch.thinkingLevel ?? previous.thinkingLevel;
  if (!VALID_THINKING_LEVELS.has(nextThinkingLevel)) {
    throw new Error(`Unsupported thinkingLevel: ${nextThinkingLevel}`);
  }

  const nextBaseUrl = patch.baseUrl !== undefined
    ? validateApiBaseUrl(patch.baseUrl)
    : nextBackend === previous.backend
      ? previous.baseUrl
      : defaultBaseUrlForBackend(nextBackend);

  // A model name may be offered by multiple providers. Bind secrets to protocol and URL.
  const matches = (g: AiGateway) => g.backend === nextBackend && g.baseUrl === nextBaseUrl;
  const savedGateways = (existing.savedGateways ?? []).filter((g) => !matches(g));
  const gateway = matches(previous) ? existing : existing.savedGateways?.find(matches);
  if (!matches(previous) && existing.model && previous.backend !== 'agy-cli') {
    savedGateways.push({
      backend: previous.backend,
      baseUrl: previous.baseUrl,
      model: previous.model,
      apiKey: existing.apiKey,
    });
  }
  const nextModel = patch.model?.trim() || gateway?.model ||
    (nextBaseUrl === DEEPSEEK_BASE_URL ? DEFAULT_AI_MODEL : '');
  if (!nextModel) {
    throw new Error('请填写模型 ID');
  }

  const nextPersonaStyle =
    patch.personaStyle !== undefined
      ? patch.personaStyle.trim() || DEFAULT_PERSONA_STYLE
      : existing.personaStyle?.trim() || DEFAULT_PERSONA_STYLE;

  let nextApiKey = gateway?.apiKey?.trim() || '';
  if (patch.clearApiKey) {
    nextApiKey = '';
  } else if (
    patch.apiKey !== undefined &&
    patch.apiKey.trim() !== '' &&
    patch.apiKey.trim() !== '••••••••'
  ) {
    nextApiKey = patch.apiKey.trim();
  }

  db.setAppSetting(AI_CONFIG_KEY, {
    backend: nextBackend,
    model: nextModel,
    baseUrl: nextBaseUrl,
    thinkingLevel: nextThinkingLevel,
    personaStyle: nextPersonaStyle,
    ...(nextApiKey ? { apiKey: nextApiKey } : {}),
    savedGateways,
  } satisfies StoredAiChatRecord);

  return getPublicAiChatConfig(db);
}

function supportsThinkingLevel(model: string): boolean {
  const m = model.toLowerCase();
  return (
    m.includes('gemini-4') ||
    m.includes('gemini-3') ||
    m.includes('gemini-2.5') ||
    m.includes('hydrogen') ||
    m.includes('carbon') ||
    m.includes('argon')
  );
}

const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    reply: { type: 'STRING' },
    intent: {
      type: 'STRING',
      enum: [
        'chat',
        'recommend',
        'play_now',
        'play_next',
        'add_to_queue',
        'play_chart',
        'explain_current',
        'create_playlist',
      ],
    },
    queries: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    chartProvider: { type: 'STRING', nullable: true },
    playlistName: { type: 'STRING', nullable: true },
    followUps: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: ['reply', 'intent', 'queries', 'followUps'],
};

export function buildGeminiRequestBody(args: {
  systemPrompt: string;
  contents: Array<{ role: 'user' | 'model'; text: string }>;
  model: string;
  thinkingLevel: GeminiThinkingLevel;
  structured: boolean;
  includeThinking?: boolean;
  maxOutputTokens?: number;
}): Record<string, unknown> {
  const generationConfig: Record<string, unknown> = {
    temperature: 0.75,
    maxOutputTokens: args.maxOutputTokens ?? 1200,
  };

  if (args.structured) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = GEMINI_RESPONSE_SCHEMA;
  }

  if (
    args.includeThinking !== false &&
    supportsThinkingLevel(args.model) &&
    VALID_THINKING_LEVELS.has(args.thinkingLevel)
  ) {
    generationConfig.thinkingConfig = {
      thinkingLevel: args.thinkingLevel,
    };
  }

  return {
    systemInstruction: {
      parts: [{ text: args.systemPrompt }],
    },
    contents: args.contents.map((item) => ({
      role: item.role,
      parts: [{ text: item.text }],
    })),
    generationConfig,
  };
}

export function extractGeminiCandidateText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = (payload as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return '';
  const first = candidates[0] as {
    content?: { parts?: Array<{ text?: unknown; thought?: unknown }> };
  };
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return '';

  const texts: string[] = [];
  for (const part of parts) {
    if (!part || part.thought === true) continue;
    if (typeof part.text === 'string' && part.text.length > 0) {
      texts.push(part.text);
    }
  }
  return texts.join('').trim();
}

const HISTORY_OR_CONTEXT_MENTION_RE = /最近听|近期听|当前(?:曲目|正在播放)|上一首/;
const PROSE_LIST_LINE_RE = /^\s*(?:[-*•]+|\d+[.)、])\s+(.+)$/;
const ARTIST_BEFORE_NOISE_RE =
  /^(?:.*?(?:为你推荐|给你推荐|帮你推荐|强烈推荐|为你播放|给你播放|帮你播放|可以试试|可以听听?|建议听|试试看?|不妨听|不如听|放一?首|来一?首|点一?首|听一?首|推荐|播放|比如|例如|喜欢))\s*/;
const ARTIST_FILLER_RE =
  /^(?:这首|那首|一首|歌曲|音乐|新歌|经典|他的|她的|它的|我的|你的|这个|那个|还是|还有|以及|或者|就是|和|与|跟|及|或)$/;

function stripProseMarkdown(line: string): string {
  return line.replace(/\*\*|__|`/g, '').trim();
}

function cleanBeforeBracketArtist(before: string): string {
  let candidate = before.replace(/^.*[,，。.!?！？；;：:\n》]/, '').trim();
  candidate = candidate.replace(/[-—–·/\s]+$/, '').replace(/的$/, '').trim();
  candidate = candidate.replace(ARTIST_BEFORE_NOISE_RE, '').trim();
  candidate = candidate
    .replace(/^(?:这首|那首|一首|歌曲|音乐|新歌|经典|他的|她的|它的)\s*/, '')
    .trim();
  if (
    !candidate ||
    candidate.length > 24 ||
    ARTIST_FILLER_RE.test(candidate) ||
    /(?:适合|感觉|氛围|风格|夜晚|深夜|心情|情绪|节奏|旋律|歌词)/.test(candidate)
  ) {
    return '';
  }
  return candidate;
}

function cleanAfterBracketArtist(after: string): string {
  const m = after.match(
    /^\s*(?:[-—–·/|]|by\b)\s*([^\n,，。.!?！？；;：:(（《》]+?)(?=\s+[-—–]\s+|[,，。.!?！？；;：:(（《》\n]|$)/i,
  );
  if (!m?.[1]) return '';
  const candidate = m[1].trim();
  if (
    !candidate ||
    candidate.length > 24 ||
    /^(?:这首|那首|这|很|非常|真的|超级|特别|适合|收录)/.test(candidate)
  ) {
    return '';
  }
  return candidate;
}

function extractQueriesFromProseLine(
  rawLine: string,
  allowBareDashPair: boolean,
): string[] {
  const cleanLine = stripProseMarkdown(rawLine);
  if (!cleanLine || HISTORY_OR_CONTEXT_MENTION_RE.test(cleanLine)) {
    return [];
  }

  const out: string[] = [];
  const bookRe = /《([^《》\n]{1,60})》/g;
  for (const match of cleanLine.matchAll(bookRe)) {
    const title = match[1]?.trim() ?? '';
    if (!title) continue;
    const startIdx = match.index ?? 0;
    const endIdx = startIdx + match[0].length;
    const artistBefore = cleanBeforeBracketArtist(cleanLine.slice(0, startIdx));
    if (artistBefore) {
      out.push(`${artistBefore} ${title}`);
      continue;
    }
    const artistAfter = cleanAfterBracketArtist(cleanLine.slice(endIdx));
    if (artistAfter) {
      out.push(`${title} ${artistAfter}`);
      continue;
    }
    out.push(title);
  }

  if (out.length > 0) {
    return out;
  }

  const quotedMatch = cleanLine.match(
    /["“']([^"”'\n]{1,60})["”']\s*(?:[-—–·]|by\b)\s*([^\n:：,，。.!?！？；;(（《》]+?)(?=\s+[-—–]\s+|[:：,，。.!?！？；;(（《》\n]|$)/i,
  );
  if (quotedMatch?.[1] && quotedMatch?.[2]) {
    out.push(`${quotedMatch[1].trim()} ${quotedMatch[2].trim()}`);
    return out;
  }

  if (allowBareDashPair) {
    const bareMatch = cleanLine.match(
      /^([A-Za-z0-9][A-Za-z0-9\s'’&.,!?-]{0,58}?)\s+[-—–]\s+([A-Za-z0-9\u4e00-\u9fff][^\n:：,，。.!?！？；;(（《》]{0,38}?)(?=\s+[-—–]\s+|[:：,，。.!?！？；;(（《》\n]|$)/,
    );
    if (bareMatch?.[1] && bareMatch?.[2]) {
      out.push(`${bareMatch[1].trim()} ${bareMatch[2].trim()}`);
    }
  }

  return out;
}

function pushUniqueProseQueries(
  target: string[],
  seenKeys: Set<string>,
  candidates: string[],
  maxCount = 6,
): void {
  for (const raw of candidates) {
    const normalized = raw.replace(/\s+/g, ' ').trim();
    if (!normalized) continue;
    const key = normalized.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    target.push(normalized);
    if (target.length >= maxCount) return;
  }
}

export function extractMusicQueriesFromProse(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const listLines: string[] = [];
  const otherLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const listMatch = trimmed.match(PROSE_LIST_LINE_RE);
    if (listMatch?.[1]) {
      listLines.push(listMatch[1]);
    } else {
      otherLines.push(trimmed);
    }
  }

  const queries: string[] = [];
  const seenKeys = new Set<string>();

  for (const line of listLines) {
    pushUniqueProseQueries(
      queries,
      seenKeys,
      extractQueriesFromProseLine(line, true),
    );
    if (queries.length >= 6) return queries;
  }

  if (queries.length > 0) {
    return queries;
  }

  for (const line of otherLines) {
    pushUniqueProseQueries(
      queries,
      seenKeys,
      extractQueriesFromProseLine(line, line.length <= 80),
    );
    if (queries.length >= 6) return queries;
  }

  return queries;
}

function inferFallbackIntent(
  userMessage: string | undefined,
  queries: string[],
): AiChatIntent {
  if (queries.length === 0) {
    return 'chat';
  }
  const msg = (userMessage ?? '').trim();
  if (!msg) {
    return 'recommend';
  }
  if (/(?:下一首|插播|接下来放|排在下一首|play\s*next)/i.test(msg)) {
    return 'play_next';
  }
  if (/(?:加入队列|添加到?(?:播放)?(?:列表|队列)|放进队列|add\s+to\s+queue)/i.test(msg)) {
    return 'add_to_queue';
  }
  if (
    /(?:(?:创建|新建|生成|整理|做)(?:一?个|一?份)?.{0,12}歌单|create.{0,12}playlist)/i.test(
      msg,
    )
  ) {
    return 'create_playlist';
  }
  if (
    /(?:播放|放一?首|放这首|来一?首|点一?首|现在听|立刻听|马上听|\bplay\b)/i.test(
      msg,
    ) &&
    !/(?:推荐|几首|多首|两首|三首|四首|五首|类似|适合|风格|清单|歌单|list|recommend)/i.test(
      msg,
    )
  ) {
    return 'play_now';
  }
  return 'recommend';
}

export function parseStructuredAiPlan(
  rawText: string,
  userMessage?: string,
): StructuredAiPlan {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return {
      reply: '我暂时没想好怎么接，换个说法试试？',
      intent: 'chat',
      queries: [],
      followUps: [],
    };
  }

  const candidates: string[] = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    candidates.unshift(fenced[1].trim());
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        continue;
      }
      const reply =
        typeof parsed.reply === 'string' && parsed.reply.trim()
          ? parsed.reply.trim()
          : trimmed;
      const rawIntent =
        typeof parsed.intent === 'string' ? parsed.intent.trim() : 'chat';
      const intent: AiChatIntent = VALID_INTENTS.has(rawIntent as AiChatIntent)
        ? (rawIntent as AiChatIntent)
        : 'chat';
      const queries = Array.isArray(parsed.queries)
        ? parsed.queries
            .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
            .map((q) => q.trim())
            .slice(0, 8)
        : [];
      const rawProvider =
        typeof parsed.chartProvider === 'string'
          ? parsed.chartProvider.trim().toLowerCase()
          : '';
      const chartProvider = VALID_PROVIDERS.has(rawProvider as ProviderId)
        ? (rawProvider as ProviderId)
        : undefined;
      const playlistName =
        typeof parsed.playlistName === 'string' && parsed.playlistName.trim()
          ? parsed.playlistName.trim().slice(0, 80)
          : undefined;
      const followUps = Array.isArray(parsed.followUps)
        ? parsed.followUps
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().slice(0, 40))
            .slice(0, 3)
        : [];

      return {
        reply,
        intent,
        queries,
        ...(chartProvider ? { chartProvider } : {}),
        ...(playlistName ? { playlistName } : {}),
        followUps,
      };
    } catch {
      // try next candidate
    }
  }

  const fallbackQueries = extractMusicQueriesFromProse(trimmed);
  const fallbackIntent = inferFallbackIntent(userMessage, fallbackQueries);
  const normalizedFallbackQueries =
    fallbackIntent === 'play_now' || fallbackIntent === 'play_next'
      ? fallbackQueries.slice(0, 1)
      : fallbackQueries.slice(0, 6);
  const defaultFollowUps =
    normalizedFallbackQueries.length > 0 &&
    (fallbackIntent === 'recommend' || fallbackIntent === 'create_playlist')
      ? ['再来几首类似的', '换个风格推荐']
      : [];

  return {
    reply: trimmed,
    intent: fallbackIntent,
    queries: normalizedFallbackQueries,
    followUps: defaultFollowUps,
  };
}

interface CallModelArgs {
  systemPrompt: string;
  history: AiChatHistoryMessage[];
  userMessage: string;
  structured: boolean;
  thinkingLevelOverride?: GeminiThinkingLevel;
  maxOutputTokens?: number;
}

function buildApiErrorMessage(status: number, rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: { message?: string };
      message?: string;
    };
    const msg = parsed?.error?.message || parsed?.message;
    if (msg) return `模型接口返回 HTTP ${status}: ${msg}`;
  } catch {
    // ignore JSON error
  }
  return `模型接口返回 HTTP ${status}: ${rawBody.slice(0, 220)}`;
}

async function callGeminiApi(
  cfg: ResolvedAiChatConfig,
  args: CallModelArgs,
  fetchImpl: typeof fetch,
): Promise<string> {
  if (!cfg.apiKey) {
    throw new Error('未配置 API Key，请前往「设置 → AI」配置');
  }

  const contents: Array<{ role: 'user' | 'model'; text: string }> = [
    ...args.history.slice(-12).map((h) => ({
      role: (h.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
      text: h.text,
    })),
    { role: 'user', text: args.userMessage },
  ];

  const endpoint = `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent`;
  const thinkingLevel = args.thinkingLevelOverride ?? cfg.thinkingLevel;

  const sendOnce = async (opts: {
    structured: boolean;
    includeThinking: boolean;
  }) => {
    const body = buildGeminiRequestBody({
      systemPrompt: args.systemPrompt,
      contents,
      model: cfg.model,
      thinkingLevel,
      structured: opts.structured,
      includeThinking: opts.includeThinking,
      maxOutputTokens: args.maxOutputTokens,
    });

    return fetchImpl(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.apiKey,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
  };

  let res = await sendOnce({
    structured: args.structured,
    includeThinking: true,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const lower = errText.toLowerCase();
    if (
      res.status === 400 &&
      (lower.includes('thinking') ||
        lower.includes('response_schema') ||
        lower.includes('responseschema'))
    ) {
      res = await sendOnce({
        structured: false,
        includeThinking: false,
      });
    } else {
      throw new Error(buildApiErrorMessage(res.status, errText.replaceAll(cfg.apiKey, '[redacted]')));
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(buildApiErrorMessage(res.status, errText.replaceAll(cfg.apiKey, '[redacted]')));
  }

  const payload = (await res.json()) as unknown;
  const text = extractGeminiCandidateText(payload);
  if (!text) {
    throw new Error('Gemini 未返回文本内容（可能触发安全过滤或模型空响应）。');
  }
  return text;
}

async function callOpenAiCompat(
  cfg: ResolvedAiChatConfig,
  args: CallModelArgs,
  fetchImpl: typeof fetch,
): Promise<string> {
  if (!cfg.apiKey) {
    throw new Error('未配置 API Key，请前往「设置 → AI」配置');
  }

  const messages = [
    { role: 'system', content: args.systemPrompt },
    ...args.history.slice(-12).map((h) => ({
      role: h.role === 'assistant' ? 'assistant' : 'user',
      content: h.text,
    })),
    { role: 'user', content: args.userMessage },
  ];

  const endpoint = cfg.baseUrl.endsWith('/chat/completions')
    ? cfg.baseUrl
    : `${cfg.baseUrl}/chat/completions`;

  const deepSeek = cfg.baseUrl === DEEPSEEK_BASE_URL;
  const maxTokens = args.maxOutputTokens ?? 1200;
  const res = await fetchImpl(endpoint, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.apiKey}`,
    },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      ...(deepSeek && {
        thinking: { type: 'disabled' },
        ...(args.structured && { response_format: { type: 'json_object' } }),
      }),
      ...(cfg.baseUrl === OPENAI_BASE_URL
        ? { max_completion_tokens: maxTokens }
        : { max_tokens: maxTokens }),
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const safeError = errText.replaceAll(cfg.apiKey, '[redacted]');
    throw new Error(buildApiErrorMessage(res.status, safeError));
  }

  const payload = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = payload.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('上游模型返回空响应。');
  }
  return content;
}

function resolveAgyBinary(): string {
  const localBin = path.join(os.homedir(), '.local', 'bin', 'agy');
  if (fs.existsSync(localBin)) return localBin;
  return 'agy';
}

async function callAgyCli(
  cfg: ResolvedAiChatConfig,
  args: CallModelArgs,
): Promise<string> {
  const historyLines = args.history
    .slice(-8)
    .map((h) => `${h.role === 'user' ? '用户' : '助手'}: ${h.text}`)
    .join('\n');

  const prompt = [
    args.systemPrompt,
    historyLines ? `最近对话：\n${historyLines}` : '',
    `用户输入：\n${args.userMessage}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const thinkingLevel = args.thinkingLevelOverride ?? cfg.thinkingLevel;
  const bin = resolveAgyBinary();

  try {
    const { stdout, stderr } = await execFileAsync(
      bin,
      [
        '--print',
        '--model',
        cfg.model,
        '--effort',
        thinkingLevel,
        '--output-format',
        'json',
        '--disable-slash-commands',
        prompt,
      ],
      { timeout: 45_000, maxBuffer: 1024 * 1024 },
    );

    const raw = (stdout || '').trim();
    if (!raw && stderr) {
      throw new Error(stderr.trim());
    }

    try {
      const jsonOut = JSON.parse(raw) as {
        result?: string;
        text?: string;
        content?: string;
        error?: string;
      };
      if (jsonOut.error) throw new Error(jsonOut.error);
      const inner = jsonOut.result || jsonOut.text || jsonOut.content;
      if (typeof inner === 'string' && inner.trim()) {
        return inner.trim();
      }
    } catch {
      // treat raw stdout as plain/json text directly
    }

    if (!raw) {
      throw new Error('agy CLI 未返回任何内容');
    }
    return raw;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.toLowerCase().includes('sign in') ||
      msg.toLowerCase().includes('authenticate') ||
      msg.toLowerCase().includes('login')
    ) {
      throw new Error(
        'agy CLI 未登录，请先运行 `agy` 登录或改用 Gemini API',
      );
    }
    throw new Error(`agy CLI 调用失败: ${msg}`);
  }
}

async function invokeConfiguredModel(
  cfg: ResolvedAiChatConfig,
  args: CallModelArgs,
  fetchImpl: typeof fetch,
): Promise<string> {
  if (cfg.backend === 'gemini-api') {
    return callGeminiApi(cfg, args, fetchImpl);
  }
  if (cfg.backend === 'openai-compat') {
    return callOpenAiCompat(cfg, args, fetchImpl);
  }
  return callAgyCli(cfg, args);
}

function buildMusicSystemPrompt(cfg: ResolvedAiChatConfig): string {
  return [
    '你是 Aoko Music 内置的 AI 音乐搭档 Aoko。',
    `气质与文风：${cfg.personaStyle}。自然像懂音乐的朋友，禁用“咱们”“宝子们”“家人们”等油腻用语，不用浮夸感叹号；简短有观点，重点落在一首歌/一张专辑的听感、编曲质感、时代氛围或情绪切面上。`,
    '',
    '你必须只返回严格的 JSON 对象（不要用 Markdown 代码块包裹），字段如下：',
    '{',
    '  "reply": "给用户看的自然回复，支持轻量 Markdown 与 **加粗**、`《歌名》`、要点列表；不要输出工具名或 JSON 说明。",',
    '  "intent": "chat | recommend | play_now | play_next | add_to_queue | play_chart | explain_current | create_playlist",',
    '  "queries": ["具体的搜索词列表"],',
    '  "chartProvider": "可选，如 qqmusic | ytmusic | apple | bilibili | deezer 或 null",',
    '  "playlistName": "可选，如推荐歌单名称或新建歌单名称，或 null",',
    '  "followUps": ["2到3个简短的后续追问建议，每条不超过14字"]',
    '}',
    '',
    '关键意图判断与曲目规则（务必遵守）：',
    '1. 只有当用户明确下达立即切歌/播放指令（例如“播放… / 放一首… / 我想听… / 换一首 / 帮我切到…”）时才用 play_now；下一首插播用 play_next；加入队列用 add_to_queue。',
    '2. 当用户只是要推荐、找类似风格、聊情绪场景（例如“推荐几首… / 来点适合深夜的歌 / 有没有类似风格的 / 帮我想个歌单”）时，用 recommend（或明确要建歌单时用 create_playlist），前端会展示可交互选歌面板而不强行打断当前播放。',
    '3. 当用户要热歌榜/流行榜时，用 play_chart，chartProvider 可根据偏好填 qqmusic / apple / ytmusic / bilibili / deezer，不限定则填 null。',
    '4. 当用户在询问当前正在播放的歌曲时，用 explain_current，queries 填 []（除非明确同时索要更多相似歌曲）。',
    '5. 【极其重要】只要你推荐、点播或新建歌单（recommend / play_now / play_next / add_to_queue / create_playlist），queries 必须给出真实、准确、跨平台好搜的具体关键词：',
    '   - 单曲点播/插播：1 条，优先格式 "歌名 歌手"；若用户要求“换一首/另一首”，绝对不能再填当前正在播放的那首歌。',
    '   - 泛情绪/流派/场景/歌单推荐：给出 5~6 条具体的 "歌名 歌手" 词条，不要只写一个“适合夜晚的歌”这种泛词！同时给出一句精炼的 playlistName（如 "凌晨两点合成器轻雾"）方便用户一键保存成歌单。',
    '6. 纯聊天/乐理知识问答用 chat，queries 填 []。',
  ].join('\n');
}

function buildContextUserTurn(
  db: M3Database,
  req: AiChatRequest,
): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const parts: string[] = [`当前时间：${hh}:${mm}`];

  const active = req.context?.activeTrack;
  if (active) {
    const statusLabel = req.context?.isPlaying ? '正在播放' : '已暂停';
    const albumPart = active.album ? `（专辑：${active.album}）` : '';
    parts.push(
      `当前曲目（${statusLabel}）：《${active.title}》 - ${active.artists.join(' / ')}${albumPart}`,
    );
  }

  if (req.context?.lyricsSnippet?.trim()) {
    parts.push(`当前歌词片段：\n${req.context.lyricsSnippet.trim().slice(0, 600)}`);
  }

  const historyRows = db.listPlayHistory(8);
  if (historyRows.length > 0) {
    const recentSummary = historyRows
      .slice(0, 8)
      .map((h) => `《${h.title}》-${h.artists.join('/')}`)
      .join('、');
    parts.push(`近期听过：${recentSummary}`);
  }

  const localPlaylists = db.listPlaylists(false);
  if (localPlaylists.length > 0) {
    const names = localPlaylists.map((p) => p.name).slice(0, 12).join('、');
    parts.push(`用户本地歌单：${names}`);
  }

  return `${parts.join('\n')}\n\n用户消息：${req.message.trim()}`;
}

function asksForDifferentTrack(msg: string): boolean {
  return /换|另一|别的|下一首|不要这首|切歌|重新挑/.test(msg);
}

function trackMatchesActive(
  track: CanonicalTrack,
  active?: CanonicalTrack | null,
): boolean {
  if (!active) return false;
  if (track.canonicalId === active.canonicalId) return true;
  return (
    track.title.trim().toLowerCase() === active.title.trim().toLowerCase() &&
    (track.artists[0] ?? '').trim().toLowerCase() ===
      (active.artists[0] ?? '').trim().toLowerCase()
  );
}

function pickBestCandidate(
  candidates: CanonicalTrack[],
  seenCanonicalIds: Set<string>,
  seenNameKeys: Set<string>,
  avoidActive: boolean,
  activeTrack?: CanonicalTrack | null,
): CanonicalTrack | null {
  const pass = (allowExternal: boolean) => {
    for (const t of candidates) {
      if (avoidActive && trackMatchesActive(t, activeTrack)) continue;
      if (seenCanonicalIds.has(t.canonicalId)) continue;
      const nameKey = `${t.title.trim().toLowerCase()}::${(t.artists[0] ?? '').trim().toLowerCase()}`;
      if (seenNameKeys.has(nameKey)) continue;
      const hasDirect = t.sources.some((s) => s.playbackKind !== 'external');
      if (!allowExternal && !hasDirect) continue;
      return t;
    }
    return null;
  };

  return pass(false) ?? pass(true);
}

async function resolveTracksForPlan(
  registry: ProviderRegistry,
  db: M3Database,
  plan: StructuredAiPlan,
  req: AiChatRequest,
): Promise<CanonicalTrack[]> {
  const avoidActive = asksForDifferentTrack(req.message);
  const activeTrack = req.context?.activeTrack;
  const preferredProviders =
    req.context?.preferredProviders && req.context.preferredProviders.length > 0
      ? req.context.preferredProviders
      : undefined;

  const seenCanonicalIds = new Set<string>();
  const seenNameKeys = new Set<string>();
  const resolved: CanonicalTrack[] = [];

  const pushUnique = (t: CanonicalTrack | null) => {
    if (!t) return;
    seenCanonicalIds.add(t.canonicalId);
    seenNameKeys.add(
      `${t.title.trim().toLowerCase()}::${(t.artists[0] ?? '').trim().toLowerCase()}`,
    );
    resolved.push(t);
  };

  if (plan.intent === 'play_chart') {
    const rec = await getRecommendations(registry, db, {
      providers: plan.chartProvider ? [plan.chartProvider] : undefined,
      limitPerShelf: 12,
    }).catch(() => null);
    if (rec && rec.shelves.length > 0) {
      const pool = rec.shelves.flatMap((s) => s.tracks);
      for (const candidate of pool) {
        if (resolved.length >= 8) break;
        const picked = pickBestCandidate(
          [candidate],
          seenCanonicalIds,
          seenNameKeys,
          avoidActive,
          activeTrack,
        );
        pushUnique(picked);
      }
      if (resolved.length > 0) return resolved;
    }
  }

  const queries = plan.queries.slice(0, 6);
  if (queries.length === 0) return [];

  const limitPerQuery = queries.length === 1 ? 6 : 4;
  const searchResults = await Promise.all(
    queries.map((q) =>
      unifiedSearch(registry, db, q, {
        limitPerProvider: limitPerQuery,
        providers: preferredProviders,
        timeoutMs: 6500,
      }).catch(() => null),
    ),
  );

  for (const res of searchResults) {
    if (!res || res.tracks.length === 0) continue;
    const picked = pickBestCandidate(
      res.tracks,
      seenCanonicalIds,
      seenNameKeys,
      avoidActive,
      activeTrack,
    );
    pushUnique(picked);
  }

  return resolved;
}

function buildActionDirective(
  plan: StructuredAiPlan,
  tracks: CanonicalTrack[],
): AiChatActionDirective | undefined {
  if (plan.intent === 'play_now' && tracks.length > 0) {
    return { type: 'play_now', autoExecute: true };
  }
  if (plan.intent === 'play_next' && tracks.length > 0) {
    return { type: 'play_next', autoExecute: true };
  }
  if (plan.intent === 'add_to_queue' && tracks.length > 0) {
    return { type: 'add_to_queue', autoExecute: true };
  }
  if (
    (plan.intent === 'create_playlist' ||
      plan.intent === 'recommend' ||
      plan.intent === 'play_chart') &&
    tracks.length >= 2
  ) {
    return {
      type: 'suggest_playlist',
      autoExecute: false,
      ...(plan.playlistName ? { playlistName: plan.playlistName } : {}),
    };
  }
  return undefined;
}

export async function runAiMusicChat(
  registry: ProviderRegistry,
  db: M3Database,
  req: AiChatRequest,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<AiChatResponse> {
  const startedAt = Date.now();
  const cfg = getStoredAiChatConfig(db);
  const fetchImpl = opts.fetchImpl ?? fetch;

  const systemPrompt = buildMusicSystemPrompt(cfg);
  const userTurn = buildContextUserTurn(db, req);

  const rawText = await invokeConfiguredModel(
    cfg,
    {
      systemPrompt,
      history: req.history ?? [],
      userMessage: userTurn,
      structured: true,
      thinkingLevelOverride: req.thinkingLevel,
      maxOutputTokens: 1200,
    },
    fetchImpl,
  );

  const plan = parseStructuredAiPlan(rawText, req.message);
  const tracks = await resolveTracksForPlan(registry, db, plan, req);
  const action = buildActionDirective(plan, tracks);

  return {
    reply: plan.reply,
    intent: plan.intent,
    tracks,
    ...(action ? { action } : {}),
    followUps: plan.followUps,
    model: cfg.model,
    backend: cfg.backend,
    elapsedMs: Date.now() - startedAt,
  };
}

export async function testAiChatConnection(
  db: M3Database,
  opts: { fetchImpl?: typeof fetch } = {},
): Promise<AiChatTestResult> {
  const startedAt = Date.now();
  const cfg = getStoredAiChatConfig(db);
  const fetchImpl = opts.fetchImpl ?? fetch;

  try {
    const raw = await invokeConfiguredModel(
      cfg,
      {
        systemPrompt: 'Respond with one word: OK',
        history: [],
        userMessage: 'OK',
        structured: false,
        thinkingLevelOverride: 'low',
        maxOutputTokens: 64,
      },
      fetchImpl,
    );
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      model: cfg.model,
      backend: cfg.backend,
      message: `连接成功 (${raw.slice(0, 40)})`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      model: cfg.model,
      backend: cfg.backend,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
