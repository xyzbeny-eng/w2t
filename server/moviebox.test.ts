import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ensure720pSource,
  isNonIndianTitle,
  isPureAiReel,
  matchesFeedCategory,
  normalizeStreamQuality,
  parseMaxResolution,
  rankSearchResults,
  sortByYearDesc,
} from './moviebox';

test('isNonIndianTitle excludes Indian, Bollywood, and regional Indian language titles', () => {
  assert.equal(
    isNonIndianTitle({
      id: '1',
      title: 'Pushpa 2: The Rule',
      poster: '',
      year: '2024',
      score: '7.5',
      subjectType: 1,
      country: 'India',
      genre: 'Action,Drama',
    }),
    false,
  );

  assert.equal(
    isNonIndianTitle({
      id: '2',
      title: 'Top Hindi Dubbed Romance',
      poster: '',
      year: '2023',
      score: '6.8',
      subjectType: 1,
      genre: 'Bollywood,Romance',
    }),
    false,
  );

  assert.equal(
    isNonIndianTitle({
      id: '3',
      title: 'Leo (Tamil)',
      poster: '',
      year: '2023',
      score: '7.2',
      subjectType: 1,
    }),
    false,
  );
});

test('isNonIndianTitle preserves non-Indian titles including Indiana Jones', () => {
  assert.equal(
    isNonIndianTitle({
      id: '4',
      title: 'Indiana Jones and the Dial of Destiny',
      poster: '',
      year: '2023',
      score: '6.5',
      subjectType: 1,
      country: 'United States',
      genre: 'Action,Adventure',
    }),
    true,
  );

  assert.equal(
    isNonIndianTitle({
      id: '5',
      title: 'Queen of Tears',
      poster: '',
      year: '2024',
      score: '8.2',
      subjectType: 2,
      country: 'South Korea',
      genre: 'Drama,Romance',
    }),
    true,
  );
});

test('isPureAiReel and matchesFeedCategory strictly match category items', () => {
  assert.equal(
    isPureAiReel({
      id: '10',
      title: 'Lessons with the Yoga Instructor',
      poster: '',
      year: '2024',
      score: '7.3',
      subjectType: 1,
      genre: 'AiAdult',
    }),
    true,
  );
  assert.equal(
    isPureAiReel({
      id: '11',
      title: 'AI Tyrant\'s Fall',
      poster: '',
      year: '2025',
      score: '',
      subjectType: 1,
      genre: 'Modern Drama',
    }),
    true,
  );
  assert.equal(
    isPureAiReel({
      id: '12',
      title: 'REEL LOVE',
      poster: '',
      year: '2024',
      score: '',
      subjectType: 1,
      genre: 'drama',
      country: 'Nigeria',
    }),
    false,
  );
  assert.equal(
    isPureAiReel({
      id: '12b',
      title: 'JE VOUS AI CHOISIS',
      poster: '',
      year: '2024',
      score: '',
      subjectType: 1,
      genre: 'Nollywood',
    }),
    false,
  );
  assert.equal(
    isPureAiReel({
      id: '12c',
      title: 'Ai Long Nhai',
      poster: '',
      year: '2022',
      score: '',
      subjectType: 2,
      genre: 'Romance',
    }),
    false,
  );
  assert.equal(
    isPureAiReel({
      id: '12d',
      title: 'Ai Seekho Sirf 30 Din mein',
      poster: '',
      year: '2025',
      score: '',
      subjectType: 1,
      genre: 'Modern Drama',
    }),
    false,
  );
  assert.equal(
    isPureAiReel({
      id: '12e',
      title: 'AI Love You',
      poster: '',
      year: '2022',
      score: '6.1',
      subjectType: 1,
      genre: 'Drama, Romance, Sci-Fi',
    }),
    true,
  );
  assert.equal(
    isPureAiReel({
      id: '12f',
      title: '【自制ai漫剧】Ele Fez uma Pegadinha Comigo e Perdeu Tudo.',
      poster: '',
      year: '2026',
      score: '',
      subjectType: 1,
      genre: 'Modern Drama',
    }),
    true,
  );
  assert.equal(
    matchesFeedCategory(
      {
        id: '13',
        title: 'Seriously Single Too',
        poster: '',
        year: '2024',
        score: '',
        subjectType: 1,
        genre: 'Drama',
      },
      'comedy',
    ),
    false,
  );
  assert.equal(
    matchesFeedCategory(
      {
        id: '14',
        title: 'Friends',
        poster: '',
        year: '1994',
        score: '8.9',
        subjectType: 2,
        genre: 'Comedy, Romance',
      },
      'comedy',
    ),
    true,
  );
});

