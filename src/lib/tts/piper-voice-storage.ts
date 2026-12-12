"use client";

const DB_NAME = "houseno14-piper-voices";
const DB_VERSION = 1;
const STORE = "assets";

type StoredAsset = {
  url: string;
  body: ArrayBuffer;
  contentType: string;
  status: number;
  statusText: string;
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("indexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onerror = () => reject(req.error ?? new Error("idb open failed"));
    req.onsuccess = () => resolve(req.result);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "url" });
      }
    };
  });
}

export async function idbGetVoiceResponse(url: string): Promise<Response | null> {
  try {
    const db = await openDb();
    const row = await new Promise<StoredAsset | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const get = tx.objectStore(STORE).get(url);
      get.onerror = () => reject(get.error);
      get.onsuccess = () => resolve(get.result as StoredAsset | undefined);
    });
    db.close();
    if (!row?.body) return null;
    return new Response(row.body, {
      status: row.status,
      statusText: row.statusText,
      headers: { "Content-Type": row.contentType },
    });
  } catch {
    return null;
  }
}

export async function idbPutVoiceResponse(url: string, res: Response): Promise<void> {
  try {
    const body = await res.clone().arrayBuffer();
    const contentType = res.headers.get("Content-Type") ?? "application/octet-stream";
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const put = tx.objectStore(STORE).put({
        url,
        body,
        contentType,
        status: res.status,
        statusText: res.statusText,
      } satisfies StoredAsset);
      put.onerror = () => reject(put.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Quota or private mode — ignore.
  }
}

export async function idbHasVoiceAssets(urls: string[]): Promise<boolean> {
  for (const url of urls) {
    const hit = await idbGetVoiceResponse(url);
    if (!hit?.ok) return false;
  }
  return urls.length > 0;
}