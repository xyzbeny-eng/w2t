import type {
  LiveTvChannelSummary,
  MediaDetail,
  MediaItem,
  StreamBundle,
  StreamSource,
} from '../src/shared/types';
import { assertSafeExternalUrl, validateExternalUrlSyntax } from './security';

export const DIZON_PH_PLAYLIST_URL =
  'https://raw.githubusercontent.com/Michael01-cmyk/DizonPHTVplaylist/main/phtv2.m3u';
export const IPTV_PILIPINAS_PLAYLIST_URL =
  'https://raw.githubusercontent.com/IPTV-Philippinesofficial/IPTV-Pilipinas/main/ph.m3u';
export const PH_PLAYLIST_URL = 'https://iptv-org.github.io/iptv/countries/ph.m3u';

const CACHE_TTL_MS = 15 * 60_000;
const PROBE_CACHE_TTL_MS = 90_000;

// Exclude unauthorized pay-TV restreams on general public directories unless explicitly included
// by the operator's own playlist source.
const EXCLUDED_STREAM_HOSTS = ['omxx.net'];

export interface LiveTvMirror {
  url: string;
  sourceLabel: string;
  isHls: boolean;
  isDash: boolean;
  quality: string;
  userAgent?: string;
}

export interface LiveTvChannel {
  id: string;
  tvgId: string;
  title: string;
  group: string;
  logoUrl: string;
  streamUrl: string;
  mirrors: LiveTvMirror[];
  sourceLabel: string;
  aliases: string[];
  priority: number;
  isGeoBlocked: boolean;
  isNot247: boolean;
  isHls: boolean;
  isDash: boolean;
  quality: string;
}

export interface ParseM3uOptions {
  allowExcludedHosts?: boolean;
  sourceLabel?: string;
}

interface ChannelEnrichment {
  canonicalId?: string;
  group: string;
  aliases: string[];
  priority: number;
  descriptionNote?: string;
}

