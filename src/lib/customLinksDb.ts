import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { MediaItem } from '../shared/types';
import { isBilibiliVideoUrl, isFacebookVideoUrl, isPornhubVideoUrl } from '../shared/videoLinks';
import { OperationType, db, handleFirestoreError } from './firebase';

export const CUSTOM_LINK_COLLECTION = 'customLinks';
export const CUSTOM_LINK_ID_RE = /^custom-[a-zA-Z0-9_-]{4,64}$/;
export const CUSTOM_LINK_CATEGORIES = [
  'trending',
  'aireels',
  'porn',
  'pornai',
  'movie',
  'tv',
  'kdrama',
  'anime',
  'action',
  'horror',
  'comedy',
  'romance',
  'top',
] as const;

export const MAX_CUSTOM_TITLE_LEN = 140;
export const MAX_CUSTOM_URL_LEN = 2048;
export const MAX_CUSTOM_RUNTIME_LEN = 32;

const HTTP_URL_RE = /^https?:\/\/.+/i;

interface FirestoreCustomLinkDoc {
  id?: string;
  title?: string;
  customUrl?: string;
  bannerUrl?: string;
  subtitleUrl?: string;
  catalogCategory?: string;
  year?: string;
  runtime?: string;
  isPublic?: boolean;
  createdByUid?: string;
  addedByName?: string;
  createdAt?: Timestamp | { toMillis?: () => number };
}

export interface SaveCloudCustomLinkInput {
  id?: string;
  title: string;
  customUrl: string;
  bannerUrl?: string;
  subtitleUrl?: string;
  category: string;
  year?: string;
  runtime?: string;
  addedByName?: string;
}

export function isHttpUrl(raw: string): boolean {
  const clean = String(raw || '').trim();
  return clean.length >= 8 && clean.length <= MAX_CUSTOM_URL_LEN && HTTP_URL_RE.test(clean);
}

export function unwrapPosterProxyUrl(raw: string | undefined): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (clean.startsWith('/api/poster-proxy?u=')) {
    try {
      const inner = decodeURIComponent(clean.slice('/api/poster-proxy?u='.length));
      return isHttpUrl(inner) ? inner : '';
    } catch {
      return '';
    }
  }
  return isHttpUrl(clean) ? clean : '';
}

export function toProxiedBannerUrl(raw: string | undefined): string {
  const clean = unwrapPosterProxyUrl(raw);
  if (!clean) return '';
  return `/api/poster-proxy?u=${encodeURIComponent(clean)}`;
}

function generateCustomLinkId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `custom-${hex}`;
}

function mapDocToMediaItem(docId: string, raw: FirestoreCustomLinkDoc): MediaItem | null {
  const id = String(raw.id || docId).trim();
  const customUrl = String(raw.customUrl || '').trim();
  const catalogCategory = String(raw.catalogCategory || '').trim().toLowerCase();
  if (!CUSTOM_LINK_ID_RE.test(id)) return null;
  if (!isHttpUrl(customUrl)) return null;
  if (!(CUSTOM_LINK_CATEGORIES as readonly string[]).includes(catalogCategory)) return null;

  const proxiedBanner = toProxiedBannerUrl(raw.bannerUrl);
  const rawSub = String(raw.subtitleUrl || '').trim();
  const subtitleUrl = rawSub && isHttpUrl(rawSub) ? rawSub : undefined;
  const createdAtMs =
    raw.createdAt && typeof raw.createdAt.toMillis === 'function'
      ? raw.createdAt.toMillis()
      : Date.now();

  return {
    id,
    title: String(raw.title || 'Saved Stream').trim().slice(0, MAX_CUSTOM_TITLE_LEN) || 'Saved Stream',
    poster: proxiedBanner,
    banner: proxiedBanner,
    year: /^\d{4}$/.test(String(raw.year || '')) ? String(raw.year) : String(new Date().getUTCFullYear()),
    score: '',
    subjectType: 1,
    isCustom: true,
    customUrl,
    customSubtitleUrl: subtitleUrl,
    catalogCategory,
    runtime: String(
      raw.runtime ||
        (isFacebookVideoUrl(customUrl)
          ? 'Facebook'
          : isBilibiliVideoUrl(customUrl)
            ? 'Bilibili'
            : isPornhubVideoUrl(customUrl)
              ? 'Direct Link'
              : 'Direct Link'),
    )
      .trim()
      .slice(0, MAX_CUSTOM_RUNTIME_LEN),
    createdAtMs,
    createdByUid: typeof raw.createdByUid === 'string' ? raw.createdByUid : undefined,
    addedByName:
      typeof raw.addedByName === 'string' && raw.addedByName.trim()
        ? raw.addedByName.trim().slice(0, 40)
        : undefined,
  };
}

