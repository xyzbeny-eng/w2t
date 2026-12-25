import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPrivateIpAddress,
  resolveDashProxySegmentUrl,
  rewriteDashManifest,
  rewriteHlsPlaylist,
  validateExternalUrlSyntax,
} from './security';

test('isPrivateIpAddress blocks loopback, private, and link-local addresses', () => {
  assert.equal(isPrivateIpAddress('127.0.0.1'), true);
  assert.equal(isPrivateIpAddress('10.0.0.5'), true);
  assert.equal(isPrivateIpAddress('172.16.4.1'), true);
  assert.equal(isPrivateIpAddress('192.168.1.10'), true);
  assert.equal(isPrivateIpAddress('169.254.169.254'), true);
  assert.equal(isPrivateIpAddress('::1'), true);
  assert.equal(isPrivateIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIpAddress('8.8.8.8'), false);
  assert.equal(isPrivateIpAddress('104.21.12.3'), false);
});

test('validateExternalUrlSyntax blocks non-http schemes and internal hosts', () => {
  assert.equal(validateExternalUrlSyntax('javascript:alert(1)'), null);
  assert.equal(validateExternalUrlSyntax('http://localhost:3000/api'), null);
  assert.equal(validateExternalUrlSyntax('http://127.0.0.1/secret'), null);
  assert.equal(validateExternalUrlSyntax('http://metadata.google.internal/computeMetadata'), null);
  assert.ok(validateExternalUrlSyntax('https://cdn.example.com/movie.m3u8'));
});

test('rewriteHlsPlaylist rewrites segment and key URIs through media-proxy', () => {
  const input = [
    '#EXTM3U',
    '#EXT-X-KEY:METHOD=AES-128,URI="keys/enc.key"',
    'seg_001.ts',
    'https://edge.example.com/seg_002.ts',
  ].join('\n');

  const out = rewriteHlsPlaylist(input, 'https://cdn.example.com/stream/index.m3u8', {
    cookie: 'sign=abc',
    referer: 'https://apig.inmoviebox.com/',
  });

  assert.ok(out.includes('/api/media-proxy?u=https%3A%2F%2Fcdn.example.com%2Fstream%2Fkeys%2Fenc.key'));
  assert.ok(out.includes('/api/media-proxy?u=https%3A%2F%2Fcdn.example.com%2Fstream%2Fseg_001.ts'));
  assert.ok(out.includes('/api/media-proxy?u=https%3A%2F%2Fedge.example.com%2Fseg_002.ts'));
  assert.ok(out.includes('c=sign%3Dabc'));
});

test('rewriteDashManifest rewrites SegmentTemplate placeholders cleanly and escapes XML ampersands', () => {
  const mpd = `<?xml version="1.0" encoding="utf-8"?>
<MPD type="static">
  <Period id="0">
    <BaseURL>https://sbcdn5.hakunaymatata.com/low/480p/123/</BaseURL>
    <AdaptationSet contentType="video">
      <Representation id="1" codecs="hev1.1.6.L90.90">
        <SegmentTemplate initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1" />
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

  const out = rewriteDashManifest(mpd, 'https://sbcdn5.hakunaymatata.com/low/480p/123/index.mpd', {
    cookie: 'sign=xyz',
  });

  assert.equal(out.includes('<BaseURL>'), false);
  assert.ok(
    out.includes(
      'initialization="/api/media-proxy?base=https%3A%2F%2Fsbcdn5.hakunaymatata.com%2Flow%2F480p%2F123%2F&amp;c=sign%3Dxyz&amp;seg=init-stream$RepresentationID$.m4s"',
    ),
  );
  assert.ok(
    out.includes(
      'media="/api/media-proxy?base=https%3A%2F%2Fsbcdn5.hakunaymatata.com%2Flow%2F480p%2F123%2F&amp;c=sign%3Dxyz&amp;seg=chunk-stream$RepresentationID$-$Number%05d$.m4s"',
    ),
  );
});

test('resolveDashProxySegmentUrl safely resolves valid segments and rejects path traversal', () => {
  const valid = resolveDashProxySegmentUrl(
    'https://sbcdn5.hakunaymatata.com/low/480p/123/',
    'chunk-stream1-00042.m4s',
  );
  assert.equal(valid, 'https://sbcdn5.hakunaymatata.com/low/480p/123/chunk-stream1-00042.m4s');

  assert.throws(() =>
    resolveDashProxySegmentUrl('https://sbcdn5.hakunaymatata.com/low/480p/123/', '../secret.txt'),
  );
  assert.throws(() =>
    resolveDashProxySegmentUrl('http://127.0.0.1/private/', 'chunk-stream1-00001.m4s'),
  );
});

test('rewriteDashManifest preserves query params on live DASH SegmentTemplate URLs while keeping $Time$/$RepresentationID$', () => {
  const mpd = `<?xml version="1.0"?>
<MPD type="dynamic">
  <Period id="0">
    <AdaptationSet id="1">
      <SegmentTemplate
        timescale="1000"
        media="fragment-$Time$-$RepresentationID$.m4s?JITPTrackType=20&amp;AuthInfo=abc%2Bdef&amp;IASHttpSessionId=OTT123"
        initialization="init-$RepresentationID$.mp4?JITPTrackType=23&amp;AuthInfo=abc%2Bdef"
        startNumber="1" />
    </AdaptationSet>
  </Period>
</MPD>`;

  const out = rewriteDashManifest(
    mpd,
    'http://136.239.173.2:6610/001/2/ch00000090990000001286/manifest.mpd?AuthInfo=abc',
    {},
  );

  const mediaMatch = out.match(/media="([^"]+)"/);
  assert.ok(mediaMatch);
  const decodedAttr = mediaMatch[1].replace(/&amp;/g, '&');
  assert.ok(decodedAttr.includes('fragment-$Time$-$RepresentationID$.m4s'));
  const parsed = new URL(`http://localhost${decodedAttr}`);
  const simulatedSeg = parsed.searchParams.get('seg')!;
  assert.equal(
    simulatedSeg,
    'fragment-$Time$-$RepresentationID$.m4s?JITPTrackType=20&AuthInfo=abc%2Bdef&IASHttpSessionId=OTT123',
  );

  const resolvedSegUrl = resolveDashProxySegmentUrl(
    parsed.searchParams.get('base')!,
    simulatedSeg.replace('$Time$', '310425520482').replace('$RepresentationID$', 'f1-v1-x3'),
  );
  assert.equal(
    resolvedSegUrl,
    'http://136.239.173.2:6610/001/2/ch00000090990000001286/fragment-310425520482-f1-v1-x3.m4s?JITPTrackType=20&AuthInfo=abc%2Bdef&IASHttpSessionId=OTT123',
  );
});


