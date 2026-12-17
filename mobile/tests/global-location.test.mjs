import test from 'node:test';
import assert from 'node:assert/strict';
import { createTracker } from '../src/location/tracker.ts';

function setup() {
  const calls = [];
  const coords = { latitude: 53.91, longitude: 27.56, accuracy: 10 };
  let saved = { ...coords, timestamp: Date.now() - 60000 };
  const provider = {
    hasServicesEnabledAsync: async () => true,
    getForegroundPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
    requestForegroundPermissionsAsync: async () => { throw Error('unexpected permission request'); },
    async watch(next, error) {
      const entry = { next: () => next({ coords, timestamp: Date.now() }), error, removed: false };
      calls.push(entry);
      return { remove() { entry.removed = true; } };
    },
  };
  const tracker = createTracker(provider, { read: async () => saved, save: async fix => { saved = fix; } });
  return { tracker, provider, calls, saved: () => saved };
}

test('cached coordinates are display-only and multiple consumers share one watcher', async () => {
  const { tracker, calls, saved } = setup();
  await Promise.all([tracker.check(), tracker.check(true)]);
  await tracker.check();
  assert.equal(calls.length, 1);
  assert.equal(tracker.getSnapshot().state.status, 'loading');
  assert.deepEqual(tracker.getSnapshot().position, saved());
  calls[0].next();
  assert.equal(tracker.getSnapshot().state.status, 'success');
  assert.deepEqual(saved(), tracker.getSnapshot().state.fix);
  tracker.stop();
  calls[0].next();
  assert.equal(tracker.getSnapshot().state.status, 'idle');
  await tracker.check();
  assert.equal(calls.length, 2);
  assert.equal(calls[0].removed, true);
});

test('disabled GPS preserves last position, resumes and retries watcher errors', async () => {
  const { tracker, calls, provider } = setup();
  await tracker.check();
  calls[0].next();
  const last = tracker.getSnapshot().position;
  provider.hasServicesEnabledAsync = async () => false;
  await tracker.check();
  assert.equal(tracker.getSnapshot().state.status, 'error');
  assert.equal(tracker.getSnapshot().position, last);
  assert.equal(calls[0].removed, true);
  provider.hasServicesEnabledAsync = async () => true;
  await tracker.check();
  calls[1].error();
  await tracker.check();
  calls[2].next();
  assert.equal(tracker.getSnapshot().state.status, 'success');
});

test('permission revocation clears cached position and rejects late callbacks', async () => {
  const { tracker, calls, provider, saved } = setup();
  await tracker.check();
  calls[0].next();
  provider.getForegroundPermissionsAsync = async () => ({ granted: false, canAskAgain: false });
  await tracker.check();
  calls[0].next();
  assert.equal(tracker.getSnapshot().position, null);
  assert.equal(tracker.getSnapshot().state.blocked, true);
  assert.equal(saved(), null);
});

test('late native subscription is released after backgrounding', async () => {
  const { tracker, provider } = setup();
  let resolve, removed = false;
  provider.watch = () => new Promise(done => { resolve = done; });
  const result = tracker.check();
  await new Promise(done => setImmediate(done));
  tracker.stop();
  resolve({ remove() { removed = true; } });
  await result;
  assert.equal(removed, true);
});

test('silent GPS expires after 30 seconds and stale fixes never become live', async t => {
  const { tracker, calls } = setup();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await tracker.check();
  calls[0].next();
  const last = tracker.getSnapshot().position;
  t.mock.timers.tick(31000);
  await tracker.check();
  assert.equal(tracker.getSnapshot().state.status, 'error');
  assert.equal(tracker.getSnapshot().position, last);
  assert.equal(calls[0].removed, true);
  await tracker.check();
  assert.equal(tracker.getSnapshot().state.status, 'loading');
});