const CHANNEL_ENRICHMENTS: Record<string, ChannelEnrichment> = {
  kapamilya_channel_hd: {
    canonicalId: 'iptv_ph_kapamilya_channel_hd',
    group: 'ABS-CBN',
    aliases: ['abs cbn', 'abs-cbn', 'abscbn', 'kapamilya', 'channel 2', 'pinoy'],
    priority: 100,
    descriptionNote: 'ABS-CBN flagship entertainment & primetime channel.',
  },
  kapamilya_channel: {
    canonicalId: 'iptv_ph_kapamilya_channel_hd',
    group: 'ABS-CBN',
    aliases: ['abs cbn', 'abs-cbn', 'abscbn', 'kapamilya', 'channel 2', 'pinoy'],
    priority: 100,
  },
  gma_7: {
    canonicalId: 'iptv_ph_gma_7',
    group: 'GMA',
    aliases: ['gma', 'gma 7', 'gma7', 'gma-7', 'kapuso', 'channel 7', 'pinoy'],
    priority: 99,
    descriptionNote: 'GMA Network flagship Kapuso broadcast channel.',
  },
  a2z: {
    canonicalId: 'iptv_ph_a2z',
    group: 'ABS-CBN',
    aliases: ['abs cbn', 'abs-cbn', 'abscbn', 'a2z', 'kapamilya', 'zoe', 'channel 11'],
    priority: 96,
    descriptionNote: 'A2Z free-to-air channel carrying ABS-CBN Kapamilya shows.',
  },
  tv5: {
    canonicalId: 'iptv_ph_tv5',
    group: 'Free TV',
    aliases: ['tv5', 'tv 5', 'kapatid', 'channel 5', 'pinoy'],
    priority: 95,
    descriptionNote: 'TV5 Kapatid free-to-air entertainment, news, and sports.',
  },
  alltv: {
    canonicalId: 'iptv_ph_alltv',
    group: 'Free TV',
    aliases: ['alltv', 'all tv', 'abs cbn', 'kapamilya', 'channel 2'],
    priority: 93,
    descriptionNote: 'ALLTV free-to-air Channel 2.',
  },
  cinemo: {
    canonicalId: 'iptv_ph_cinemo',
    group: 'Movies',
    aliases: ['abs cbn', 'abs-cbn', 'abscbn', 'cinemo', 'kapamilya', 'movies', 'pinoy'],
    priority: 91,
    descriptionNote: 'CineMo! ABS-CBN all-day action & comedy movie channel.',
  },
  cinema_one: {
    canonicalId: 'iptv_ph_cinema_one',
    group: 'Movies',
    aliases: ['abs cbn', 'abs-cbn', 'abscbn', 'cinema one', 'cinema 1', 'c1', 'kapamilya', 'movies'],
    priority: 89,
    descriptionNote: 'Cinema One classic and blockbuster Filipino movies.',
  },
  cinema_one_global: {
    canonicalId: 'iptv_ph_cinema_one',
    group: 'Movies',
    aliases: ['abs cbn', 'abs-cbn', 'cinema one', 'c1', 'kapamilya', 'movies'],
    priority: 88,
  },
  tagalized_movie_channel: {
    canonicalId: 'iptv_ph_tagalized_movie_channel',
    group: 'Movies',
    aliases: ['tmc', 'tagalized movie channel', 'tagalog', 'movies'],
    priority: 87,
    descriptionNote: 'Tagalized Movie Channel — dubbed Hollywood & Asian hits.',
  },
  pbo: {
    canonicalId: 'iptv_ph_pbo',
    group: 'Movies',
    aliases: ['pbo', 'pinoy box office', 'viva', 'movies', 'pinoy'],
    priority: 86,
    descriptionNote: 'Pinoy Box Office — Filipino movies 24/7.',
  },
  viva_cinema: {
    canonicalId: 'iptv_ph_viva_cinema',
    group: 'Movies',
    aliases: ['viva cinema', 'viva', 'movies', 'pinoy'],
    priority: 85,
    descriptionNote: 'Viva Cinema — Pinoy films and entertainment.',
  },
  bilyonaryo_news_channel: {
    canonicalId: 'iptv_ph_bilyonaryo_news_channel',
    group: 'News',
    aliases: ['bilyonaryo', 'bnc', 'news', 'ph news'],
    priority: 83,
  },
  bilyonaryonews_channel: {
    canonicalId: 'iptv_ph_bilyonaryo_news_channel',
    group: 'News',
    aliases: ['bilyonaryo', 'bnc', 'news', 'ph news'],
    priority: 83,
  },
  abante_news_tv: {
    canonicalId: 'iptv_ph_abantenewstv_ph',
    group: 'News',
    aliases: ['abante', 'abante news', 'news', 'pinoy'],
    priority: 81,
  },
  abantenewstv_ph: {
    canonicalId: 'iptv_ph_abantenewstv_ph',
    group: 'News',
    aliases: ['abante', 'abante news', 'news', 'pinoy'],
    priority: 81,
  },
  cartoon_network: {
    canonicalId: 'iptv_cable_cartoon_network',
    group: 'Kids',
    aliases: ['cartoon network', 'cn', 'cartoons', 'kids', 'cable', 'anime'],
    priority: 90,
    descriptionNote: 'Cartoon Network animated series and classic cartoons.',
  },
  cartoon_network_asia_hd: {
    canonicalId: 'iptv_cable_cartoon_network',
    group: 'Kids',
    aliases: ['cartoon network', 'cn', 'cartoons', 'kids', 'cable'],
    priority: 90,
  },
  one_sports: {
    canonicalId: 'iptv_ph_one_sports',
    group: 'Sports',
    aliases: ['one sports', 'pba', 'sports', 'tv5', 'pinoy'],
    priority: 84,
    descriptionNote: 'One Sports Philippine live sports and basketball coverage.',
  },
  metro_channel: {
    canonicalId: 'iptv_ph_metro_channel',
    group: 'Free TV',
    aliases: ['metro channel', 'abs cbn', 'abs-cbn', 'lifestyle', 'kapamilya'],
    priority: 82,
  },
  ibc_13: {
    canonicalId: 'iptv_ph_ibc_13',
    group: 'Free TV',
    aliases: ['ibc', 'ibc 13', 'channel 13', 'pinoy'],
    priority: 80,
  },
  dzrh_tv: {
    canonicalId: 'iptv_ph_dzrh_tv',
    group: 'News',
    aliases: ['dzrh', 'news', 'radio tv', 'pinoy'],
    priority: 79,
  },
  hbo: {
    canonicalId: 'iptv_cable_hbo',
    group: 'Cable Movies',
    aliases: ['hbo', 'hbo asia', 'movies', 'cable', 'hollywood', 'series'],
    priority: 98,
    descriptionNote: 'HBO — blockbuster movies, Hollywood hits, and original series.',
  },
  hbo_asia_hd: {
    canonicalId: 'iptv_cable_hbo',
    group: 'Cable Movies',
    aliases: ['hbo', 'hbo asia', 'movies', 'cable'],
    priority: 98,
  },
  hbo_latin_america: {
    canonicalId: 'iptv_cable_hbo',
    group: 'Cable Movies',
    aliases: ['hbo', 'movies', 'cable'],
    priority: 98,
  },
  hbo_2: {
    canonicalId: 'iptv_cable_hbo_2',
    group: 'Cable Movies',
    aliases: ['hbo', 'hbo 2', 'hbo2', 'movies', 'cable'],
    priority: 92,
    descriptionNote: 'HBO 2 — nonstop movies and HBO dramas.',
  },
  hbo_family: {
    canonicalId: 'iptv_cable_hbo_family',
    group: 'Cable Movies',
    aliases: ['hbo', 'hbo family', 'family', 'movies', 'cable'],
    priority: 88,
    descriptionNote: 'HBO Family — family-friendly blockbusters and animated films.',
  },
  hbo_comedy: {
    canonicalId: 'iptv_cable_hbo_comedy',
    group: 'Cable Movies',
    aliases: ['hbo', 'hbo comedy', 'comedy', 'movies', 'cable'],
    priority: 89,
    descriptionNote: 'HBO Comedy — 24/7 comedy movies and specials.',
  },
  hbo_3: {
    canonicalId: 'iptv_cable_hbo_3',
    group: 'Cable Movies',
    aliases: ['hbo', 'hbo 3', 'hbo3', 'movies', 'cable'],
    priority: 86,
  },
  cinemax: {
    canonicalId: 'iptv_cable_cinemax',
    group: 'Cable Movies',
    aliases: ['cinemax', 'max', 'hbo', 'action', 'movies', 'cable'],
    priority: 97,
    descriptionNote: 'Cinemax — action, thriller, and blockbuster cinema 24/7.',
  },
  cinemax_asia_hd: {
    canonicalId: 'iptv_cable_cinemax',
    group: 'Cable Movies',
    aliases: ['cinemax', 'cinemax asia', 'movies', 'cable'],
    priority: 97,
  },
  cinemax_hits: {
    canonicalId: 'iptv_cable_cinemax_hits',
    group: 'Cable Movies',
    aliases: ['cinemax', 'cinemax hits', 'moremax', 'movies', 'cable'],
    priority: 89,
  },
  cinemax_classics: {
    canonicalId: 'iptv_cable_cinemax_classics',
    group: 'Cable Movies',
    aliases: ['cinemax', 'cinemax classics', '5starmax', 'movies', 'cable'],
    priority: 88,
  },
  animax_asia: {
    canonicalId: 'iptv_cable_animax',
    group: 'Anime',
    aliases: ['animax', 'anime', 'cable', 'japan', 'cartoons'],
    priority: 94,
    descriptionNote: 'Animax Asia anime channel (may require regional PH/IN IP if geo-blocked).',
  },
  anime_x_hidive: {
    canonicalId: 'iptv_cable_anime_hidive',
    group: 'Anime',
    aliases: ['animax', 'anime', 'hidive', 'subbed', 'dubbed', 'cable'],
    priority: 95,
    descriptionNote: 'Anime x HIDIVE — 24/7 curated anime series and simulcast hits.',
  },
  crunchyroll: {
    canonicalId: 'iptv_cable_crunchyroll',
    group: 'Anime',
    aliases: ['animax', 'anime', 'crunchyroll', 'shonen', 'cable'],
    priority: 94,
    descriptionNote: 'Crunchyroll Live — nonstop anime episodes and fan favorites.',
  },
  retrocrush: {
    canonicalId: 'iptv_cable_retrocrush',
    group: 'Anime',
    aliases: ['animax', 'anime', 'retrocrush', 'classic anime', 'cable'],
    priority: 91,
    descriptionNote: 'RetroCrush — classic 80s, 90s, and 2000s anime series and films.',
  },
  pluto_tv_anime: {
    canonicalId: 'iptv_cable_pluto_anime',
    group: 'Anime',
    aliases: ['animax', 'anime', 'pluto anime', 'cable'],
    priority: 89,
  },
  pluto_tv_anime_movies: {
    canonicalId: 'iptv_cable_pluto_anime_movies',
    group: 'Anime',
    aliases: ['animax', 'anime', 'anime movies', 'cable'],
    priority: 88,
  },
  japanim_tv: {
    canonicalId: 'iptv_cable_japanim_tv',
    group: 'Anime',
    aliases: ['animax', 'anime', 'japanim', 'cable'],
    priority: 84,
  },
  toonami_aftermath: {
    canonicalId: 'iptv_cable_toonami_aftermath',
    group: 'Anime',
    aliases: ['animax', 'anime', 'toonami', 'cartoon network', 'cable'],
    priority: 85,
  },
  warner_tv_asia: {
    canonicalId: 'iptv_cable_warner_tv',
    group: 'Cable Movies',
    aliases: ['warner', 'warner tv', 'wb', 'movies', 'series', 'cable'],
    priority: 93,
    descriptionNote: 'Warner TV Asia — Hollywood movies, DC series, and sitcoms.',
  },
  axn: {
    canonicalId: 'iptv_cable_axn',
    group: 'Cable Movies',
    aliases: ['axn', 'action', 'cable', 'series', 'movies'],
    priority: 92,
    descriptionNote: 'AXN — high-octane action dramas, movies, and reality hits.',
  },
  fx: {
    canonicalId: 'iptv_cable_fx',
    group: 'Cable Movies',
    aliases: ['fx', 'fox', 'movies', 'series', 'cable'],
    priority: 89,
  },
  amc_thrillers: {
    canonicalId: 'iptv_cable_amc_thrillers',
    group: 'Cable Movies',
    aliases: ['amc', 'thrillers', 'movies', 'cable'],
    priority: 87,
  },
  moviesphere: {
    canonicalId: 'iptv_cable_moviesphere',
    group: 'Movies',
    aliases: ['moviesphere', 'movies', 'hollywood', 'cable'],
    priority: 86,
  },
  starz: {
    canonicalId: 'iptv_cable_starz',
    group: 'Cable Movies',
    aliases: ['starz', 'movies', 'hbo', 'cinemax', 'cable'],
    priority: 88,
  },
  discovery_channel: {
    canonicalId: 'iptv_cable_discovery',
    group: 'Cable',
    aliases: ['discovery', 'documentary', 'science', 'cable'],
    priority: 87,
  },
  national_geographic_wild: {
    canonicalId: 'iptv_cable_nat_geo_wild',
    group: 'Cable',
    aliases: ['nat geo', 'national geographic', 'wild', 'documentary', 'cable'],
    priority: 86,
  },
  comedy_central: {
    canonicalId: 'iptv_cable_comedy_central',
    group: 'Cable',
    aliases: ['comedy central', 'comedy', 'cable'],
    priority: 85,
  },
  nba_tv: {
    canonicalId: 'iptv_cable_nba_tv',
    group: 'Sports',
    aliases: ['nba', 'nba tv', 'basketball', 'sports', 'cable'],
    priority: 88,
  },
  espn: {
    canonicalId: 'iptv_cable_espn',
    group: 'Sports',
    aliases: ['espn', 'sports', 'nba', 'cable'],
    priority: 87,
  },
};

