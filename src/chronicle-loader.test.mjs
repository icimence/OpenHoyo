import test from 'node:test';
import assert from 'node:assert/strict';
import { createChronicleLoader } from './chronicle-loader.ts';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };
function harness(account, uid, kind) {
  let active = true;
  let records = [];
  const cache = deferred(), network = deferred(), calls = [], errors = [], busy = [];
  const loader = createChronicleLoader({
    active: () => active,
    readCache: () => { calls.push(['cache', account, uid, kind]); return cache.promise; },
    fetchRemote: () => { calls.push(['remote', account, uid, kind]); return network.promise; },
    publish: data => { records = data; },
    busy: b => busy.push(b), failed: e => errors.push(e),
  });
  return { loader, cache, network, calls, errors, busy, records: () => records, detach: () => { active = false; } };
}
for (const kind of ['abyss', 'theater', 'hard']) {
  for (const [scenario, account, uid] of [['role switch', 1, 'B'], ['account switch / same UID', 2, 'A'], ['account and role switch', 2, 'B']]) {
    test(`${kind}: ${scenario}; stale cache, network and finally ignored`, async () => {
      const a = harness(1, 'A', kind), b = harness(account, uid, kind);
      const pa = a.loader.start(); a.detach(); const pb = b.loader.start();
      assert.deepEqual(b.records(), []);
      b.cache.resolve(['B cache']); await tick();
      assert.deepEqual(b.records(), ['B cache']);
      a.cache.resolve(['A cache']); a.network.resolve(['A remote']); await pa;
      assert.deepEqual(a.records(), []); assert.deepEqual(a.busy, [true]);
      assert.deepEqual(b.records(), ['B cache']); assert.deepEqual(b.busy, [true]);
      b.network.resolve(['B remote']); await pb;
      assert.deepEqual(b.records(), ['B remote']);
      assert.deepEqual(b.calls, [['cache', account, uid, kind], ['remote', account, uid, kind]]);
      assert.deepEqual(b.busy, [true, false]);
    });
  }
}
test('remote success (including empty) beats late local cache', async () => {
  for (const fresh of [[], ['fresh']]) {
    const a = harness(1, 'A', 'abyss'); const p = a.loader.start();
    a.network.resolve(fresh); await tick(); a.cache.resolve(['stale']); await p;
    assert.deepEqual(a.records(), fresh);
  }
});
test('network failure retains own cache even if cache resolves later', async () => {
  for (const cacheFirst of [true, false]) {
    const a = harness(2, 'B', 'hard'); const p = a.loader.start();
    if (cacheFirst) { a.cache.resolve(['own']); await tick(); }
    a.network.reject(new Error('offline')); await tick();
    if (!cacheFirst) a.cache.resolve(['own']);
    await p; assert.deepEqual(a.records(), ['own']); assert.equal(a.errors.length, 1);
    assert.deepEqual(a.busy, [true, false]);
  }
});
test('cache failure does not stop remote; repeat clicks are single-flight', async () => {
  const a = harness(1, 'A', 'theater'); const p = a.loader.start();
  await a.loader.refresh(); a.cache.reject(new Error('db')); a.network.resolve(['remote']); await p;
  assert.deepEqual(a.records(), ['remote']); assert.equal(a.calls.length, 2);
});
test('detached failure never reports toast or changes busy state', async () => {
  const a = harness(1, 'A', 'abyss'); const p = a.loader.start(); a.detach();
  a.cache.reject(new Error('db')); a.network.reject(new Error('offline')); await p;
  assert.deepEqual(a.errors, []); assert.deepEqual(a.busy, [true]);
});
test('A -> B -> A has distinct mount lifetime even with identical identity', async () => {
  const old = harness(1, 'A', 'abyss'), current = harness(1, 'A', 'abyss');
  const p = old.loader.start(); old.detach(); const q = current.loader.start();
  current.cache.resolve([]); current.network.resolve(['new']); await q;
  old.cache.resolve(['old local']); old.network.resolve(['old remote']); await p;
  assert.deepEqual(old.records(), []); assert.deepEqual(current.records(), ['new']);
});
test('both cache and refresh fail: no foreign fallback and retry works', async () => {
  let attempts = 0, data = [], errors = 0;
  const loader = createChronicleLoader({active:()=>true, readCache:async()=>{throw Error('db')},
    fetchRemote:async()=>{if (++attempts===1) throw Error('offline'); return ['own'];},
    publish:r=>{data=r}, busy:()=>{}, failed:()=>{errors++}});
  await loader.start(); assert.deepEqual(data, []); assert.equal(errors, 1);
  await loader.refresh(); assert.deepEqual(data, ['own']);
});
