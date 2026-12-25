import assert from 'node:assert/strict';
import test from 'node:test';
import { isLiveTvId, mapChannelToMediaItem, parseM3uChannels } from './livetv';

test('parseM3uChannels parses public PH streams and filters unauthorized/foreign restreams', () => {
  const sampleM3u = `#EXTM3U
#EXTINF:-1 tvg-id="AbanteNewsTV.ph@HD" tvg-logo="https://i.imgur.com/1h0XQlb.png" group-title="News",Abante News TV (1080p)
https://amg19223-amg19223c12-amgplt0352.playout.now3.amagi.tv/playlist/amg19223-amg19223c12-amgplt0352/playlist.m3u8
#EXTINF:-1 tvg-id="CinemaOneGlobal.ph@SD" tvg-logo="https://i.imgur.com/zN8mfDR.png" group-title="Movies",Cinema One Global (720p)
http://edge02.cdn.omxx.net/live/ar/ae/osn/c1/index.m3u8
#EXTINF:-1 tvg-id="BilyonaryoNewsChannel.ph@SD" tvg-logo="https://i.imgur.com/iTH9Z0j.png" group-title="News",Bilyonaryo News Channel (1080p) [Geo-blocked]
https://amg19223-amg19223c11-amgplt0352.playout.now3.amagi.tv/playlist/amg19223-amg19223c11-amgplt0352/playlist.m3u8
#EXTINF:-1 tvg-id="MNBWorld.mn@SD" tvg-logo="https://www.mongolsat.mn/assets/img/channel/22.png" group-title="General",MNB World (1080p)
https://cdn4.skygo.mn/live/disk1/MNB_World/DASH-FTA/MNB_World.mpd
#EXTINF:-1 tvg-id="SMNI.ph@SD" tvg-logo="https://i.imgur.com/9QhVnqY.jpg" group-title="Undefined",SMNI (720p)
https://stream.kdlc.click/hls/0/stream.m3u8
#EXTINF:-1 tvg-id="LocalEvil.ph@SD",Evil Channel
http://127.0.0.1/live.m3u8
`;

  const parsed = parseM3uChannels(sampleM3u);
  assert.equal(parsed.length, 3);
  assert.equal(parsed[0].title, 'Abante News TV');
  assert.equal(parsed[0].id, 'iptv_ph_abantenewstv_ph');
  assert.equal(isLiveTvId(parsed[0].id), true);
  assert.equal(parsed[0].group, 'News');
  assert.equal(parsed[0].quality, '1080P');

  // Undefined group-title falls back to General
  const smni = parsed.find((c) => c.title === 'SMNI');
  assert.ok(smni);
  assert.equal(smni.group, 'General');

  // Geo-blocked channels remain flagged and ordered after open channels
  const bilyonaryo = parsed.find((c) => c.title === 'Bilyonaryo News Channel');
  assert.ok(bilyonaryo);
  assert.equal(bilyonaryo.isGeoBlocked, true);
  assert.equal(parsed[parsed.length - 1].id, bilyonaryo.id);

  // MediaItem mapping omits IMDb score and proxies logo
  const item = mapChannelToMediaItem(parsed[0]);
  assert.equal(item.score, '');
  assert.equal(item.year, 'LIVE');
  assert.equal(item.country, 'Philippines');
  assert.ok(item.poster.startsWith('/api/poster-proxy?u='));
});

test('parseM3uChannels parses DizonPHTVplaylist ZTE DASH and Cinema One streams when allowExcludedHosts is true', () => {
  const dizonSample = `#EXTM3U
#EXTINF:90,Kapamilya Channel HD
#EXTVLCOPT:network-caching=1000
http://136.239.173.2:6610/001/2/ch00000090990000001286/manifest.mpd?AuthInfo=abc
#EXTINF:1284,GMA 7
#EXTVLCOPT:network-caching=1000
http://136.158.97.2:6610/001/2/ch00000090990000001093/manifest.mpd?AuthInfo=xyz
#EXTINF:37,Cinema One
#EXTVLCOPT:network-caching=1000
http://edge02.cdn.omxx.net/live/ar/ae/osn/c1/index.m3u8
`;

  const parsed = parseM3uChannels(dizonSample, {
    allowExcludedHosts: true,
    sourceLabel: 'DizonPHTV',
  });
  assert.equal(parsed.length, 3);

  const kapamilya = parsed.find((c) => c.title === 'Kapamilya Channel HD');
  assert.ok(kapamilya);
  assert.equal(kapamilya.isDash, true);
  assert.equal(kapamilya.isHls, false);
  assert.equal(kapamilya.group, 'ABS-CBN');
  assert.ok(kapamilya.aliases.includes('abs-cbn'));

  const gma = parsed.find((c) => c.title === 'GMA 7');
  assert.ok(gma);
  assert.equal(gma.group, 'GMA');
  assert.ok(gma.aliases.includes('kapuso'));

  const cinemaOne = parsed.find((c) => c.title === 'Cinema One');
  assert.ok(cinemaOne);
  assert.equal(cinemaOne.isHls, true);
});

test('parseM3uChannels skips DRM-locked and audio radio streams while merging HBO/Cinemax/Anime mirrors', async () => {
  const { mergeChannelLists } = await import('./livetv');
  const mixedSample = `#EXTM3U
#EXTINF:-1 tvg-id="HBOAsia.sg@HD" group-title="Cable Movies",HBO (1080p)
https://cri-streamer3.cdn.3bbtv.com:8443/3bb/live/103/103.mpd
#EXTINF:-1 group-title="Movies",GMA Pinoy TV
#KODIPROP:inputstream.adaptive.license_type=clearkey
#KODIPROP:inputstream.adaptive.license_key=abc:def
https://abslive.akamaized.net/dash/live/2099522/gmapt3/manifest.mpd
#EXTINF:-1 group-title="Radio",90.7 Love Radio
https://azura.loveradio.com.ph/listen/love_radio_manila/radio.mp3
#EXTINF:-1 tvg-id="CinemaxAsia.sg@HD" group-title="Cable Movies",Cinemax (1080p)
https://cri-streamer3.cdn.3bbtv.com:8443/3bb/live/107/107.mpd
#EXTINF:-1 tvg-id="AnimexHIDIVE.us@SD" group-title="Anime",Anime x HIDIVE (1080p)
https://jmp2.uk/plu-6793eaa4bc03978b9bc63db1.m3u8
`;

  const secondarySample = `#EXTM3U
#EXTINF:-1 tvg-id="HBOLatinAmerica.us@SD" group-title="Cable Movies",HBO (720p)
https://streaming.onnethn.com/HBO/playlist.m3u8
`;

  const primary = parseM3uChannels(mixedSample, {
    allowExcludedHosts: true,
    sourceLabel: 'Cable/Anime',
  });
  const secondary = parseM3uChannels(secondarySample, {
    allowExcludedHosts: true,
    sourceLabel: 'Backup',
  });

  // GMA Pinoy TV (DRM) and 90.7 Love Radio (.mp3) must be excluded
  assert.equal(primary.length, 3);
  const merged = mergeChannelLists([primary, secondary]);

  const hbo = merged.find((c) => c.title === 'HBO');
  assert.ok(hbo);
  assert.equal(hbo.id, 'iptv_cable_hbo');
  assert.equal(hbo.mirrors.length, 2);

  const anime = merged.find((c) => c.title === 'Anime x HIDIVE');
  assert.ok(anime);
  assert.equal(anime.group, 'Anime');
  assert.ok(anime.aliases.includes('animax'));
});