// Built-in backup snapshot so channels stay selectable even if GitHub / iptv-org directories are temporarily unreachable.
const FALLBACK_DIZON_M3U = `#EXTM3U
#EXTINF:90,A2Z
http://136.239.173.2:6610/001/2/ch00000090990000001087/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BqHRrK8UUahwItHhKpXgPXKytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001176&contentid=ch00000000000000001176&videoid=ch00000090990000001087&recommendtype=0&userid=1287297673984&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=U4DB4Z0H2EXXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:0,ALLTV
http://136.239.158.10:6610/001/2/ch00000090990000001179/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2Bow35sHUcBhGBpxqddBGYEnytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001415&contentid=ch00000000000000001415&videoid=ch00000090990000001179&recommendtype=0&userid=1205050496206&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=02WMA0HI2O3AXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:90,Kapamilya Channel HD
http://136.239.173.2:6610/001/2/ch00000090990000001286/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2Bqw65FFCygtQMRRIUPF0xuXytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001694&contentid=ch00000000000000001694&videoid=ch00000090990000001286&recommendtype=0&userid=1004802317138&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=CCJLYZ04O9IXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:36,TV5
http://136.239.158.30:6610/001/2/ch00000090990000001088/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2Boh0xOsaoSFLqA0PEh9gVjiytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001213&contentid=ch00000000000000001213&videoid=ch00000090990000001088&recommendtype=0&userid=1150006064464&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=J62NMXIGLTMXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:1284,GMA 7
http://136.158.97.2:6610/001/2/ch00000090990000001093/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BoLvT86fM74ocVChyFS93HUytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001214&contentid=ch00000000000000001214&videoid=ch00000090990000001093&recommendtype=0&userid=1084724632836&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=FGE3OISG4KGXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:42,Tagalized Movie Channel
http://136.239.159.20:6610/001/2/ch00000090990000001080/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BrHx%2Fyl86rMkFVqtHp1NtQIytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001153&contentid=ch00000000000000001153&videoid=ch00000090990000001080&recommendtype=0&userid=1123674387331&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=OWFM2G9EILPXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:36,PBO
http://136.239.173.10:6610/001/2/ch00000090990000001078/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2Bq9SZLE5HgafIcQ2VcLQB9EytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001137&contentid=ch00000000000000001137&videoid=ch00000090990000001078&recommendtype=0&userid=1302493816250&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=52Y01DLD7HXXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:36,CineMo!
http://136.239.158.30:6610/001/2/ch00000090990000001254/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BpP1%2FTBq4G4yW%2Bysf7XC2GUytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001547&contentid=ch00000000000000001547&videoid=ch00000090990000001254&recommendtype=0&userid=1828619826254&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=RW7BWNI1AISXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:72,Viva Cinema
http://136.239.158.18:6610/001/2/ch00000090990000001079/manifest.mpd?AuthInfo=v87HD9rEhwHiAdYyrP20Tg5pgSMSITY%2FHYvvCWJRp%2BoglCgy7TAZamPXsCV8PgebytokK1MIobcue1ImXa0ZEA%3D%3D&version=v1.0&BreakPoint=0&virtualDomain=001.live_hls.zte.com&programid=ch00000000000000001138&contentid=ch00000000000000001138&videoid=ch00000090990000001079&recommendtype=0&userid=1897516127558&boid=001&stbid=02%3A00%3A00%3A00%3A00%3A00&terminalflag=1&profilecode=&usersessionid=1Z8S6AOLQ8XXXX&NeedJITP=1&JITPMediaType=DASH&JITPDRMType=NO
#EXTINF:37,Cinema One
http://edge02.cdn.omxx.net/live/ar/ae/osn/c1/index.m3u8
#EXTINF:0,Bilyonaryo News Channel (1080p) [Geo-blocked]
https://amg19223-amg19223c11-amgplt0352.playout.now3.amagi.tv/playlist/amg19223-amg19223c11-amgplt0352/playlist.m3u8
`;

