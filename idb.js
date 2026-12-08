'use strict';

const DB_NAME = 'nfl_picks_cache';
const DB_VERSION = 5;
const STORES = [
  'currentUser',
  'users',
  'picks',
  'teams',
  'games',
  'oddsQuotes',
  'leaderboard',
  'syncMeta',
  'teamLogos',
  'queuedPicks',
];
const DATA_STORES = [
  'users',
  'picks',
  'teams',
  'games',
  'oddsQuotes',
  'leaderboard',
  'syncMeta',
];

let dbPromise = null;

function requestToPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionToPromise(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

function openDb() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onblocked = () => console.warn('NFL picks cache DB open blocked by another tab');

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('currentUser')) {
        db.createObjectStore('currentUser', { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains('users')) {
        db.createObjectStore('users', { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains('picks')) {
        const store = db.createObjectStore('picks', { keyPath: 'id' });
        store.createIndex('by_user_game', ['userId', 'gameId']);
        store.createIndex('by_user_status', ['userId', 'status']);
        store.createIndex('by_game', 'gameId');
        store.createIndex('by_placed_at', 'placedAt');
      }

      if (!db.objectStoreNames.contains('games')) {
        const store = db.createObjectStore('games', { keyPath: 'espnId' });
        store.createIndex('by_season_week', ['seasonYear', 'seasonTypeCode', 'week']);
        store.createIndex('by_kickoff', 'kickoffAt');
        store.createIndex('by_completed', 'completed');
      }

      if (!db.objectStoreNames.contains('teams')) {
        const store = db.createObjectStore('teams', { keyPath: 'espnId' });
        store.createIndex('by_abbreviation', 'abbreviation');
      }

      if (!db.objectStoreNames.contains('oddsQuotes')) {
        const store = db.createObjectStore('oddsQuotes', { keyPath: 'id' });
        store.createIndex('by_game', 'gameId');
        store.createIndex('by_game_market_side', ['gameId', 'marketType', 'side']);
      }

      if (!db.objectStoreNames.contains('leaderboard')) {
        const store = db.createObjectStore('leaderboard', { keyPath: 'id' });
        store.createIndex('by_scope', 'scope');
        store.createIndex('by_scope_season_week', ['scope', 'seasonYear', 'week']);
        store.createIndex('by_profit', 'profit');
      }

      if (!db.objectStoreNames.contains('syncMeta')) {
        db.createObjectStore('syncMeta', { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains('teamLogos')) {
        db.createObjectStore('teamLogos', { keyPath: 'espnId' });
      }

      if (!db.objectStoreNames.contains('queuedPicks')) {
        const store = db.createObjectStore('queuedPicks', { keyPath: 'key' });
        store.createIndex('by_user', 'userId');
        store.createIndex('by_user_week', ['userId', 'weekKey']);
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

function leaderboardId(row) {
  return [row.scope, row.userId, row.seasonYear || 0, row.week || 0].join(':');
}

function syncMetaRow(payload) {
  return {
    key: 'sync',
    schemaVersion: payload.schemaVersion || DB_VERSION,
    revision: Number(payload.revision) || 0,
    syncedAt: payload.syncedAt || new Date().toISOString(),
  };
}

async function replaceAll(payload) {
  const db = await openDb();
  const transaction = db.transaction([...DATA_STORES, 'currentUser'], 'readwrite');

  for (const name of DATA_STORES) {
    transaction.objectStore(name).clear();
  }

  if (payload.currentUser) {
    transaction.objectStore('currentUser').put(payload.currentUser);
  }

  for (const user of payload.users || []) {
    transaction.objectStore('users').put(user);
  }
  for (const pick of payload.picks || []) {
    transaction.objectStore('picks').put(pick);
  }
  for (const team of payload.teams || []) {
    transaction.objectStore('teams').put(team);
  }
  for (const game of payload.games || []) {
    transaction.objectStore('games').put(game);
  }
  for (const quote of payload.oddsQuotes || []) {
    transaction.objectStore('oddsQuotes').put(quote);
  }
  for (const row of payload.leaderboard || []) {
    transaction.objectStore('leaderboard').put({ ...row, id: leaderboardId(row) });
  }

  transaction.objectStore('syncMeta').put(syncMetaRow(payload));
  await transactionToPromise(transaction);
}

async function applyChanges(payload) {
  const db = await openDb();
  const transaction = db.transaction(DATA_STORES, 'readwrite');

  for (const deletion of payload.deletes || []) {
    const store = transaction.objectStore(deletion.store);
    if (!store) continue;
    if (deletion.onlyIfPresent) {
      const existing = await requestToPromise(store.get(deletion.id));
      if (existing) store.delete(deletion.id);
    } else {
      store.delete(deletion.id);
    }
  }

  for (const change of payload.changes || []) {
    const store = transaction.objectStore(change.store);
    if (store) store.put(change.row);
  }

  if (Array.isArray(payload.leaderboard)) {
    const board = transaction.objectStore('leaderboard');
    board.clear();
    for (const row of payload.leaderboard) {
      board.put({ ...row, id: leaderboardId(row) });
    }
  }

  if (payload.revision !== undefined || payload.syncedAt) {
    transaction.objectStore('syncMeta').put(syncMetaRow(payload));
  }

  await transactionToPromise(transaction);
}

async function getAll(storeName) {
  const db = await openDb();
  const transaction = db.transaction(storeName, 'readonly');
  return requestToPromise(transaction.objectStore(storeName).getAll());
}

async function getSyncMeta() {
  const rows = await getAll('syncMeta');
  return rows[0] || null;
}

async function setCurrentUser(user) {
  const db = await openDb();
  const transaction = db.transaction('currentUser', 'readwrite');
  const store = transaction.objectStore('currentUser');
  store.clear();
  if (user) store.put(user);
  await transactionToPromise(transaction);
}

async function clearUserScope() {
  const db = await openDb();
  const transaction = db.transaction('currentUser', 'readwrite');
  transaction.objectStore('currentUser').clear();
  await transactionToPromise(transaction);
}

async function getTeamLogos() {
  return getAll('teamLogos');
}

async function hasTeamLogos() {
  const rows = await getTeamLogos();
  return rows.length >= 32;
}

async function putTeamLogos(logos) {
  const db = await openDb();
  const transaction = db.transaction('teamLogos', 'readwrite');
  const store = transaction.objectStore('teamLogos');
  for (const logo of logos || []) {
    if (!logo || !logo.espnId) continue;
    store.put({
      espnId: String(logo.espnId),
      abbreviation: logo.abbreviation || '',
      fullName: logo.fullName || '',
      mimeType: logo.mimeType || 'image/png',
      blob: logo.blob,
    });
  }
  await transactionToPromise(transaction);
}

async function getQueuedPicks(userId) {
  const db = await openDb();
  const transaction = db.transaction('queuedPicks', 'readonly');
  const store = transaction.objectStore('queuedPicks');
  const rows = userId === undefined || userId === null || userId === ''
    ? await requestToPromise(store.getAll())
    : await requestToPromise(store.index('by_user').getAll(Number(userId)));
  return (rows || []).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
}

async function putQueuedPick(record) {
  const db = await openDb();
  const transaction = db.transaction('queuedPicks', 'readwrite');
  transaction.objectStore('queuedPicks').put(record);
  await transactionToPromise(transaction);
}

async function deleteQueuedPicks(keys) {
  const db = await openDb();
  const transaction = db.transaction('queuedPicks', 'readwrite');
  const store = transaction.objectStore('queuedPicks');
  for (const key of keys || []) store.delete(key);
  await transactionToPromise(transaction);
}

async function clearQueuedPicksForUser(userId) {
  const rows = await getQueuedPicks(userId);
  await deleteQueuedPicks(rows.map((row) => row.key));
}

async function clearAll() {
  const db = await openDb();
  const transaction = db.transaction(STORES, 'readwrite');
  for (const name of STORES) {
    transaction.objectStore(name).clear();
  }
  await transactionToPromise(transaction);
}

window.NFL_IDB = {
  DB_NAME,
  DB_VERSION,
  openDb,
  replaceAll,
  applyChanges,
  getAll,
  getSyncMeta,
  setCurrentUser,
  clearUserScope,
  getQueuedPicks,
  putQueuedPick,
  deleteQueuedPicks,
  clearQueuedPicksForUser,
  getTeamLogos,
  hasTeamLogos,
  putTeamLogos,
  clearAll,
};
