import type { ProviderId } from '@m3/shared';
import { extractQQUin, hasQQAuth } from './qqmusic.js';
import { extractCookieValue } from './ytmusic.js';

function unwrapCurlText(raw: string): string {
  return raw.replace(/\\\r?\n/g, ' ').replace(/\^\r?\n/g, ' ').trim();
}

function extractHeaderFromInput(input: string, headerName: string): string | null {
  const escaped = headerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // 1. cURL -H / --header 'Name: Value'
  const curlHeaderRe = new RegExp(
    `(?:^|\\s)(?:-H|--header)\\s+(['"])${escaped}\\s*:\\s*([\\s\\S]*?)\\1`,
    'i',
  );
  const curlMatch = input.match(curlHeaderRe);
  if (curlMatch?.[2]?.trim()) {
    return curlMatch[2].trim();
  }

  // 2. Plain multi-line header format "Name: Value"
  const lineHeaderRe = new RegExp(`^${escaped}\\s*:\\s*(.+)$`, 'im');
  const lineMatch = input.match(lineHeaderRe);
  if (lineMatch?.[1]?.trim()) {
    return lineMatch[1].trim();
  }

  return null;
}

function extractCookieFromInput(rawInput: string): string {
  const unwrapped = unwrapCurlText(rawInput);
  if (!unwrapped) return '';

  const bMatch = unwrapped.match(/(?:^|\s)(?:-b|--cookie)\s+(['"])([\s\S]*?)\1/i);
  if (bMatch?.[2]?.trim()) {
    return bMatch[2].trim();
  }

  const headerCookie = extractHeaderFromInput(rawInput, 'cookie');
  if (headerCookie) {
    return headerCookie;
  }

  // Fallback for raw cookie strings pasted directly
  if (!/^curl\b/i.test(unwrapped) && unwrapped.includes('=')) {
    return unwrapped.replace(/\r?\n+/g, '; ').trim();
  }

  return '';
}

export function parsePastedAuthInput(
  provider: ProviderId,
  rawInput: string,
): { ok: true; credentials: Record<string, string> } | { ok: false; error: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '请先粘贴 Cookie 或 cURL 内容' };
  }

  const unwrapped = unwrapCurlText(trimmed);
  const cookie = extractCookieFromInput(trimmed);

  if (provider === 'qqmusic') {
    if (!cookie || !hasQQAuth({ cookie })) {
      return {
        ok: false,
        error: '未检测到 qm_keyst 或 qqmusic_key，请确认登录后复制完整 Cookie/cURL',
      };
    }
    const uin = extractQQUin(cookie);
    return {
      ok: true,
      credentials: uin ? { cookie, uin } : { cookie },
    };
  }

  if (provider === 'bilibili') {
    if (!cookie || !/(?:^|;\s*)SESSDATA=[^;\s]+/i.test(cookie)) {
      return {
        ok: false,
        error: '未检测到 SESSDATA，请确认登录后复制完整 Cookie/cURL',
      };
    }
    return { ok: true, credentials: { cookie } };
  }

  if (provider === 'ytmusic') {
    const hasSapisid = Boolean(
      cookie &&
        (extractCookieValue(cookie, 'SAPISID') ||
          extractCookieValue(cookie, '__Secure-3PAPISID') ||
          extractCookieValue(cookie, '__Secure-1PAPISID')),
    );
    const hasSession = Boolean(
      cookie &&
        (extractCookieValue(cookie, 'SID') ||
          extractCookieValue(cookie, '__Secure-3PSID') ||
          extractCookieValue(cookie, '__Secure-1PSID') ||
          extractCookieValue(cookie, 'LOGIN_INFO')),
    );
    if (!hasSapisid || !hasSession) {
      return {
        ok: false,
        error:
          'Cookie 不完整：需包含完整请求头（含 SAPISID、SID/__Secure-3PSID 等），请在 F12 网络面板右键请求选择「复制为 cURL」后整段粘贴',
      };
    }
    return { ok: true, credentials: { cookie } };
  }

  if (provider === 'apple') {
    const credentials: Record<string, string> = {};

    const authHeader = extractHeaderFromInput(trimmed, 'authorization');
    if (authHeader) {
      const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
      if (bearer) credentials.developerToken = bearer;
    }
    if (!credentials.developerToken) {
      const jwtMatch = unwrapped.match(
        /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/,
      );
      if (jwtMatch?.[0]) {
        credentials.developerToken = jwtMatch[0];
      }
    }

    const mutHeader = extractHeaderFromInput(trimmed, 'media-user-token');
    if (mutHeader) {
      credentials.mediaUserToken = mutHeader;
    } else if (cookie) {
      const fromCookie = extractCookieValue(cookie, 'media-user-token');
      if (fromCookie) credentials.mediaUserToken = fromCookie;
    }

    if (!credentials.mediaUserToken && !credentials.developerToken) {
      return {
        ok: false,
        error: '未检测到 Media-User-Token 或 Bearer Token，请在 music.apple.com 复制 cURL',
      };
    }
    return { ok: true, credentials };
  }

  if (cookie) {
    return { ok: true, credentials: { cookie } };
  }
  return { ok: false, error: '无法解析凭据内容' };
}