const FALLBACK_PUBLIC_PH_M3U = `#EXTM3U
#EXTINF:-1 tvg-id="AbanteNewsTV.ph@HD" tvg-logo="https://i.imgur.com/1h0XQlb.png" group-title="News",Abante News TV (1080p)
https://amg19223-amg19223c12-amgplt0352.playout.now3.amagi.tv/playlist/amg19223-amg19223c12-amgplt0352/playlist.m3u8
#EXTINF:-1 tvg-id="CLTV36.ph@SD" tvg-logo="https://i.imgur.com/2fGhl7q.png" group-title="General",CLTV 36 (720p) [Not 24/7]
https://live.cltv36.tv:5443/LiveApp/streams/cltvlive.m3u8
#EXTINF:-1 tvg-id="HopeChannelPhilippines.ph@SD" tvg-logo="https://i.imgur.com/LB2vmMt.png" group-title="Religious",Hope Channel Philippines (1080p)
https://jstre.am/live/jsl:nX5eC7gQvZb.m3u8
#EXTINF:-1 tvg-id="INCTV.ph@SD" tvg-logo="https://i.imgur.com/iC11uWK.png" group-title="Religious",INC TV (1080p)
https://stream-243529.castr.net/6842a712b68c56f675d988f1/live_f5ac22b0566511f0805217b960326aaa/rewind-1800.m3u8
`;

// Verified international cable, movie, and anime channels + mirrors
const FALLBACK_CABLE_AND_ANIME_M3U = `#EXTM3U
#EXTINF:-1 tvg-id="HBOAsia.sg@HD" group-title="Cable Movies",HBO (1080p)
https://cri-streamer3.cdn.3bbtv.com:8443/3bb/live/103/103.mpd
#EXTINF:-1 tvg-id="HBOLatinAmerica.us@SD" group-title="Cable Movies",HBO (720p)
https://streaming.onnethn.com/HBO/playlist.m3u8
#EXTINF:-1 tvg-id="HBO.cz@SD" group-title="Cable Movies",HBO (1080p)
http://88.212.15.50/live/test_hbo_hd_hevc/playlist.m3u8
#EXTINF:-1 tvg-id="HBO2.us@HD" group-title="Cable Movies",HBO 2 (1080p)
http://45.171.64.30:6060/play/a00i/index.m3u8
#EXTINF:-1 tvg-id="HBO2.pl@SD" group-title="Cable Movies",HBO 2 (1080p)
http://185.227.34.179:8080/hbo-2-hd/index.m3u8
#EXTINF:-1 tvg-id="HBO2.cz@SD" group-title="Cable Movies",HBO 2 (1080p)
http://88.212.15.50/live/test_hbo2_hd_hevc/playlist.m3u8
#EXTINF:-1 tvg-id="HBOComedy.us@East" group-title="Cable Movies",HBO Comedy (1080p)
http://edge02.cdn.omxx.net/live/en/us/unit/hbo_comedy/index.m3u8
#EXTINF:-1 tvg-id="HBOFamily.us@SD" group-title="Cable Movies",HBO Family (1080p)
http://45.171.64.30:6060/play/a00k/index.m3u8
#EXTINF:-1 tvg-id="HBO3.pl@SD" group-title="Cable Movies",HBO 3 (1080p)
http://185.227.34.179:8080/hbo-3-hd/index.m3u8
#EXTINF:-1 tvg-id="CinemaxAsia.sg@HD" group-title="Cable Movies",Cinemax (1080p)
https://cri-streamer3.cdn.3bbtv.com:8443/3bb/live/107/107.mpd
#EXTINF:-1 tvg-id="Cinemax.us@West" group-title="Cable Movies",Cinemax (1080p)
http://23.237.104.106:8080/USA_CINEMAX_WEST/index.m3u8
#EXTINF:-1 tvg-id="CinemaxLatinAmerica.us@SD" group-title="Cable Movies",Cinemax (720p)
https://streaming.onnethn.com/CINEMAX/playlist.m3u8
#EXTINF:-1 tvg-id="Cinemax.cz@Czechia" group-title="Cable Movies",Cinemax (1080p)
http://88.212.15.50/live/test_cinemax_hd_hevc/playlist.m3u8
#EXTINF:-1 tvg-id="CinemaxHits.us@East" group-title="Cable Movies",Cinemax Hits (720p)
http://23.237.104.106:8080/USA_MOREMAX/index.m3u8
#EXTINF:-1 tvg-id="CinemaxClassics.us@East" group-title="Cable Movies",Cinemax Classics (1080p)
http://23.237.104.106:8080/USA_5STARMAX/index.m3u8
#EXTINF:-1 tvg-id="AnimexHIDIVE.us@SD" group-title="Anime",Anime x HIDIVE (1080p)
https://jmp2.uk/plu-6793eaa4bc03978b9bc63db1.m3u8
#EXTINF:-1 tvg-id="Crunchyroll.us@SD" group-title="Anime",Crunchyroll (720p)
https://jmp2.uk/plu-65652f7fc0fc88000883537a.m3u8
#EXTINF:-1 tvg-id="RetroCrush.us@SD" group-title="Anime",RetroCrush (1080p)
https://linear-899.frequency.stream/dist/cineverse/899/hls/master/playlist.m3u8
#EXTINF:-1 tvg-id="PlutoTVAnime.us@SD" group-title="Anime",Pluto TV Anime (720p)
https://jmp2.uk/plu-5812b7d3249444e05d09cc49.m3u8
#EXTINF:-1 tvg-id="PlutoTVAnimeMovies.us@SD" group-title="Anime",Pluto TV Anime Movies (720p)
https://jmp2.uk/plu-67ed8f7e443f0671bc2b2368.m3u8
#EXTINF:-1 tvg-id="ToonamiAftermath.us@SD" group-title="Anime",Toonami Aftermath (480p)
http://api.toonamiaftermath.com:3000/est/playlist.m3u8
#EXTINF:-1 tvg-id="AnimaxAsia.in@SD" group-title="Anime",Animax Asia (1080p) [Geo-blocked]
https://amg02159-kcglobal-amg02159c1-samsung-in-521.playouts.now.amagi.tv/playlist/amg02159-kcglobal-animax-samsungin/playlist.m3u8
#EXTINF:-1 tvg-id="WarnerTVAsia.us@SD" group-title="Cable Movies",Warner TV Asia (720p)
https://cdn4.skygo.mn/live/disk1/Warner/HLSv3-FTA/Warner.m3u8
#EXTINF:-1 tvg-id="CartoonNetworkAsia.sg@HD" group-title="Kids",Cartoon Network (720p)
https://cdn4.skygo.mn/live/disk1/Cartoon_Network/HLSv3-FTA/Cartoon_Network.m3u8
#EXTINF:-1 tvg-id="CartoonNetwork.us@East" group-title="Kids",Cartoon Network (1080p)
http://edge02.cdn.omxx.net/live/en/us/unit/cartoon_network/index.m3u8
#EXTINF:-1 tvg-id="AXN.us@SD" group-title="Cable Movies",AXN (720p)
http://50.7.120.34:8080/AXN_BLACK/index.m3u8
#EXTINF:-1 tvg-id="AXNLatinAmerica.us@CentralAmerica" group-title="Cable Movies",AXN (1080p)
http://138.121.15.230:9002/AXN/index.m3u8
#EXTINF:-1 tvg-id="FX.us@East" group-title="Cable Movies",FX (720p)
http://23.237.104.27:8080/USA_FX/index.m3u8
#EXTINF:-1 tvg-id="AMCThrillers.us@SD" group-title="Cable Movies",AMC Thrillers (1080p)
https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8
#EXTINF:-1 tvg-id="Starz.us@East" group-title="Cable Movies",Starz (720p)
http://23.237.104.27:8080/USA_STARZ/index.m3u8
#EXTINF:-1 tvg-id="DiscoveryChannel.us@East" group-title="Cable",Discovery Channel (1080p)
http://23.237.104.27:8080/USA_DISCOVERY/index.m3u8
#EXTINF:-1 tvg-id="NationalGeographicWild.us@East" group-title="Cable",National Geographic Wild (1080p)
http://23.237.104.106:8080/USA_NAT_GEO_WILD/index.m3u8
#EXTINF:-1 tvg-id="ComedyCentral.us@East" group-title="Cable",Comedy Central (1080p)
http://23.237.104.27:8080/USA_COMEDY_CENTRAL/index.m3u8
#EXTINF:-1 tvg-id="ESPN.us@East" group-title="Sports",ESPN (1080p)
http://23.237.104.27:8080/USA_ESPN1/index.m3u8
#EXTINF:-1 tvg-id="NBATV.us@East" group-title="Sports",NBA TV (720p)
http://23.237.104.106:8080/USA_NBA/index.m3u8
`;

