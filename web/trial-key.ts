/**
 * The trial account's key: made by the browser, kept by the browser, impossible to export, like the second key. It is
 * written before its account's creation leaves, so that a page closed while opening finds the same key, and the same
 * address, when it opens again (lib/trial.ts). Erasing this browser's data erases it, and the trial account with it.
 */
import type { TrialHeld } from "../lib/opening.js";

export interface TrialKey extends TrialHeld {
  /** One trial key per network: its name, or on a local network the contract's address, as the account's records. */
  place: string;
  keys: CryptoKeyPair;
  publicKey: Uint8Array;
}

const DATABASE = "nova-trial-key";
const STORE = "keys";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "place" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = action(database.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    database.close();
  }
}

export const loadTrialKey = (place: string) => run<TrialKey | undefined>("readonly", (store) => store.get(place) as IDBRequest<TrialKey | undefined>);

export const saveTrialKey = (key: TrialKey) => run("readwrite", (store) => store.put(key));

/**
 * Runs `action` while no other tab of this browser runs it for the same network: two tabs tapping at once make one
 * key, so one account. Without the browser's locks (before Safari 15.4), it runs at once.
 */
export function oneTabAtATime<T>(place: string, action: () => Promise<T>): Promise<T> {
  if (typeof navigator === "undefined" || !navigator.locks) return action();
  return navigator.locks.request(`nova-trial-${place}`, action);
}
