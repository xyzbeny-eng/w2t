import test from 'node:test';
import assert from 'node:assert/strict';
import { isFacebookVideoUrl } from '../src/shared/videoLinks';
import {
  decodeHtmlEntities,
  extractFacebookVideoFromHtml,
  resolveFacebookVideo,
} from './facebook';

test('isFacebookVideoUrl allows official Facebook video/share links and rejects spoofed or local URLs', () => {
  assert.equal(isFacebookVideoUrl('https://www.facebook.com/share/v/1JgStLFvRP/'), true);
  assert.equal(isFacebookVideoUrl('https://www.facebook.com/reel/1464310356755142/'), true);
  assert.equal(isFacebookVideoUrl('https://m.facebook.com/watch/?v=123456'), true);
  assert.equal(isFacebookVideoUrl('https://fb.watch/abcd1234/'), true);

  assert.equal(isFacebookVideoUrl('https://evilfacebook.com/share/v/123'), false);
  assert.equal(isFacebookVideoUrl('https://facebook.com.evil.com/reel/123'), false);
  assert.equal(isFacebookVideoUrl('http://localhost:3000/reel/123'), false);
  assert.equal(isFacebookVideoUrl('https://www.facebook.com/'), false);
  assert.equal(isFacebookVideoUrl('javascript:alert(1)'), false);
});

test('decodeHtmlEntities decodes hex, decimal, and named HTML entities', () => {
  assert.equal(
    decodeHtmlEntities('228K views &#xb7; Pel&#xed;cula &amp; Friends &quot;HD&quot; &#x1f3a5;'),
    '228K views · Película & Friends "HD" 🎥',
  );
});

test('extractFacebookVideoFromHtml extracts HD/SD fbcdn MP4 URLs, title, and poster', () => {
  const html = `
    <html>
      <head>
        <meta property="og:url" content="https://www.facebook.com/clipspelicula/videos/sample/1464310356755142/" />
        <meta property="og:title" content="228K views &#xb7; 2.1K reactions | Pel&#xed;cula que vale la pena ver | Clips" />
        <meta property="og:image" content="https://scontent-tpe1-1.xx.fbcdn.net/v/thumb.jpg?a=1&amp;b=2" />
      </head>
      <body>
        <script>
          {"browser_native_hd_url":"https:\\/\\/video-tpe1-1.xx.fbcdn.net\\/o1\\/hd.mp4?tok=1","browser_native_sd_url":"https:\\/\\/video-tpe1-1.xx.fbcdn.net\\/o1\\/sd.mp4?tok=2"}
        </script>
      </body>
    </html>
  `;

  const result = extractFacebookVideoFromHtml(html, 'https://www.facebook.com/share/v/1JgStLFvRP/');
  assert.equal(result.provider, 'facebook');
  assert.equal(result.title, 'Película que vale la pena ver | Clips');
  assert.equal(result.poster, 'https://scontent-tpe1-1.xx.fbcdn.net/v/thumb.jpg?a=1&b=2');
  assert.equal(result.sources.length, 2);
  assert.equal(result.sources[0].quality, 'HD');
  assert.equal(result.sources[0].url, 'https://video-tpe1-1.xx.fbcdn.net/o1/hd.mp4?tok=1');
  assert.equal(result.sources[1].quality, 'SD');
  assert.equal(result.sources[1].url, 'https://video-tpe1-1.xx.fbcdn.net/o1/sd.mp4?tok=2');
  assert.ok(result.sources[0].proxiedUrl.startsWith('/api/media-proxy?u='));
});

test('extractFacebookVideoFromHtml rejects non-fbcdn or http stream URLs and login walls', () => {
  const spoofedHtml = `
    <script>
      {"browser_native_hd_url":"http:\\/\\/127.0.0.1:8080\\/secret.mp4","browser_native_sd_url":"https:\\/\\/evil.example.com\\/v.mp4"}
    </script>
  `;
  assert.throws(
    () => extractFacebookVideoFromHtml(spoofedHtml, 'https://www.facebook.com/reel/123'),
    /Could not extract/,
  );

  const loginHtml = `<html><body><form id="login_form"><input name="email" /></form></body></html>`;
  assert.throws(
    () => extractFacebookVideoFromHtml(loginHtml, 'https://www.facebook.com/reel/123'),
    /requires login or is private/,
  );
});

test('resolveFacebookVideo follows safe Facebook redirect and blocks off-host redirects', async () => {
  let callCount = 0;
  const okFetch = (async (url: string | URL | Request) => {
    callCount += 1;
    if (String(url).includes('/share/v/')) {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://www.facebook.com/reel/999/' },
      });
    }
    return new Response(
      '{"browser_native_sd_url":"https:\\/\\/video-tpe1-1.xx.fbcdn.net\\/o1\\/clip.mp4"}',
      { status: 200, headers: { 'content-type': 'text/html' } },
    );
  }) as typeof fetch;

  const resolved = await resolveFacebookVideo('https://www.facebook.com/share/v/abc/', okFetch);
  assert.equal(callCount, 2);
  assert.equal(resolved.sources.length, 1);
  assert.equal(resolved.sources[0].url, 'https://video-tpe1-1.xx.fbcdn.net/o1/clip.mp4');

  const evilRedirectFetch = (async () =>
    new Response(null, {
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
    })) as typeof fetch;

  await assert.rejects(
    () => resolveFacebookVideo('https://www.facebook.com/share/v/bad/', evilRedirectFetch),
    /unsupported host/,
  );
});
