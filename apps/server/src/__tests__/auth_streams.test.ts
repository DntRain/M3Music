import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  normalizeTrackText,
  pickPrimarySource,
  type SourceVariant,
} from '@m3/shared';
import {
  parseAppleTtmlLyrics,
  parseAppleTtmlTimeMs,
} from '../providers/apple.js';
import { parsePastedAuthInput } from '../providers/auth_parser.js';
import { extractQQUin, hasQQAuth } from '../providers/qqmusic.js';
import { ProviderRegistry } from '../providers/registry.js';
import { isAllowedImageHost } from '../routes/api.js';
import {
  computeSapisidHash,
  extractCookieValue,
  hasYtmOAuth,
  ytMusicProvider,
} from '../providers/ytmusic.js';
import { M3Database } from '../storage/db.js';

test('parseAppleTtmlTimeMs supports mm:ss.mmm, hh:mm:ss.mmm, and Xs formats', () => {
  assert.equal(parseAppleTtmlTimeMs('01:02.500'), 62_500);
  assert.equal(parseAppleTtmlTimeMs('1:00:05.250'), 3_605_250);
  assert.equal(parseAppleTtmlTimeMs('12.345s'), 12_345);
});

test('parseAppleTtmlLyrics extracts synced lines, syllable spans, and translations', () => {
  const ttml = `
    <tt>
      <body>
        <div>
          <p begin="00:12.340" end="00:15.000"><span>窗外的</span> <span>麻雀</span><span ttm:role="x-translation" xml:lang="en">Sparrows outside</span></p>
          <p begin="16.5s" end="20.0s">在电线杆上多嘴</p>
        </div>
      </body>
    </tt>
  `;
  const lines = parseAppleTtmlLyrics(ttml);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0], {
    timeMs: 12_340,
    text: '窗外的 麻雀',
    translation: 'Sparrows outside',
  });
  assert.deepEqual(lines[1], {
    timeMs: 16_500,
    text: '在电线杆上多嘴',
  });
});

test('extractCookieValue and computeSapisidHash format valid Google auth headers', () => {
  const cookie = 'SID=abc; SAPISID=xyz123/456; OTHER=1=2';
  assert.equal(extractCookieValue(cookie, 'SAPISID'), 'xyz123/456');
  assert.equal(extractCookieValue(cookie, 'OTHER'), '1=2');
  assert.equal(extractCookieValue(cookie, 'MISSING'), null);

  const ts = 1_700_000_000;
  const expectedDigest = crypto
    .createHash('sha1')
    .update(`${ts} xyz123/456 https://music.youtube.com`)
    .digest('hex');
  assert.equal(
    computeSapisidHash('xyz123/456', 'https://music.youtube.com', ts),
    `SAPISIDHASH ${ts}_${expectedDigest}`,
  );
});

test('extractQQUin and hasQQAuth normalize o-prefixed cookies and detect keyst', () => {
  assert.equal(extractQQUin('uin=o012345678; qm_keyst=abc'), '12345678');
  assert.equal(extractQQUin('p_uin=o987654321; qqmusic_key=def'), '987654321');
  assert.equal(extractQQUin('uin=o01234', '555666'), '555666');
  assert.equal(hasQQAuth({ cookie: 'uin=o123; qm_keyst=token' }), true);
  assert.equal(hasQQAuth({ cookie: 'uin=o123' }), false);
});

test('pickPrimarySource prioritizes direct > musickit > youtube > preview > external', () => {
  const base: Omit<SourceVariant, 'provider' | 'playbackKind'> = {
    providerTrackId: 'id1',
    title: 'Song',
    artists: ['Artist'],
  };
  assert.equal(
    pickPrimarySource([
      { ...base, provider: 'qqmusic', playbackKind: 'external' },
      { ...base, provider: 'apple', playbackKind: 'musickit' },
      { ...base, provider: 'ytmusic', playbackKind: 'youtube' },
    ]),
    'apple',
  );
  assert.equal(
    pickPrimarySource([
      { ...base, provider: 'apple', playbackKind: 'musickit' },
      { ...base, provider: 'bilibili', playbackKind: 'direct' },
    ]),
    'bilibili',
  );
});

