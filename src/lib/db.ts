import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { repairFlaggedItemStatuses } from './flagged-items';
import { applyItemDecision, resolutionStateKey } from './item-resolution';
import { applyReportConfiguration, companyMappingKey } from './report-configuration';
import type { ReportConfiguration } from './types';
import type { ItemStatusAudit } from './types';
import type {
  AppSettings,
  CloseSession,
  DatabaseSnapshot,
  UploadedDocument,
} from './types';

const DB_NAME = 'closeflow-ai';
const DB_VERSION = 1;

interface CloseFlowDB extends DBSchema {
  sessions: {
    key: string;
    value: CloseSession;
    indexes: { 'by-updatedAt': string };
  };
  documents: {
    key: string;
    value: UploadedDocument;
    indexes: { 'by-session': string };
  };
  settings: {
    key: string;
    value: AppSettings;
  };
}

const SETTINGS_KEY = 'app-settings';
export const DEFAULT_REQUEST_TIMEOUT_MS = 520000;
const LEGACY_DEFAULT_TIMEOUT_MS = 120000;

/** Saved settings still on the old 2-minute default move to the current default. */
export function upgradeSettings(settings: AppSettings): AppSettings {
  return settings.requestTimeoutMs === LEGACY_DEFAULT_TIMEOUT_MS
    ? { ...settings, requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS }
    : settings;
}

export const DEFAULT_SETTINGS: AppSettings = {
  analyzeWebhookUrl: 'https://kiaitest.app.n8n.cloud/webhook/month-end-analyze-packet',
  resolveWebhookUrl: 'https://kiaitest.app.n8n.cloud/webhook/month-end-resolve-item',
  currency: 'USD',
  requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
};

let dbPromise: Promise<IDBPDatabase<CloseFlowDB>> | null = null;

function getDB(): Promise<IDBPDatabase<CloseFlowDB>> {
  if (!dbPromise) {
    dbPromise = openDB<CloseFlowDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('sessions')) {
          const store = db.createObjectStore('sessions', { keyPath: 'id' });
          store.createIndex('by-updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('documents')) {
          const store = db.createObjectStore('documents', { keyPath: 'id' });
          store.createIndex('by-session', 'closeSessionId');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }
      },
    });
  }
  return dbPromise;
}

/** Sessions */
export async function getAllSessions(): Promise<CloseSession[]> {
  const db = await getDB();
  const stored = await db.getAll('sessions');
  const all = stored.map(repairFlaggedItemStatuses);
  for (let i = 0; i < all.length; i++) {
    const session = all[i];
    if (session && session !== stored[i]) await db.put('sessions', session);
  }
  return all.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

export async function getSession(id: string): Promise<CloseSession | undefined> {
  const db = await getDB();
  const stored = await db.get('sessions', id);
  if (!stored) return undefined;
  const session = repairFlaggedItemStatuses(stored);
  if (session !== stored) await db.put('sessions', session);
  return session;
}

export async function putSession(session: CloseSession): Promise<void> {
  const db = await getDB();
  await db.put('sessions', repairFlaggedItemStatuses(session));
}

/** Compare and commit one verified transition atomically; stale verification never wins. */
export async function commitItemDecision(id: string, itemId: string, expectedState: string, audit: ItemStatusAudit): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('sessions', 'readwrite');
  const stored = await tx.store.get(id);
  if (!stored || resolutionStateKey(repairFlaggedItemStatuses(stored)) !== expectedState) {
    tx.abort();
    throw new Error('The accounting session changed during verification. Review the item and try again.');
  }
  await tx.store.put(applyItemDecision(repairFlaggedItemStatuses(stored), itemId, audit));
  await tx.done;
}

export async function deleteSession(id: string): Promise<void> {
  const db = await getDB();
  const tx = db.transaction('documents', 'readwrite');
  const docIndex = tx.store.index('by-session');
  let cursor = await docIndex.openCursor(id);
  while (cursor) {
    await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
  await db.delete('sessions', id);
}

/** Commit only report metadata against the latest stored session, keeping financial writes intact. */
export async function saveReportConfiguration(id: string, configuration: ReportConfiguration): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(['sessions', 'settings'], 'readwrite');
  const session = await tx.objectStore('sessions').get(id);
  if (!session) throw new Error('Session not found.');
  await tx.objectStore('sessions').put(applyReportConfiguration(session, configuration));
  const settings = await tx.objectStore('settings').get(SETTINGS_KEY) ?? DEFAULT_SETTINGS;
  const key = companyMappingKey(session.companyName);
  await tx.objectStore('settings').put({...settings, companyReportMappings:{...settings.companyReportMappings, [key]:{...settings.companyReportMappings?.[key], ...configuration.accountMappings}}}, SETTINGS_KEY);
  await tx.done;
}

/** Documents */
export async function putDocument(doc: UploadedDocument): Promise<void> {
  const db = await getDB();
  await db.put('documents', doc);
}

export async function getDocumentsForSession(
  sessionId: string,
): Promise<UploadedDocument[]> {
  const db = await getDB();
  return db.getAllFromIndex('documents', 'by-session', sessionId);
}

export async function getDocument(id: string): Promise<UploadedDocument | undefined> {
  const db = await getDB();
  return db.get('documents', id);
}

/** Settings */
export async function getSettings(): Promise<AppSettings> {
  const db = await getDB();
  const stored = await db.get('settings', SETTINGS_KEY);
  if (!stored) return DEFAULT_SETTINGS;
  const upgraded = upgradeSettings(stored);
  if (upgraded !== stored) await db.put('settings', upgraded, SETTINGS_KEY);
  return upgraded;
}

export async function putSettings(settings: AppSettings): Promise<void> {
  const db = await getDB();
  await db.put('settings', settings, SETTINGS_KEY);
}

/** Snapshot / data management */
export async function exportSnapshot(): Promise<DatabaseSnapshot> {
  const db = await getDB();
  const sessions = await getAllSessions();
  const documents = await db.getAll('documents');
  const settings = await getSettings();
  return {
    version: DB_VERSION,
    exportedAt: new Date().toISOString(),
    sessions,
    documents,
    settings,
  };
}

export async function clearAllData(): Promise<void> {
  const db = await getDB();
  await db.clear('sessions');
  await db.clear('documents');
  await db.clear('settings');
}

export async function importSnapshot(snapshot: DatabaseSnapshot): Promise<void> {
  const db = await getDB();
  const tx = db.transaction(
    ['sessions', 'documents', 'settings'],
    'readwrite',
  );
  await tx.objectStore('sessions').clear();
  await tx.objectStore('documents').clear();
  for (const s of snapshot.sessions ?? []) {
    await tx.objectStore('sessions').put(repairFlaggedItemStatuses(s));
  }
  for (const d of snapshot.documents ?? []) {
    await tx.objectStore('documents').put(d);
  }
  if (snapshot.settings) {
    await tx.objectStore('settings').put(snapshot.settings, SETTINGS_KEY);
  }
  await tx.done;
}
