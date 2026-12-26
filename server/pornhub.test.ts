import assert from 'node:assert/strict';
import test from 'node:test';
import { isPornhubVideoUrl, isResolvableVideoPageUrl } from '../src/shared/videoLinks';
import { extractPornhubVideoFromHtml } from './pornhub';

test('isPornhubVideoUrl validates official Pornhub video URLs and rejects spoofed hosts', () => {
  assert.equal(
    isPornhubVideoUrl('https://www.pornhub.com/view_video.php?viewkey=69f76e31cb867'),
    true,
  );
  assert.equal(
    isPornhubVideoUrl('https://m.pornhub.com/view_video.php?viewkey=abc123'),
    true,
  );
  assert.equal(isPornhubVideoUrl('https://www.pornhub.com/embed/69f76e31cb867'), true);
  assert.equal(
    isResolvableVideoPageUrl('https://www.pornhub.com/view_video.php?viewkey=69f76e31cb867'),
    true,
  );

  assert.equal(
    isPornhubVideoUrl('https://evilpornhub.com/view_video.php?viewkey=69f76e31cb867'),
    false,
  );
  assert.equal(
    isPornhubVideoUrl('https://pornhub.com.evil.net/view_video.php?viewkey=69f76e31cb867'),
    false,
  );
  assert.equal(isPornhubVideoUrl('https://www.pornhub.com/'), false);
});

test('extractPornhubVideoFromHtml extracts title, poster, and proxied HLS sources', () => {
  const sampleHtml = `
    <html>
      <head>
        <meta property="og:title" content="Sample Clip - Pornhub.com" />
        <meta property="og:image" content="https://pix-cdn77.phncdn.com/thumb/sample.jpg" />
        <meta property="og:url" content="https://www.pornhub.com/view_video.php?viewkey=69f76e31cb867" />
      </head>
      <body>
        <script>
          var flashvars_1 = {
            "mediaDefinitions": [
              {"format":"hls","quality":"480","videoUrl":"https:\\/\\/ev-h.phncdn.com\\/hls\\/480P.mp4\\/master.m3u8?validfrom=1"},
              {"format":"hls","quality":"1080","videoUrl":"https:\\/\\/ev-h.phncdn.com\\/hls\\/1080P.mp4\\/master.m3u8?validfrom=1"},
              {"format":"mp4","quality":[],"videoUrl":"https:\\/\\/www.pornhub.com\\/video\\/get_media?s=abc"}
            ]
          };
        </script>
      </body>
    </html>
  `;

  const resolved = extractPornhubVideoFromHtml(
    sampleHtml,
    'https://www.pornhub.com/view_video.php?viewkey=69f76e31cb867',
  );
  assert.equal(resolved.title, 'Sample Clip');
  assert.equal(resolved.poster, 'https://pix-cdn77.phncdn.com/thumb/sample.jpg');
  assert.equal(resolved.sources.length, 2);
  assert.equal(resolved.sources[0].quality, '1080p');
  assert.equal(resolved.sources[0].isHls, true);
  assert.ok(resolved.sources[0].proxiedUrl.startsWith('/api/media-proxy?'));
});
