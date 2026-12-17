/**
 * The hold keeps a player from signing a second stake while the first may still go through: a money path.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Held, type Store } from "./held.js";

class MapStore implements Store {
  readonly items = new Map<string, string>();
  getItem(key: string) {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.items.set(key, value);
  }
}

test("a hold outlives the page: a new one on the same storage still sees it", () => {
  const store = new MapStore();
  new Held(store, "nova-held-testnet-").hold("CPLAYER", 500);
  assert.equal(new Held(store, "nova-held-testnet-").until("CPLAYER"), 500);
});

test("each account and each network is held apart", () => {
  const store = new MapStore();
  new Held(store, "nova-held-testnet-").hold("CONE", 500);
  assert.equal(new Held(store, "nova-held-testnet-").until("CTWO"), 0);
  assert.equal(new Held(store, "nova-held-local-").until("CONE"), 0);
});

test("a hold is never shortened", () => {
  const held = new Held(new MapStore(), "p-");
  held.hold("CPLAYER", 500);
  held.hold("CPLAYER", 400);
  assert.equal(held.until("CPLAYER"), 500);
  held.hold("CPLAYER", 600);
  assert.equal(held.until("CPLAYER"), 600);
});

test("a browser that refuses storage still holds, for the life of the page", () => {
  const refusing: Store = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  const held = new Held(refusing, "p-");
  held.hold("CPLAYER", 500);
  assert.equal(held.until("CPLAYER"), 500);
  assert.equal(new Held(null, "p-").until("CPLAYER"), 0);
});

test("a stored value that is not a number holds nothing", () => {
  const store = new MapStore();
  store.setItem("p-CPLAYER", "garbage");
  assert.equal(new Held(store, "p-").until("CPLAYER"), 0);
});
