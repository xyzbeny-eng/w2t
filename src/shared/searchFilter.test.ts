import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifySearchMedia,
  detectSearchQueryIntent,
  filterSearchItemsForMode,
  splitSearchResultsByKind,
} from './searchFilter';
import type { MediaItem } from './types';

function makeItem(overrides: Partial<MediaItem> & { id: string; title: string }): MediaItem {
  return {
    poster: '',
    year: '2024',
    score: '',
    subjectType: 1,
    ...overrides,
  };
}

test('detectSearchQueryIntent distinguishes hentai, porn, mixed, and general queries', () => {
  assert.equal(detectSearchQueryIntent('hentai'), 'hentai');
  assert.equal(detectSearchQueryIntent('ecchi anime'), 'hentai');
  assert.equal(detectSearchQueryIntent('porn'), 'porn');
  assert.equal(detectSearchQueryIntent('brazzers'), 'porn');
  assert.equal(detectSearchQueryIntent('sex'), 'mixed');
  assert.equal(detectSearchQueryIntent('18+'), 'mixed');
  assert.equal(detectSearchQueryIntent('Avengers'), 'general');
});

test('classifySearchMedia separates animated hentai from live-action porn and preserves mainstream anime', () => {
  const overflow = makeItem({
    id: 'h1',
    title: 'Overflow [English]',
    genre: 'Anime',
    country: 'Japan',
    subjectType: 2,
  });
  const animeAdult = makeItem({
    id: 'h2',
    title: 'Night Shift Nurse',
    genre: 'Anime, Action, Adult',
    country: 'Japan',
    subjectType: 2,
  });
  const pornAdult = makeItem({
    id: 'p1',
    title: 'pegging sex',
    genre: 'Adult',
    subjectType: 1,
  });
  const eroticMovie = makeItem({
    id: 'p2',
    title: 'Date For Hire',
    genre: 'romance, Erotic',
    country: 'Philippines',
    subjectType: 1,
  });
  const ukComedy = makeItem({
    id: 'g1',
    title: 'Porn',
    genre: 'Comedy',
    country: 'United Kingdom',
    subjectType: 2,
  });
  const onePiece = makeItem({
    id: 'g2',
    title: 'One Piece',
    genre: 'Anime, Action, Adventure',
    country: 'Japan',
    subjectType: 2,
  });

  assert.equal(classifySearchMedia(overflow, 'hentai'), 'hentai');
  assert.equal(classifySearchMedia(animeAdult, 'adult'), 'hentai');
  assert.equal(classifySearchMedia(pornAdult, 'hentai'), 'porn');
  assert.equal(classifySearchMedia(eroticMovie, 'hentai'), 'porn');
  assert.equal(classifySearchMedia(ukComedy, 'porn'), 'general');
  assert.equal(classifySearchMedia(onePiece, 'One Piece'), 'general');

  // Forced porn mode must never leak animated hentai
  assert.equal(classifySearchMedia(overflow, 'sex', 'porn'), 'general');
  assert.equal(classifySearchMedia(animeAdult, 'adult', 'porn'), 'general');
  assert.equal(classifySearchMedia(pornAdult, 'sex', 'porn'), 'porn');
});

test('filterSearchItemsForMode strictly isolates hentai and porn results', () => {
  const mixedItems: MediaItem[] = [
    makeItem({ id: 'h1', title: 'Harem Cult', genre: 'Anime', country: 'Japan', subjectType: 2 }),
    makeItem({ id: 'p1', title: 'pegging sex', genre: 'Adult', subjectType: 1 }),
    makeItem({ id: 'h2', title: 'Overflow [English]', genre: 'Anime', country: 'Japan', subjectType: 2 }),
    makeItem({ id: 'p2', title: 'Date For Hire', genre: 'romance, Erotic', country: 'Philippines', subjectType: 1 }),
    makeItem({ id: 'g1', title: 'You Will Regret This', genre: 'Mystery, Horror', country: 'United States', subjectType: 1 }),
  ];

  const hentaiTab = filterSearchItemsForMode(mixedItems, 'sex', 'hentai');
  assert.deepEqual(
    hentaiTab.map((x) => x.id),
    ['h1', 'h2'],
  );

  const pornTab = filterSearchItemsForMode(mixedItems, 'sex', 'porn');
  assert.deepEqual(
    pornTab.map((x) => x.id),
    ['p1', 'p2'],
  );

  const allSearchingHentai = filterSearchItemsForMode(mixedItems, 'hentai', 'all');
  assert.deepEqual(
    allSearchingHentai.map((x) => x.id),
    ['h1', 'h2'],
  );

  const allSearchingPorn = filterSearchItemsForMode(mixedItems, 'porn', 'all');
  assert.deepEqual(
    allSearchingPorn.map((x) => x.id),
    ['p1', 'p2', 'g1'],
  );
});

test('splitSearchResultsByKind separates mixed All search results into general, hentai, and porn buckets', () => {
  const items: MediaItem[] = [
    makeItem({ id: 'g1', title: 'Sex', genre: 'Drama', country: 'United States', subjectType: 1 }),
    makeItem({ id: 'p1', title: 'Sex games in a bar', genre: 'Adult', subjectType: 1 }),
    makeItem({ id: 'h1', title: 'Sex Taxi', genre: 'Anime', country: 'Japan', subjectType: 2 }),
  ];

  const split = splitSearchResultsByKind(items, 'sex');
  assert.equal(split.shouldSeparate, true);
  assert.deepEqual(split.general.map((x) => x.id), ['g1']);
  assert.deepEqual(split.hentai.map((x) => x.id), ['h1']);
  assert.deepEqual(split.porn.map((x) => x.id), ['p1']);

  const normalSplit = splitSearchResultsByKind(
    [makeItem({ id: 'a1', title: 'The Avengers', genre: 'Action, Sci-Fi', subjectType: 1 })],
    'avengers',
  );
  assert.equal(normalSplit.shouldSeparate, false);
});