test('parsePastedAuthInput extracts cookies and headers from cURL and raw text', () => {
  const qqCurl = `curl 'https://u.y.qq.com/cgi-bin/musicu.fcg' -H 'cookie: uin=o012345; qm_keyst=abc123'`;
  const qqParsed = parsePastedAuthInput('qqmusic', qqCurl);
  assert.equal(qqParsed.ok, true);
  if (qqParsed.ok) {
    assert.equal(qqParsed.credentials.cookie, 'uin=o012345; qm_keyst=abc123');
    assert.equal(qqParsed.credentials.uin, '12345');
  }

  const qqRaw = parsePastedAuthInput('qqmusic', 'uin=o999; qqmusic_key=xyz');
  assert.equal(qqRaw.ok, true);
  if (qqRaw.ok) {
    assert.equal(qqRaw.credentials.uin, '999');
  }

  const biliCurl = `curl 'https://api.bilibili.com/x/web-interface/nav' -b 'SESSDATA=sess_abc; DedeUserID=99'`;
  const biliParsed = parsePastedAuthInput('bilibili', biliCurl);
  assert.equal(biliParsed.ok, true);
  if (biliParsed.ok) {
    assert.equal(
      biliParsed.credentials.cookie,
      'SESSDATA=sess_abc; DedeUserID=99',
    );
  }

  const ytMultiline = [
    "curl 'https://music.youtube.com/youtubei/v1/browse' \\",
    "  -H 'origin: https://music.youtube.com' \\",
    "  -H 'cookie: SID=123; SAPISID=sapi_999; HSID=456'",
  ].join('\n');
  const ytParsed = parsePastedAuthInput('ytmusic', ytMultiline);
  assert.equal(ytParsed.ok, true);
  if (ytParsed.ok) {
    assert.equal(
      ytParsed.credentials.cookie,
      'SID=123; SAPISID=sapi_999; HSID=456',
    );
  }

  const appleCurl = [
    "curl 'https://amp-api.music.apple.com/v1/me/storefront' \\",
    "  -H 'authorization: Bearer eyJhbGciOiJFUzI1NiJ9.payload.sig' \\",
    "  -H 'media-user-token: mut_token_123'",
  ].join('\n');
  const appleParsed = parsePastedAuthInput('apple', appleCurl);
  assert.equal(appleParsed.ok, true);
  if (appleParsed.ok) {
    assert.equal(
      appleParsed.credentials.developerToken,
      'eyJhbGciOiJFUzI1NiJ9.payload.sig',
    );
    assert.equal(appleParsed.credentials.mediaUserToken, 'mut_token_123');
  }

  const ytIncomplete = parsePastedAuthInput('ytmusic', 'SAPISID=abc; SSID=def');
  assert.equal(ytIncomplete.ok, false);

  const invalid = parsePastedAuthInput('qqmusic', 'invalid');
  assert.equal(invalid.ok, false);
});

test('hasYtmOAuth and ytMusicProvider.getAccountSummary detect OAuth tokens', () => {
  assert.equal(hasYtmOAuth({}), false);
  assert.equal(hasYtmOAuth({ oauthAccessToken: 'ya29.abc' }), true);
  assert.equal(hasYtmOAuth({ oauthRefreshToken: '1//xyz' }), true);

  assert.deepEqual(
    ytMusicProvider.getAccountSummary?.({ oauthAccessToken: 'ya29.abc' }),
    { loggedIn: true, displayName: 'Google 账号', detail: 'OAuth' },
  );
  assert.deepEqual(
    ytMusicProvider.getAccountSummary?.({
      oauthAccessToken: 'ya29.abc',
      accountName: 'Alice',
      accountDetail: 'OAuth',
    }),
    { loggedIn: true, displayName: 'Alice', detail: 'OAuth' },
  );
  assert.deepEqual(
    ytMusicProvider.getAccountSummary?.({
      oauthAccessToken: 'ya29.abc',
      cookie: 'SAPISID=xyz',
      accountName: 'Alice',
      accountDetail: 'OAuth',
    }),
    { loggedIn: true, displayName: 'Alice', detail: 'OAuth · Cookie' },
  );
});

test('ProviderRegistry redacts OAuth tokens in listPublicStates', () => {
  const db = new M3Database(':memory:');
  const registry = new ProviderRegistry(db);
  registry.updateConfig('ytmusic', true, {
    clientId: 'client-id-123',
    clientSecret: 'secret-xyz',
    oauthAccessToken: 'ya29.secret-access',
    oauthRefreshToken: '1//secret-refresh',
  });

  const states = registry.listPublicStates();
  const yt = states.find((s) => s.manifest.id === 'ytmusic');
  assert.ok(yt);
  assert.equal(yt.config.clientId, 'client-id-123');
  assert.equal(yt.config.clientSecret, '••••••••');
  assert.equal(yt.config.oauthAccessToken, '••••••••');
  assert.equal(yt.config.oauthRefreshToken, '••••••••');
});

test('normalizeTrackText strips Chinese featuring suffix for canonical matching', () => {
  assert.equal(
    normalizeTrackText('Fortnight（合作音乐人：Post Malone）'),
    'fortnight',
  );
  assert.equal(
    normalizeTrackText('Fortnight（合作音乐人：Post Malone）'),
    normalizeTrackText('Fortnight (feat. Post Malone)'),
  );
});

test('isAllowedImageHost permits YouTube Music cover hosts and rejects arbitrary domains', () => {
  assert.equal(isAllowedImageHost('yt3.googleusercontent.com'), true);
  assert.equal(isAllowedImageHost('yt3.ggpht.com'), true);
  assert.equal(isAllowedImageHost('i9.ytimg.com'), true);
  assert.equal(isAllowedImageHost('evil.example.com'), false);
});
