import {
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import type { AppReloadAnnouncement } from '../shared/types';
import { OperationType, db, handleFirestoreError, isAdminUser } from './firebase';

export const APP_CONTROL_COLLECTION = 'appControl';
export const APP_CONTROL_LIVE_DOC = 'live';
export const RELOAD_ID_RE = /^reload-[a-zA-Z0-9_-]{4,56}$/;
export const MAX_RELOAD_MESSAGE_LEN = 280;
export const DEFAULT_RELOAD_ANNOUNCEMENT =
  'May bagong update at fixes para mas smooth at better experience ang panonood. Magre-reload ang app saglit.';

interface FirestoreAppControlDoc {
  reloadId?: string;
  message?: string;
  delaySec?: number;
  senderMemberId?: string;
  announcedBy?: string;
  updatedByUid?: string;
  updatedAt?: Timestamp | { toMillis?: () => number };
}

export function generateReloadId(): string {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `reload-${Date.now().toString(36)}-${hex}`.slice(0, 64);
}

export function sanitizeReloadMessage(raw: string): string {
  const clean = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, MAX_RELOAD_MESSAGE_LEN);
  return clean || DEFAULT_RELOAD_ANNOUNCEMENT;
}

export function clampReloadDelaySec(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 5;
  return Math.max(0, Math.min(15, Math.round(num)));
}

export function subscribeAppReload(
  onReload: (announcement: AppReloadAnnouncement) => void,
  onError?: (err: Error) => void,
): Unsubscribe {
  const path = `${APP_CONTROL_COLLECTION}/${APP_CONTROL_LIVE_DOC}`;
  const ref = doc(db, APP_CONTROL_COLLECTION, APP_CONTROL_LIVE_DOC);
  let initialSnapshotHandled = false;
  let lastSeenReloadId = '';

  return onSnapshot(
    ref,
    (snapshot) => {
      if (!snapshot.exists()) {
        initialSnapshotHandled = true;
        return;
      }
      const data = snapshot.data() as FirestoreAppControlDoc;
      const reloadId = String(data.reloadId || '').trim();
      if (!RELOAD_ID_RE.test(reloadId)) {
        initialSnapshotHandled = true;
        return;
      }

      // First snapshot represents state that already existed before this page loaded.
      if (!initialSnapshotHandled) {
        initialSnapshotHandled = true;
        lastSeenReloadId = reloadId;
        return;
      }

      if (reloadId === lastSeenReloadId) return;
      lastSeenReloadId = reloadId;

      const issuedAtMs =
        data.updatedAt && typeof data.updatedAt.toMillis === 'function'
          ? data.updatedAt.toMillis()
          : Date.now();

      onReload({
        reloadId,
        message: sanitizeReloadMessage(data.message || ''),
        delaySec: clampReloadDelaySec(data.delaySec),
        senderMemberId:
          typeof data.senderMemberId === 'string' ? data.senderMemberId.slice(0, 64) : undefined,
        announcedBy: String(data.announcedBy || 'kiro').slice(0, 32) || 'kiro',
        issuedAtMs,
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        if (onError) {
          onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
        }
      }
    },
  );
}

export async function publishAppReloadToFirestore(
  input: {
    reloadId: string;
    message: string;
    delaySec: number;
    senderMemberId: string;
    announcedBy?: string;
  },
  user: User,
): Promise<void> {
  if (!isAdminUser(user)) {
    throw new Error('Sign in with the verified kiroshiko70@gmail.com account to sync ais-pre.');
  }
  const reloadId = RELOAD_ID_RE.test(input.reloadId) ? input.reloadId : generateReloadId();
  const message = sanitizeReloadMessage(input.message);
  const delaySec = clampReloadDelaySec(input.delaySec);
  const senderMemberId = String(input.senderMemberId || 'kiro-admin').trim().slice(0, 64) || 'kiro-admin';
  const announcedBy = String(input.announcedBy || 'kiro').trim().slice(0, 32) || 'kiro';

  const path = `${APP_CONTROL_COLLECTION}/${APP_CONTROL_LIVE_DOC}`;
  try {
    await setDoc(doc(db, APP_CONTROL_COLLECTION, APP_CONTROL_LIVE_DOC), {
      reloadId,
      message,
      delaySec,
      senderMemberId,
      announcedBy,
      updatedByUid: user.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
