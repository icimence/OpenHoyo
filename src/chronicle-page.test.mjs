import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const calls = [], notices = [], values = new Map();

const mocks = {
  './api': 'export const { api, errText } = globalThis.__chronicleMock;',
  './ui': 'export const toast = globalThis.__chronicleMock.toast;',
  './img': 'export const img = url => url;',
  './verify': 'export const fetchWithVerification = (_user, request) => request(); export const isRiskError = () => false;',
};
const queued = (action, ...scope) => new Promise((resolve, reject) => {
  calls.push({ action, scope, resolve, reject });
});
globalThis.__chronicleMock = {
  api: {
    chronicleList: (user, uid, kind) => queued('cache', user, uid, kind),
    chronicleRefresh: (user, uid, kind) => queued('remote', user, uid, kind),
  },
  toast: message => notices.push(message),
  errText: error => String(error),
};
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
}});
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/chronicle.ts') && Object.hasOwn(mocks, specifier)) {
      return { url: 'data:text/javascript,' + encodeURIComponent(mocks[specifier]), shortCircuit: true };
    }
    if (context.parentURL?.endsWith('/chronicle.ts') && specifier.startsWith('./')) {
      return next(specifier + '.ts', context);
    }
    return next(specifier, context);
  },
});
const { createHistory } = await import('./chronicle.ts');
hooks.deregister();
const { currentRoleOf, selectRole } = await import('./role.ts');
const tick = () => new Promise(resolve => setImmediate(resolve));
const makeUser = (id, ...uids) => ({ id, game_roles: uids.map(game_uid => ({ game_uid, game_biz: 'hk4e_cn' })) });

function host(user, kind) {
  const state = { active: true, data: [], hint: "", busy: false };
  const history = createHistory(user, kind, {
    active: () => state.active,
    publish: records => { state.data = records; },
    error: message => { state.hint = message; },
    busy: value => { state.busy = value; },
  });
  void history.start();
  return state;
}

test('role selection is restored per account, and rejects unbound UIDs', () => {
  values.clear();
  const a = makeUser(1, 'A', 'B'), b = makeUser(2, 'B', 'C');
  assert.equal(selectRole(a, 'B'), true);
  assert.equal(selectRole(b, 'C'), true);
  assert.equal(selectRole(a, 'C'), false);
  assert.equal(currentRoleOf(a).game_uid, 'B');
  assert.equal(currentRoleOf(b).game_uid, 'C');
  assert.equal(currentRoleOf(makeUser(1, 'A')).game_uid, 'A');
});

for (const kind of ["abyss", "theater", "hard"]) {
  test(`${kind} page controller: selected non-first role and late same-UID account switch`, async () => {
    calls.length = 0; notices.length = 0; values.clear();
    const a = makeUser(1, 'A', 'B'), b = makeUser(2, 'D', 'B');
    selectRole(a, 'B'); selectRole(b, 'B');
    const old = host(a, kind);
    old.active = false;
    const next = host(b, kind);
    assert.deepEqual(calls.map(c => [c.action, ...c.scope]), [
      ['cache', 1, 'B', kind], ['remote', 1, 'B', kind],
      ['cache', 2, 'B', kind], ['remote', 2, 'B', kind],
    ]);
    const period = n => kind === 'abyss'
      ? { schedule_id: n, start_time: 0, end_time: 0, is_unlock: false }
      : { schedule: { schedule_id: n, start_time: 0, end_time: 0 }, has_data: false, single: { has_data: false }, mp: { has_data: false } };
    calls[2].resolve([period(22)]); await tick();
    assert.deepEqual(next.data, [period(22)]);
    calls[0].resolve([period(11)]); calls[1].reject(new Error('old account error'));
    calls[3].reject(new Error('current refresh failure')); await tick();
    assert.deepEqual(next.data, [period(22)]);
    assert.deepEqual(old.data, []);
    assert.match(next.hint, /仅显示当前角色/);
    assert.equal(next.busy, false);
    assert.equal(notices.length, 1);
    assert.match(notices[0], /current refresh failure/);
  });
}
