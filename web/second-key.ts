/**
 * The second key: made by the browser, kept by the browser, impossible to export. The player's account lets it
 * call our contract only, until an end date, so that a bet needs no fingerprint.
 */
import type { AuthDigestSigner } from "smart-account-kit";
import { createEd25519Signer } from "smart-account-kit";

export interface SecondKey {
  player: string;
  nova: string;
  keys: CryptoKeyPair;
  publicKey: Uint8Array;
  /** The rule of the player's account that allows this key. */
  ruleId: number;
  /** The last ledger at which the chain accepts it. */
  validUntil: number;
}

const DATABASE = "nova-second-key";
const STORE = "keys";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: ["player", "nova"] });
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

export const loadSecondKey = (player: string, nova: string) =>
  run<SecondKey | undefined>("readonly", (store) => store.get([player, nova]) as IDBRequest<SecondKey | undefined>);

export const saveSecondKey = (key: SecondKey) => run("readwrite", (store) => store.put(key));

export async function makeKeys(): Promise<{ keys: CryptoKeyPair; publicKey: Uint8Array }> {
  const keys = (await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"])) as CryptoKeyPair;
  return { keys, publicKey: new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey)) };
}

/** Plugs the browser's key into the kit's signing. */
export function signerOf(key: Pick<SecondKey, "keys" | "publicKey">, verifier: string): AuthDigestSigner {
  return {
    signer: createEd25519Signer(verifier, key.publicKey as Buffer),
    signAuthDigest: async (digest) =>
      new Uint8Array(await crypto.subtle.sign("Ed25519", key.keys.privateKey, new Uint8Array(digest))) as Buffer,
  };
}
