import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CustomCatalogStore,
  extractMetadataFromHtml,
  isValidCustomCategory,
  toProxiedPosterUrl,
} from './customCatalog';

test('extractMetadataFromHtml extracts og:image, relative URLs, and decoded og:title', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Midnight &amp; Rain — Director&#39;s Cut" />
        <meta property="og:image" content="/images/banner-01.jpg?v=2&amp;w=1280" />
      </head>
    </html>
  `;
  const result = extractMetadataFromHtml(html, 'https://example.com/watch/123');
  assert.equal(result.title, "Midnight & Rain — Director's Cut");
  assert.equal(result.bannerUrl, 'https://example.com/images/banner-01.jpg?v=2&w=1280');
});

test('extractMetadataFromHtml falls back to twitter:image and rejects unsafe schemes or local IPs', () => {
  const unsafeHtml = `
    <html>
      <head>
        <title>Fallback &quot;Title&quot;</title>
        <meta property="og:image" content="javascript:alert(1)" />
        <meta name="twitter:image" content="http://127.0.0.1/secret.png" />
      </head>
    </html>
  `;
  const unsafe = extractMetadataFromHtml(unsafeHtml, 'https://example.com/page');
  assert.equal(unsafe.title, 'Fallback "Title"');
  assert.equal(unsafe.bannerUrl, '');

  const fallbackHtml = `
    <html>
      <head>
        <meta name="twitter:image:src" content="https://cdn.example.org/poster.webp" />
      </head>
    </html>
  `;
  const safe = extractMetadataFromHtml(fallbackHtml, 'https://example.com/page');
  assert.equal(safe.bannerUrl, 'https://cdn.example.org/poster.webp');
});

test('toProxiedPosterUrl wraps valid http(s) URLs and rejects unsafe URLs', () => {
  assert.equal(
    toProxiedPosterUrl('https://cdn.example.com/thumb.jpg'),
    `/api/poster-proxy?u=${encodeURIComponent('https://cdn.example.com/thumb.jpg')}`,
  );
  assert.equal(toProxiedPosterUrl('javascript:alert(1)'), '');
  assert.equal(toProxiedPosterUrl('data:image/png;base64,abc'), '');
  assert.equal(toProxiedPosterUrl('http://localhost:3000/x.png'), '');
});

test('CustomCatalogStore requires valid category, persists items, scopes by category, and removes cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabay-custom-'));
  const filePath = path.join(tmpDir, 'custom-catalog.json');
  try {
    const store = new CustomCatalogStore(filePath);

    assert.equal(isValidCustomCategory('aireels'), true);
    assert.equal(isValidCustomCategory('porn'), true);
    assert.equal(isValidCustomCategory('pornai'), true);
    assert.equal(isValidCustomCategory(''), false);
    assert.equal(isValidCustomCategory('unknown-cat'), false);

    await assert.rejects(
      () => store.add({ videoUrl: 'https://cdn.example.com/v.mp4', category: '' }),
      /catalog category/i,
    );
    await assert.rejects(
      () => store.add({ videoUrl: 'javascript:alert(1)', category: 'movie' }),
      /valid http/i,
    );

    const saved = await store.add({
      videoUrl: 'https://cdn.example.com/reel-1.mp4',
      category: 'aireels',
      title: 'My AI Short',
      bannerUrl: 'https://cdn.example.com/reel-1-banner.jpg',
      subtitleUrl: 'https://cdn.example.com/reel-1.srt',
    });

    assert.equal(saved.isCustom, true);
    assert.equal(saved.catalogCategory, 'aireels');
    assert.equal(saved.customUrl, 'https://cdn.example.com/reel-1.mp4');
    assert.equal(saved.poster, toProxiedPosterUrl('https://cdn.example.com/reel-1-banner.jpg'));
    assert.equal(saved.banner, saved.poster);

    assert.equal(store.list('aireels').length, 1);
    assert.equal(store.list('movie').length, 0);

    // Reload from disk to verify persistence
    const reloaded = new CustomCatalogStore(filePath);
    const items = reloaded.list('aireels');
    assert.equal(items.length, 1);
    assert.equal(items[0].title, 'My AI Short');
    assert.equal(items[0].poster, saved.poster);

    // Duplicate videoUrl in same category updates instead of duplicating
    const updated = await reloaded.add({
      videoUrl: 'https://cdn.example.com/reel-1.mp4',
      category: 'aireels',
      title: 'My AI Short (Updated)',
    });
    assert.equal(reloaded.list('aireels').length, 1);
    assert.equal(updated.title, 'My AI Short (Updated)');
    assert.equal(updated.poster, saved.poster);

    // Tampered file safety check: unsafe poster URL is stripped on reload
    const tampered = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    tampered[0].poster = `/api/poster-proxy?u=${encodeURIComponent('http://127.0.0.1/secret.png')}`;
    tampered[0].banner = 'javascript:alert(1)';
    fs.writeFileSync(filePath, JSON.stringify(tampered), 'utf-8');
    const afterTamper = new CustomCatalogStore(filePath);
    assert.equal(afterTamper.list('aireels')[0].poster, '');
    assert.equal(afterTamper.list('aireels')[0].banner, '');

    // Delete works only on valid saved ID
    assert.equal(await afterTamper.remove('../etc/passwd'), false);
    assert.equal(await afterTamper.remove(saved.id), true);
    assert.equal(afterTamper.list('aireels').length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