export function isLiveTvId(id: string): boolean {
  return String(id || '').trim().startsWith('iptv_');
}

function slugifyChannelId(raw: string): string {
  const clean = String(raw || '')
    .toLowerCase()
    .replace(/@[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return clean || 'channel';
}

function normalizeMergeKey(title: string): string {
  return slugifyChannelId(title).replace(/_(hd|sd|global)$/i, '');
}

function toSafePosterProxy(rawUrl: string): string {
  const parsed = validateExternalUrlSyntax(rawUrl);
  if (!parsed) return '';
  return `/api/poster-proxy?u=${encodeURIComponent(parsed.toString())}`;
}

function cleanChannelTitle(rawTitle: string): {
  title: string;
  quality: string;
  isGeoBlocked: boolean;
  isNot247: boolean;
} {
  let title = String(rawTitle || '').trim();
  const isGeoBlocked = /\[geo-blocked\]/i.test(title);
  const isNot247 = /\[not\s*24\/7\]/i.test(title);
  const qualityMatch = title.match(/\((\d{3,4}p)\)/i);
  const quality = qualityMatch?.[1] ? qualityMatch[1].toUpperCase() : 'HD';

  title = title
    .replace(/\[geo-blocked\]/gi, '')
    .replace(/\[not\s*24\/7\]/gi, '')
    .replace(/\(\d{3,4}p\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    title: title || 'Live TV Channel',
    quality,
    isGeoBlocked,
    isNot247,
  };
}

function extractExtInfAttr(header: string, attr: string): string {
  const escaped = attr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = header.match(new RegExp(`${escaped}="([^"]*)"`, 'i'));
  return m?.[1]?.trim() || '';
}

function isExcludedRestream(
  parsedUrl: URL,
  tvgId: string,
  allowExcludedHosts: boolean,
): boolean {
  const host = parsedUrl.hostname.toLowerCase();
  const pathLower = parsedUrl.pathname.toLowerCase();
  if (
    !allowExcludedHosts &&
    EXCLUDED_STREAM_HOSTS.some((blocked) => host === blocked || host.endsWith(`.${blocked}`))
  ) {
    return true;
  }
  // Skip non-PH foreign channels that occasionally appear in regional cross-listings
  if (tvgId && /\.(mn)$/i.test(tvgId.replace(/@.+$/, ''))) {
    return true;
  }
  // Skip audio-only radio feeds so the TV catalog stays video-playable
  if (
    pathLower.endsWith('.mp3') ||
    pathLower.endsWith('.aac') ||
    host.includes('zeno.fm') ||
    host.includes('radioca.st') ||
    host.includes('eradioportal.com') ||
    host.includes('radiojar.com')
  ) {
    return true;
  }
  return false;
}

export function parseM3uChannels(m3uText: string, options: ParseM3uOptions = {}): LiveTvChannel[] {
  const allowExcludedHosts = Boolean(options.allowExcludedHosts);
  const sourceLabel = options.sourceLabel || 'iptv-org';
  const lines = String(m3uText || '').split(/\r?\n/);
  const channels: LiveTvChannel[] = [];
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();

  let pendingHeader: string | null = null;
  let pendingUserAgent = '';
  let pendingHasDrm = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      pendingHeader = line;
      pendingUserAgent = extractExtInfAttr(line, 'http-user-agent');
      pendingHasDrm = false;
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const uaMatch = line.match(/http-user-agent=(.+)$/i);
      if (uaMatch?.[1]) {
        pendingUserAgent = uaMatch[1].trim();
      }
      continue;
    }

    if (line.startsWith('#KODIPROP:')) {
      if (/license_type|license_key|clearkey|widevine/i.test(line)) {
        pendingHasDrm = true;
      }
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    if (!pendingHeader) continue;
    const header = pendingHeader;
    const userAgent = pendingUserAgent;
    const hasDrm = pendingHasDrm;
    pendingHeader = null;
    pendingUserAgent = '';
    pendingHasDrm = false;

    if (hasDrm) continue;

    const parsedUrl = validateExternalUrlSyntax(line);
    if (!parsedUrl) continue;

    const tvgId = extractExtInfAttr(header, 'tvg-id');
    if (isExcludedRestream(parsedUrl, tvgId, allowExcludedHosts)) continue;

    const streamUrl = parsedUrl.toString();
    if (seenUrls.has(streamUrl)) continue;
    seenUrls.add(streamUrl);

    const commaIdx = header.lastIndexOf(',');
    const rawName = commaIdx >= 0 ? header.slice(commaIdx + 1) : '';
    const cleaned = cleanChannelTitle(rawName);
    const titleSlug = slugifyChannelId(cleaned.title);
    const enrichment =
      CHANNEL_ENRICHMENTS[titleSlug] ||
      CHANNEL_ENRICHMENTS[slugifyChannelId(tvgId)] ||
      CHANNEL_ENRICHMENTS[normalizeMergeKey(cleaned.title)];

    const groupRaw = extractExtInfAttr(header, 'group-title');
    if (groupRaw && groupRaw.toLowerCase() === 'radio') continue;

    const group =
      enrichment?.group ||
      (!groupRaw || groupRaw.toLowerCase() === 'undefined' ? 'General' : groupRaw);
    const logoUrl = extractExtInfAttr(header, 'tvg-logo');

    const baseSlug = slugifyChannelId(tvgId || cleaned.title);
    let id = enrichment?.canonicalId || `iptv_ph_${baseSlug}`;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${enrichment?.canonicalId || `iptv_ph_${baseSlug}`}_${suffix++}`;
    }
    seenIds.add(id);

    const lowerPath = parsedUrl.pathname.toLowerCase();
    const isDash = lowerPath.endsWith('.mpd');
    const isHls = !isDash;
    const quality = isDash && cleaned.quality === 'HD' ? '1080P' : cleaned.quality;

    const mirror: LiveTvMirror = {
      url: streamUrl,
      sourceLabel,
      isHls,
      isDash,
      quality,
      userAgent: userAgent || undefined,
    };

    channels.push({
      id,
      tvgId,
      title: cleaned.title,
      group,
      logoUrl,
      streamUrl,
      mirrors: [mirror],
      sourceLabel,
      aliases: enrichment?.aliases || [],
      priority: enrichment?.priority ?? (sourceLabel === 'DizonPHTV' ? 75 : 20),
      isGeoBlocked: cleaned.isGeoBlocked,
      isNot247: cleaned.isNot247,
      isHls,
      isDash,
      quality,
    });
  }

  channels.sort((a, b) => {
    const score = (ch: LiveTvChannel) => {
      let s = ch.priority * 10;
      if (!ch.isGeoBlocked) s += 10_000;
      if (ch.streamUrl.startsWith('https://')) s += 4;
      if (!ch.isNot247) s += 1;
      return s;
    };
    return score(b) - score(a);
  });

  return channels;
}

export function mergeChannelLists(lists: LiveTvChannel[][]): LiveTvChannel[] {
  const byMergeKey = new Map<string, LiveTvChannel>();
  const seenIds = new Set<string>();

  for (const list of lists) {
    for (const ch of list) {
      const mergeKey = normalizeMergeKey(ch.title);
      const existing = byMergeKey.get(mergeKey);
      if (existing) {
        const existingUrls = new Set(existing.mirrors.map((m) => m.url));
        for (const mirror of ch.mirrors) {
          if (!existingUrls.has(mirror.url)) {
            existing.mirrors.push(mirror);
            existingUrls.add(mirror.url);
          }
        }
        if (!existing.logoUrl && ch.logoUrl) {
          existing.logoUrl = ch.logoUrl;
        }
        if (ch.aliases.length > 0) {
          const aliasSet = new Set([...existing.aliases, ...ch.aliases]);
          existing.aliases = Array.from(aliasSet);
        }
        existing.priority = Math.max(existing.priority, ch.priority);
        if (!ch.isGeoBlocked) {
          existing.isGeoBlocked = false;
        }
        continue;
      }

      const enrichment =
        CHANNEL_ENRICHMENTS[slugifyChannelId(ch.title)] ||
        CHANNEL_ENRICHMENTS[slugifyChannelId(ch.tvgId)] ||
        CHANNEL_ENRICHMENTS[mergeKey];
      const baseId = enrichment?.canonicalId || ch.id;
      let id = baseId;
      let suffix = 2;
      while (seenIds.has(id)) {
        id = `${baseId}_${suffix++}`;
      }
      seenIds.add(id);

      byMergeKey.set(mergeKey, {
        ...ch,
        id,
        mirrors: ch.mirrors.map((m) => ({ ...m })),
        aliases: [...ch.aliases],
      });
    }
  }

  const merged = Array.from(byMergeKey.values());
  merged.sort((a, b) => {
    const score = (ch: LiveTvChannel) => {
      let s = ch.priority * 10;
      if (!ch.isGeoBlocked) s += 10_000;
      if (ch.mirrors.some((m) => m.url.startsWith('https://'))) s += 4;
      if (!ch.isNot247) s += 1;
      return s;
    };
    return score(b) - score(a);
  });

  return merged;
}

export function mapChannelToMediaItem(channel: LiveTvChannel): MediaItem {
  const poster = toSafePosterProxy(channel.logoUrl);
  const tags: string[] = ['LIVE', channel.group];
  if (channel.isGeoBlocked) tags.push('PH IP');

  const enrichment = CHANNEL_ENRICHMENTS[slugifyChannelId(channel.title)];
  const note = enrichment?.descriptionNote ? ` ${enrichment.descriptionNote}` : '';
  const isInternationalCable =
    channel.sourceLabel.includes('Cable/Anime') ||
    channel.id.startsWith('iptv_cable_') ||
    channel.group === 'Cable Movies' ||
    channel.group === 'Anime' ||
    channel.group === 'Cable';
  const regionLabel = isInternationalCable ? 'Cable & Anime' : 'Philippines';

  return {
    id: channel.id,
    title: channel.title,
    poster,
    year: 'LIVE',
    score: '',
    subjectType: 2,
    runtime: tags.join(' · '),
    genre: `Live TV · ${channel.group}`,
    country: regionLabel,
    description: `${channel.title} — Live ${channel.group} TV channel.${note}${
      channel.isGeoBlocked ? ' May require a regional IP address if geo-blocked.' : ''
    }`,
  };
}

interface ProbeEntry {
  ok: boolean;
  status?: number;
  checkedAtMs: number;
}

export class LiveTvService {
  private cachedChannels: { items: LiveTvChannel[]; expiresAt: number } | null = null;
  private inflight: Promise<LiveTvChannel[]> | null = null;
  private probeCache = new Map<string, ProbeEntry>();

  constructor(
    private readonly playlistUrl = PH_PLAYLIST_URL,
    private readonly dizonPlaylistUrl = DIZON_PH_PLAYLIST_URL,
    private readonly pilipinasPlaylistUrl = IPTV_PILIPINAS_PLAYLIST_URL,
  ) {}

  private async fetchPlaylistText(url: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          'User-Agent': 'SabayWatch/1.0',
          Accept: 'audio/x-mpegurl, application/x-mpegurl, text/plain, */*',
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Playlist returned HTTP ${res.status}`);
      }
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  private async loadChannels(): Promise<LiveTvChannel[]> {
    const now = Date.now();
    if (this.cachedChannels && this.cachedChannels.expiresAt > now) {
      return this.cachedChannels.items;
    }
    if (this.inflight) {
      return this.inflight;
    }

    this.inflight = (async () => {
      const cableAnimeChannels = parseM3uChannels(FALLBACK_CABLE_AND_ANIME_M3U, {
        allowExcludedHosts: true,
        sourceLabel: 'Cable/Anime',
      });

      try {
        const [dizonRes, pilipinasRes, iptvOrgRes] = await Promise.allSettled([
          this.dizonPlaylistUrl ? this.fetchPlaylistText(this.dizonPlaylistUrl) : Promise.reject(new Error('disabled')),
          this.pilipinasPlaylistUrl ? this.fetchPlaylistText(this.pilipinasPlaylistUrl) : Promise.reject(new Error('disabled')),
          this.playlistUrl ? this.fetchPlaylistText(this.playlistUrl) : Promise.reject(new Error('disabled')),
        ]);

        const dizonChannels =
          dizonRes.status === 'fulfilled'
            ? parseM3uChannels(dizonRes.value, {
                allowExcludedHosts: true,
                sourceLabel: 'DizonPHTV',
              })
            : parseM3uChannels(FALLBACK_DIZON_M3U, {
                allowExcludedHosts: true,
                sourceLabel: 'DizonPHTV (Backup)',
              });

        const pilipinasChannels =
          pilipinasRes.status === 'fulfilled'
            ? parseM3uChannels(pilipinasRes.value, {
                allowExcludedHosts: true,
                sourceLabel: 'IPTV-Pilipinas',
              })
            : [];

        const iptvOrgChannels =
          iptvOrgRes.status === 'fulfilled'
            ? parseM3uChannels(iptvOrgRes.value, {
                allowExcludedHosts: false,
                sourceLabel: 'iptv-org',
              })
            : parseM3uChannels(FALLBACK_PUBLIC_PH_M3U, {
                allowExcludedHosts: false,
                sourceLabel: 'iptv-org (Backup)',
              });

        const merged = mergeChannelLists([
          dizonChannels.length > 0
            ? dizonChannels
            : parseM3uChannels(FALLBACK_DIZON_M3U, {
                allowExcludedHosts: true,
                sourceLabel: 'DizonPHTV (Backup)',
              }),
          cableAnimeChannels,
          pilipinasChannels,
          iptvOrgChannels.length > 0
            ? iptvOrgChannels
            : parseM3uChannels(FALLBACK_PUBLIC_PH_M3U, {
                allowExcludedHosts: false,
                sourceLabel: 'iptv-org (Backup)',
              }),
        ]);

        if (merged.length > 0) {
          this.cachedChannels = {
            items: merged,
            expiresAt: Date.now() + CACHE_TTL_MS,
          };
          return merged;
        }
        if (this.cachedChannels) {
          return this.cachedChannels.items;
        }
        return mergeChannelLists([
          parseM3uChannels(FALLBACK_DIZON_M3U, {
            allowExcludedHosts: true,
            sourceLabel: 'Backup',
          }),
          cableAnimeChannels,
        ]);
      } catch {
        if (this.cachedChannels) {
          return this.cachedChannels.items;
        }
        return mergeChannelLists([
          parseM3uChannels(FALLBACK_DIZON_M3U, {
            allowExcludedHosts: true,
            sourceLabel: 'DizonPHTV (Backup)',
          }),
          cableAnimeChannels,
          parseM3uChannels(FALLBACK_PUBLIC_PH_M3U, {
            allowExcludedHosts: false,
            sourceLabel: 'iptv-org (Backup)',
          }),
        ]);
      } finally {
        this.inflight = null;
      }
    })();

    return this.inflight;
  }

  public async probeStreamUrl(rawUrl: string): Promise<ProbeEntry> {
    const now = Date.now();
    const cached = this.probeCache.get(rawUrl);
    if (cached && now - cached.checkedAtMs < PROBE_CACHE_TTL_MS) {
      return cached;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_200);
    let result: ProbeEntry = { ok: false, checkedAtMs: now };

    try {
      const safeUrl = await assertSafeExternalUrl(rawUrl);
      const isZteOtt =
        safeUrl.port === '6610' || rawUrl.includes('live_hls.zte.com');
      const res = await fetch(rawUrl, {
        method: 'GET',
        headers: {
          'User-Agent': isZteOtt
            ? 'ExoPlayerLib/2.18.7'
            : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
        redirect: 'follow',
        signal: controller.signal,
      });

      let validManifest = res.ok || res.status === 206;
      if (validManifest) {
        const snippet = (await res.text()).slice(0, 512);
        const isTextStream =
          rawUrl.toLowerCase().includes('.m3u8') || rawUrl.toLowerCase().includes('.mpd');
        if (isTextStream && snippet.trim().length > 0) {
          validManifest =
            snippet.includes('#EXTM3U') ||
            snippet.includes('<MPD') ||
            snippet.includes('<?xml');
        }
      } else {
        await res.body?.cancel().catch(() => {});
      }

      result = {
        ok: validManifest,
        status: res.status,
        checkedAtMs: Date.now(),
      };
    } catch {
      result = {
        ok: false,
        checkedAtMs: Date.now(),
      };
    } finally {
      clearTimeout(timer);
    }

    if (this.probeCache.size > 200) {
      this.probeCache.clear();
    }
    this.probeCache.set(rawUrl, result);
    return result;
  }

  private getChannelHealth(channel: LiveTvChannel): 'online' | 'offline' | 'unknown' {
    const now = Date.now();
    let sawFreshFalse = false;
    for (const mirror of channel.mirrors) {
      const entry = this.probeCache.get(mirror.url);
      if (entry && now - entry.checkedAtMs < PROBE_CACHE_TTL_MS) {
        if (entry.ok) return 'online';
        sawFreshFalse = true;
      }
    }
    return sawFreshFalse ? 'offline' : 'unknown';
  }

  private sortChannelsWithHealth(channels: LiveTvChannel[]): LiveTvChannel[] {
    return [...channels].sort((a, b) => {
      const healthRank = (ch: LiveTvChannel) => {
        const h = this.getChannelHealth(ch);
        if (h === 'online') return 2;
        if (h === 'unknown') return 1;
        return 0;
      };
      const hr = healthRank(b) - healthRank(a);
      if (hr !== 0) return hr;
      return b.priority - a.priority;
    });
  }

  public summarizeChannels(channels: LiveTvChannel[]): LiveTvChannelSummary[] {
    return channels.map((ch) => ({
      id: ch.id,
      title: ch.title,
      group: ch.group,
      quality: ch.quality,
      sourceLabel: ch.sourceLabel,
      isGeoBlocked: ch.isGeoBlocked,
      health: this.getChannelHealth(ch),
      mirrorsCount: ch.mirrors.length,
    }));
  }

  public async getPhChannels(): Promise<MediaItem[]> {
    const channels = this.sortChannelsWithHealth(await this.loadChannels());
    return channels.map(mapChannelToMediaItem);
  }

  public async getPhChannelDirectory(): Promise<{
    items: MediaItem[];
    channels: LiveTvChannelSummary[];
  }> {
    const channels = this.sortChannelsWithHealth(await this.loadChannels());
    return {
      items: channels.map(mapChannelToMediaItem),
      channels: this.summarizeChannels(channels),
    };
  }

  public async probeAllChannelsHealth(): Promise<{
    items: MediaItem[];
    channels: LiveTvChannelSummary[];
    checkedAtMs: number;
  }> {
    const rawChannels = await this.loadChannels();
    const batchSize = 6;
    for (let i = 0; i < rawChannels.length; i += batchSize) {
      const slice = rawChannels.slice(i, i + batchSize);
      await Promise.all(
        slice.map(async (ch) => {
          for (const mirror of ch.mirrors) {
            const probe = await this.probeStreamUrl(mirror.url);
            if (probe.ok) break;
          }
        }),
      );
    }

    const sorted = this.sortChannelsWithHealth(rawChannels);
    return {
      items: sorted.map(mapChannelToMediaItem),
      channels: this.summarizeChannels(sorted),
      checkedAtMs: Date.now(),
    };
  }

  public async searchPhChannels(query: string): Promise<MediaItem[]> {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const channels = this.sortChannelsWithHealth(await this.loadChannels());
    const normalizedQuery = q.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    const isGenericLiveQuery =
      normalizedQuery === 'live' ||
      normalizedQuery === 'live tv' ||
      normalizedQuery === 'livetv' ||
      normalizedQuery === 'tv' ||
      normalizedQuery === 'ph' ||
      normalizedQuery === 'philippines' ||
      normalizedQuery === 'ph tv' ||
      normalizedQuery === 'pinoy tv' ||
      normalizedQuery === 'channel' ||
      normalizedQuery === 'channels';

    const matched = isGenericLiveQuery
      ? channels
      : channels.filter((ch) => {
          const hay = [
            ch.title,
            ch.group,
            ch.tvgId,
            ...ch.aliases,
            ch.id.startsWith('iptv_ph_') ? 'philippines live tv ph' : 'live tv cable',
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(q) || hay.includes(normalizedQuery);
        });

    return matched.map(mapChannelToMediaItem);
  }

  public async getDetail(id: string): Promise<MediaDetail> {
    const channels = await this.loadChannels();
    const channel = channels.find((ch) => ch.id === id);
    if (!channel) {
      throw new Error('Live TV channel not found.');
    }
    const base = mapChannelToMediaItem(channel);
    return {
      ...base,
      seasons: [],
      actors: [],
    };
  }

  public async getStreamBundle(id: string): Promise<StreamBundle> {
    const channels = await this.loadChannels();
    const channel = channels.find((ch) => ch.id === id);
    if (!channel) {
      throw new Error('Live TV channel not found.');
    }

    const mirrorProbes = await Promise.all(
      channel.mirrors.map(async (mirror, index) => ({
        mirror,
        index,
        probe: await this.probeStreamUrl(mirror.url),
      })),
    );

    const orderedMirrors = [...mirrorProbes].sort((a, b) => {
      if (a.probe.ok !== b.probe.ok) return a.probe.ok ? -1 : 1;
      return a.index - b.index;
    });

    const sources: StreamSource[] = orderedMirrors.map(({ mirror, probe }, idx) => {
      let hostLabel = mirror.sourceLabel || 'Live Stream';
      try {
        hostLabel = new URL(mirror.url).hostname;
      } catch {
        // ignore
      }

      const statusTag = probe.ok ? 'Online' : 'Backup';
      return {
        id: `${channel.id}-live-${idx + 1}`,
        label: `${mirror.sourceLabel} · ${mirror.isDash ? 'DASH' : 'HLS'} ${mirror.quality} (${statusTag})`,
        url: mirror.url,
        proxiedUrl: `/api/media-proxy?u=${encodeURIComponent(mirror.url)}`,
        compatUrl: `/api/play-compat?u=${encodeURIComponent(mirror.url)}`,
        isLive: true,
        quality: mirror.quality,
        codec: mirror.isDash ? 'DASH' : 'HLS',
        isHls: mirror.isHls,
        isDash: mirror.isDash,
        hasCookie: false,
        hostLabel,
      };
    });

    const anyAlive = orderedMirrors.some((m) => m.probe.ok);
    const activeHost = sources[0]?.hostLabel || 'Live Stream';

    let warning: string | undefined;
    if (!anyAlive) {
      warning =
        'This channel link appears offline or blocked from the server right now. Try Retry mirrors or switch to another live PH channel.';
    } else if (channel.isGeoBlocked) {
      warning = 'This public broadcast may require a Philippine IP address if it fails to load.';
    }

    return {
      subjectId: channel.id,
      season: 1,
      episode: 1,
      title: channel.title,
      sources,
      subtitles: [],
      activeHost,
      warning,
    };
  }
}
