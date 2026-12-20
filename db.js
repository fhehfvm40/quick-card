const DB_NAME = 'QuickCardDB';
const DB_VERSION = 1;
const STORE_CARDS = 'cards';
const STORE_META = 'meta';

const DEFAULT_TAGS = ['거래처', '고객', '파트너', '지인', '중요'];

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_CARDS)) {
        const store = db.createObjectStore(STORE_CARDS, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
        store.createIndex('name', 'name', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function getAllCards() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CARDS, 'readonly');
    const store = tx.objectStore(STORE_CARDS);
    const req = store.getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => {
        if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveCard(card) {
  const db = await openDB();
  const now = Date.now();
  const record = {
    ...card,
    id: card.id || `card_${now}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: card.createdAt || now,
    updatedAt: now
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CARDS, 'readwrite');
    const store = tx.objectStore(STORE_CARDS);
    const req = store.put(record);
    req.onsuccess = () => resolve(record);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteCard(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CARDS, 'readwrite');
    const store = tx.objectStore(STORE_CARDS);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getTags() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const store = tx.objectStore(STORE_META);
    const req = store.get('tags');
    req.onsuccess = () => {
      const data = req.result;
      resolve(data && Array.isArray(data.value) && data.value.length > 0 ? data.value : [...DEFAULT_TAGS]);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveTags(tags) {
  const db = await openDB();
  const unique = [...new Set(tags.map((t) => t.trim()).filter(Boolean))];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    const req = store.put({ key: 'tags', value: unique });
    req.onsuccess = () => resolve(unique);
    req.onerror = () => reject(req.error);
  });
}

export async function importCardsBulk(cards) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_CARDS, 'readwrite');
    const store = tx.objectStore(STORE_CARDS);
    for (const c of cards) {
      if (c && c.name) {
        store.put({
          ...c,
          id: c.id || `card_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          createdAt: c.createdAt || Date.now(),
          updatedAt: Date.now()
        });
      }
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