export function subscribePublicCustomLinks(
  onItems: (items: MediaItem[]) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = CUSTOM_LINK_COLLECTION;
  const q = query(
    collection(db, path),
    where('isPublic', '==', true),
    limit(100),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const parsed: MediaItem[] = [];
      for (const docSnap of snapshot.docs) {
        const mapped = mapDocToMediaItem(docSnap.id, docSnap.data() as FirestoreCustomLinkDoc);
        if (mapped) parsed.push(mapped);
      }
      parsed.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onItems(parsed);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
  );
}

export async function saveCustomLinkToFirestore(
  input: SaveCloudCustomLinkInput,
  user: User,
): Promise<MediaItem> {
  if (!user.emailVerified) {
    throw new Error('Please sign in with a verified Google account to save shared links.');
  }

  const cleanCat = String(input.category || '').trim().toLowerCase();
  if (!(CUSTOM_LINK_CATEGORIES as readonly string[]).includes(cleanCat)) {
    throw new Error('Please select which catalog to save this link to first.');
  }

  const customUrl = String(input.customUrl || '').trim();
  if (!isHttpUrl(customUrl)) {
    throw new Error('Please paste a valid http:// or https:// video link.');
  }

  const bannerUrl = unwrapPosterProxyUrl(input.bannerUrl);
  if (input.bannerUrl && input.bannerUrl.trim() && !bannerUrl) {
    throw new Error('Banner URL must start with http:// or https://.');
  }

  const subtitleUrl = String(input.subtitleUrl || '').trim();
  if (subtitleUrl && !isHttpUrl(subtitleUrl)) {
    throw new Error('Subtitle URL must start with http:// or https://.');
  }

  const id =
    input.id && CUSTOM_LINK_ID_RE.test(input.id.trim())
      ? input.id.trim()
      : generateCustomLinkId();

  const fallbackTitle = isFacebookVideoUrl(customUrl)
    ? 'Facebook Video'
    : isBilibiliVideoUrl(customUrl)
      ? 'Bilibili Video'
      : isPornhubVideoUrl(customUrl)
        ? 'Direct Video'
        : 'Saved Stream';
  const title =
    String(input.title || '').replace(/\s+/g, ' ').trim().slice(0, MAX_CUSTOM_TITLE_LEN) ||
    fallbackTitle;
  const year = /^\d{4}$/.test(String(input.year || ''))
    ? String(input.year)
    : String(new Date().getUTCFullYear());
  const runtime = (
    String(input.runtime || '').trim() ||
    (isFacebookVideoUrl(customUrl)
      ? 'Facebook'
      : isBilibiliVideoUrl(customUrl)
        ? 'Bilibili'
        : isPornhubVideoUrl(customUrl)
          ? 'Direct Link'
          : 'Direct Link')
  ).slice(0, MAX_CUSTOM_RUNTIME_LEN);
  const rawEmailPrefix = (user.email || '').split('@')[0] || '';
  const addedByName = (
    String(input.addedByName || '').trim() ||
    String(user.displayName || '').trim() ||
    rawEmailPrefix ||
    'Member'
  )
    .replace(/\s+/g, ' ')
    .slice(0, 40);

  const docPath = `${CUSTOM_LINK_COLLECTION}/${id}`;
  try {
    await setDoc(doc(db, CUSTOM_LINK_COLLECTION, id), {
      id,
      title,
      customUrl,
      bannerUrl,
      subtitleUrl,
      catalogCategory: cleanCat,
      year,
      runtime,
      isPublic: true,
      createdByUid: user.uid,
      addedByName,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }

  const proxiedBanner = toProxiedBannerUrl(bannerUrl);
  return {
    id,
    title,
    poster: proxiedBanner,
    banner: proxiedBanner,
    year,
    score: '',
    subjectType: 1,
    isCustom: true,
    customUrl,
    customSubtitleUrl: subtitleUrl || undefined,
    catalogCategory: cleanCat,
    runtime,
    createdAtMs: Date.now(),
    createdByUid: user.uid,
    addedByName,
  };
}

export async function deleteCustomLinkFromFirestore(id: string): Promise<void> {
  const cleanId = String(id || '').trim();
  if (!CUSTOM_LINK_ID_RE.test(cleanId)) {
    throw new Error('Invalid saved link ID.');
  }
  const docPath = `${CUSTOM_LINK_COLLECTION}/${cleanId}`;
  try {
    await deleteDoc(doc(db, CUSTOM_LINK_COLLECTION, cleanId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, docPath);
  }
}
