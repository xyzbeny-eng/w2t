import test from 'node:test';
import assert from 'node:assert/strict';
import { isBilibiliVideoUrl, isResolvableVideoPageUrl } from '../src/shared/videoLinks';
import {
  buildBilibiliMpdXml,
  buildBilibiliStreamSources,
  followBilibiliUrlRedirects,
  parseBilibiliIdsFromUrl,
  pickPreferredBilibiliCdnUrl,
  type BilibiliPlayurlPayload,
} from './bilibili';

test('isBilibiliVideoUrl accepts bili.im and bilibili.tv links and rejects spoofed/local URLs', () => {
  assert.equal(isBilibiliVideoUrl('https://bili.im/eDuHznA'), true);
  assert.equal(isBilibiliVideoUrl('https://www.bilibili.tv/en/video/4799974900636160'), true);
  assert.equal(isBilibiliVideoUrl('https://m.bilibili.tv/en/play/1001/2002'), true);
  assert.equal(isResolvableVideoPageUrl('https://bili.im/eDuHznA'), true);

  assert.equal(isBilibiliVideoUrl('https://evilbilibili.tv/en/video/1234'), false);
  assert.equal(isBilibiliVideoUrl('https://bili.im.evil.com/abc'), false);
  assert.equal(isBilibiliVideoUrl('http://localhost:3000/video/1234'), false);
  assert.equal(isBilibiliVideoUrl('https://www.bilibili.tv/'), false);
  assert.equal(isBilibiliVideoUrl('javascript:alert(1)'), false);
});

test('parseBilibiliIdsFromUrl extracts UGC aid and OGV ep_id', () => {
  assert.deepEqual(
    parseBilibiliIdsFromUrl('https://www.bilibili.tv/en/video/4799974900636160?s_locale=en_US'),
    { aid: '4799974900636160' },
  );
  assert.deepEqual(
    parseBilibiliIdsFromUrl('https://www.bilibili.tv/en/play/37991/1234567'),
    { epId: '1234567' },
  );
  assert.equal(parseBilibiliIdsFromUrl('https://bili.im/eDuHznA'), null);
});

test('pickPreferredBilibiliCdnUrl prefers bilivideo.com backup mirror over Akamai 403 mirror', () => {
  const picked = pickPreferredBilibiliCdnUrl({
    url: 'https://upos-bstar1-mirrorakam.akamaized.net/test.m4s?tok=1',
    backup_url: ['https://upos-sz-mirrorcosbstar1.bilivideo.com/test.m4s?tok=2'],
  });
  assert.equal(picked, 'https://upos-sz-mirrorcosbstar1.bilivideo.com/test.m4s?tok=2');

  const blocked = pickPreferredBilibiliCdnUrl({
    url: 'http://127.0.0.1/internal.m4s',
    backup_url: ['https://evil.example.com/clip.m4s'],
  });
  assert.equal(blocked, null);
});

test('buildBilibiliStreamSources ranks H.264 before HEVC and generates MPD & compat URLs', () => {
  const payload: BilibiliPlayurlPayload = {
    duration: 125_000,
    video: [
      {
        stream_info: { quality: 16, desc_words: '360P' },
        video_resource: {
          quality: 16,
          codecs: 'hvc1.1.6.L120.90',
          width: 360,
          height: 640,
          bandwidth: 220_000,
          backup_url: ['https://upos-sz-mirrorcosbstar1.bilivideo.com/hevc.m4s'],
          segment_base: { range: '0-900', index_range: '901-5000' },
        },
      },
      {
        stream_info: { quality: 16, desc_words: '360P' },
        video_resource: {
          quality: 16,
          codecs: 'avc1.64001E',
          width: 360,
          height: 640,
          bandwidth: 295_000,
          backup_url: ['https://upos-sz-mirrorcosbstar1.bilivideo.com/h264.m4s?a=1&b=2'],
          segment_base: { range: '0-963', index_range: '964-11795' },
        },
      },
    ],
    audio_resource: [
      {
        quality: 30216,
        codecs: 'mp4a.40.2',
        bandwidth: 64_000,
        backup_url: ['https://upos-sz-mirrorcosbstar1.bilivideo.com/audio.m4s?x=1&y=2'],
        segment_base: { range: '0-824', index_range: '825-11656' },
      },
    ],
  };

  const sources = buildBilibiliStreamSources({ aid: '4799974900636160' }, payload);
  assert.equal(sources.length, 2);
  assert.equal(sources[0].codec, 'H.264');
  assert.equal(sources[0].isDash, true);
  assert.equal(sources[0].url, '/api/bilibili/stream.mpd?aid=4799974900636160&qn=16');
  assert.equal(sources[0].compatUrl, '/api/bilibili/compat?aid=4799974900636160&qn=16');
  assert.equal(sources[0].durationSec, 125);

  const mpd = buildBilibiliMpdXml(payload, 16);
  assert.ok(mpd.includes('codecs="avc1.64001E"'));
  assert.ok(mpd.includes('codecs="mp4a.40.2"'));
  assert.ok(mpd.includes('indexRange="964-11795"'));
  assert.ok(mpd.includes('range="0-963"'));
  assert.ok(mpd.includes('/api/media-proxy?u=https%3A%2F%2Fupos-sz-mirrorcosbstar1.bilivideo.com%2Fh264.m4s%3Fa%3D1%26b%3D2&amp;r=https%3A%2F%2Fwww.bilibili.tv%2F'));
});

test('followBilibiliUrlRedirects resolves bili.im short link and rejects off-host redirect', async () => {
  const okFetch = (async () =>
    new Response(null, {
      status: 302,
      headers: {
        location: 'https://www.bilibili.tv/en/video/4799974900636160?s_locale=en_US',
      },
    })) as typeof fetch;

  const resolved = await followBilibiliUrlRedirects('https://bili.im/eDuHznA', okFetch);
  assert.deepEqual(resolved.ids, { aid: '4799974900636160' });

  const evilFetch = (async () =>
    new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1/admin' },
    })) as typeof fetch;

  await assert.rejects(
    () => followBilibiliUrlRedirects('https://bili.im/bad', evilFetch),
    /unsupported host/,
  );
});