test('parseMaxResolution and normalizeStreamQuality handle multi-res and /low/480p/ DASH URLs accurately', () => {
  assert.equal(parseMaxResolution('1080p'), 1080);
  assert.equal(parseMaxResolution('720p'), 720);
  assert.equal(parseMaxResolution('480,720,1080p'), 1080);
  assert.equal(parseMaxResolution('Auto'), 0);

  assert.equal(
    normalizeStreamQuality(
      '1080,720,480p',
      'https://sbcdn5.hakunaymatata.com/low/480p/45504248/v1/1259076/index.mpd',
    ),
    '480p',
  );
  assert.equal(
    normalizeStreamQuality('1080', 'https://bcdn6.hakunaymatata.com/resource/hd/movie.mp4'),
    '1080p',
  );
  assert.equal(
    normalizeStreamQuality('720p', 'https://bcdn6.hakunaymatata.com/resource/hd/movie.mp4'),
    '720p',
  );
  assert.equal(
    normalizeStreamQuality('1080', 'https://bcdnxw.hakunaymatata.com/resource/1c09cda6e113d88f6f21dc26450e16e9.mp4?sign=abc'),
    '1080p',
  );
});

test('ensure720pSource synthesizes 720p stream from 1080p when native 720p is absent and preserves native 720p', () => {
  const without720 = ensure720pSource([
    {
      id: '1080-id',
      label: 'Mirror 1 · 1080p',
      url: 'https://bcdnxw.hakunaymatata.com/1080.mp4',
      proxiedUrl: '/api/media-proxy?u=1080',
      compatUrl: '/api/play-compat?u=1080&r=https%3A%2F%2Fmzfi.me%2F',
      needsCompat: false,
      quality: '1080p',
      codec: 'h264',
      isHls: false,
      hasCookie: false,
      hostLabel: 'bcdnxw.hakunaymatata.com',
    },
    {
      id: '480-id',
      label: 'Mirror 2 · 480p',
      url: 'https://bcdnxw.hakunaymatata.com/480.mp4',
      proxiedUrl: '/api/media-proxy?u=480',
      compatUrl: '/api/play-compat?u=480',
      needsCompat: false,
      quality: '480p',
      codec: 'h264',
      isHls: false,
      hasCookie: false,
      hostLabel: 'bcdnxw.hakunaymatata.com',
    },
  ]);

  assert.equal(without720.length, 3);
  assert.equal(without720[1].quality, '720p');
  assert.equal(without720[1].label, 'Mirror 2 · 720p');
  assert.equal(without720[1].needsCompat, true);
  assert.ok(without720[1].proxiedUrl.endsWith('&q=720'));
  assert.equal(without720[2].label, 'Mirror 3 · 480p');

  const withNative720 = ensure720pSource([
    without720[0],
    {
      ...without720[0],
      id: '720-native',
      label: 'Mirror 2 · 720p',
      quality: '720p',
      needsCompat: false,
    },
  ]);
  assert.equal(withNative720.length, 2);
  assert.equal(withNative720[1].id, '720-native');
});

test('sortByYearDesc aligns movie trends from newest year (2026) downward and puts unknown years last', () => {
  const sorted = sortByYearDesc([
    { id: 'a', title: 'Avatar', poster: '', year: '2009', score: '7.9', subjectType: 1 },
    { id: 'b', title: 'No Year Film', poster: '', year: '', score: '', subjectType: 1 },
    { id: 'c', title: 'Avengers: Doomsday', poster: '', year: '2026', score: '7.0', subjectType: 1 },
    { id: 'd', title: 'Family Plan', poster: '', year: '2024', score: '6.3', subjectType: 1 },
    { id: 'e', title: 'Dune: Part Three', poster: '', year: '2026', score: '8.1', subjectType: 1 },
    { id: 'f', title: 'Mayfair Witches', poster: '', year: '2025', score: '6.2', subjectType: 2 },
  ]);

  assert.deepEqual(
    sorted.map((x) => x.id),
    ['c', 'e', 'f', 'd', 'a', 'b'],
  );
});

test('rankSearchResults prioritizes exact and flagship movie matches over unrated knockoffs, partial matches, and teasers', () => {
  const ranked = rankSearchResults(
    [
      { id: '1', title: 'Avenged', poster: '', year: '2015', score: '5.5', subjectType: 1 },
      { id: '2', title: 'AVENGERS', poster: '', year: '2025', score: '', subjectType: 1 },
      { id: '3', title: 'Chaika: The Coffin Princess Avenging Battle', poster: '', year: '2014', score: '7.1', subjectType: 2 },
      { id: '4', title: 'Avengers: Endgame Official Teaser', poster: '', year: '2019', score: '', subjectType: 1 },
      { id: '5', title: 'Avengers: Endgame', poster: '', year: '2019', score: '8.4', subjectType: 1 },
      { id: '6', title: 'The Avengers', poster: '', year: '2012', score: '8.0', subjectType: 1 },
      { id: '7', title: 'Avengers: Doomsday', poster: '', year: '2026', score: '7.0', subjectType: 1 },
    ],
    'avengers',
  );

  assert.equal(ranked[0].id, '6'); // The Avengers (exact match, rated 8.0)
  assert.equal(ranked[1].id, '5'); // Avengers: Endgame (starts-with, rated 8.4)
  assert.equal(ranked[2].id, '7'); // Avengers: Doomsday (starts-with, rated 7.0, 2026)
  assert.ok(ranked.findIndex((x) => x.id === '5') < ranked.findIndex((x) => x.id === '1'));
  assert.ok(ranked.findIndex((x) => x.id === '7') < ranked.findIndex((x) => x.id === '4'));
});



