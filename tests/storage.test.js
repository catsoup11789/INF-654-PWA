import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { HistoryStore } from '../assets/js/history-store.js';
import { historySeeds } from '../assets/js/history-seeds.js';

const legacy = (values = {}) => ({ getItem: (key) => values[key] ?? null });
const record = (id = 'test-id') => ({
  id, question: 'A question?', answer: 'An answer.', commentary: '', category: 'Food',
  sequence: '006', createdAt: '2026-11-15T12:00:00.000Z',
});
const setup = async (storage = legacy(), seeds = []) => {
  const indexedDB = new IDBFactory();
  const store = new HistoryStore({ indexedDB });
  await store.open(storage, seeds);
  return { store, indexedDB };
};
const remote = () => {
  const documents = new Map();
  return {
    documents,
    async put(entry) { documents.set(entry.id, structuredClone(entry)); },
    async list() { return [...documents.values()]; },
  };
};

test('CRUD and pending deletes persist across database reopening', async () => {
  const { store, indexedDB } = await setup();
  await store.create(record());
  await store.update('test-id', { question: 'Edited?', answer: 'Yes.', commentary: 'Updated.' });
  const reopened = new HistoryStore({ indexedDB });
  await reopened.open(legacy(), []);
  assert.equal(reopened.list()[0].id, 'test-id');
  assert.equal(reopened.list()[0].answer, 'Yes.');
  assert.equal(reopened.pendingCount, 1);
  await reopened.remove('test-id');
  const final = new HistoryStore({ indexedDB });
  await final.open(legacy(), []);
  assert.equal(final.list().length, 0);
  assert.equal((await final.pending())[0].deleted, true);
});

test('migration seeds once, preserves legacy IDs and respects cleared history', async () => {
  const input = legacy({ 'void-history-entries': JSON.stringify([record()]) });
  const { store, indexedDB } = await setup(input, historySeeds);
  assert.equal(store.list().length, 6);
  const second = new HistoryStore({ indexedDB });
  await second.open(input, historySeeds);
  assert.equal(second.list().length, 6);
  assert.equal(second.list()[0].id, 'test-id');
  const cleared = await setup(legacy({ 'void-history-cleared': 'true' }), historySeeds);
  assert.equal(cleared.store.list().length, 0);
});

test('competing initializers do not seed duplicates', async () => {
  const indexedDB = new IDBFactory();
  const stores = [new HistoryStore({ indexedDB }), new HistoryStore({ indexedDB })];
  await Promise.all(stores.map((store) => store.open(legacy(), historySeeds)));
  assert.equal(stores[0].list().length, 5);
  assert.equal((await stores[1].pending()).length, 5);
});

test('malformed legacy input is reported and can be repaired before retrying', async () => {
  const indexedDB = new IDBFactory();
  const store = new HistoryStore({ indexedDB });
  await assert.rejects(store.open(legacy({ 'void-history-entries': '{}' }), historySeeds), /malformed/);
  const retry = new HistoryStore({ indexedDB });
  await retry.open(legacy(), historySeeds);
  assert.equal(retry.list().length, 5);
});

test('repeated sync uses stable IDs without duplicates', async () => {
  const { store } = await setup();
  const cloud = remote();
  await store.create(record());
  await store.synchronize(cloud);
  await store.update('test-id', { question: 'Changed?', answer: 'Yes.', commentary: '' });
  await store.synchronize(cloud);
  await store.synchronize(cloud);
  assert.equal(cloud.documents.size, 1);
  assert.equal(cloud.documents.get('test-id').answer, 'Yes.');
  await store.refresh();
  assert.equal(store.pendingCount, 0);
});

test('new edits during upload survive acknowledgement and are uploaded next', async () => {
  const { store } = await setup();
  const cloud = remote();
  await store.create(record());
  const put = cloud.put;
  let first = true;
  cloud.put = async (entry) => {
    if (first) {
      first = false;
      await store.update(entry.id, { question: 'Newer?', answer: 'Newer!', commentary: '' });
    }
    await put(entry);
  };
  await store.synchronize(cloud);
  assert.equal(cloud.documents.get('test-id').answer, 'Newer!');
  assert.equal(store.list()[0].answer, 'Newer!');
});

test('delete during upload is not lost and downloaded tombstones stay hidden', async () => {
  const { store } = await setup();
  const cloud = remote();
  await store.create(record());
  const put = cloud.put;
  let first = true;
  cloud.put = async (entry) => {
    if (first) { first = false; await store.remove(entry.id); }
    await put(entry);
  };
  await store.synchronize(cloud);
  assert.equal(cloud.documents.get('test-id').deleted, true);
  assert.equal(store.list().length, 0);
});

test('remote reads cannot overwrite local changes made during refresh', async () => {
  const { store } = await setup();
  const cloud = remote();
  await store.create(record());
  await store.synchronize(cloud);
  const list = cloud.list;
  cloud.list = async () => {
    const snapshot = await list();
    await store.update('test-id', { question: 'Pending?', answer: 'Keep me.', commentary: '' });
    return snapshot;
  };
  await store.synchronize(cloud);
  assert.equal(store.list()[0].answer, 'Keep me.');
  assert.equal(store.pendingCount, 1);
});

test('failed writes retain pending data for an idempotent retry', async () => {
  const { store } = await setup();
  await store.create(record());
  await assert.rejects(store.synchronize({ put: async () => { throw new Error('permission denied'); } }), /permission denied/);
  assert.equal((await store.pending()).length, 1);
  const cloud = remote();
  await store.synchronize(cloud);
  assert.equal(cloud.documents.size, 1);
});

test('permanent rejections are skipped without blocking other changes until retried or edited', async () => {
  const { store } = await setup();
  await store.create(record('rejected'));
  await store.create(record('accepted'));
  const cloud = remote();
  const put = cloud.put;
  cloud.put = async (entry) => {
    if (entry.id === 'rejected') throw Object.assign(new Error('Not allowed.'), { status: 403, permanent: true });
    return put(entry);
  };
  await store.synchronize(cloud);
  assert.deepEqual([...cloud.documents.keys()], ['accepted']);
  assert.equal(store.syncState('accepted'), 'synced');
  assert.equal(store.syncState('rejected'), 'failed');
  assert.equal(store.failedCount, 1);
  assert.equal(store.pendingCount, 1);
  // A later sync does not resend the same rejected revision.
  await store.synchronize(cloud);
  assert.equal(store.syncState('rejected'), 'failed');
  // Editing creates a new revision that is retried.
  await store.update('rejected', { question: 'Edited?', answer: 'Yes.', commentary: '' });
  assert.equal(store.syncState('rejected'), 'pending');
  cloud.put = put;
  await store.synchronize(cloud);
  assert.equal(store.syncState('rejected'), 'synced');
  assert.equal(cloud.documents.size, 2);
});

test('a manual retry resends a rejected revision', async () => {
  const { store } = await setup();
  await store.create(record());
  await store.synchronize({
    put: async () => { throw Object.assign(new Error('Invalid.'), { status: 400, permanent: true }); },
    list: async () => [],
  });
  assert.equal(store.syncState('test-id'), 'failed');
  store.retryFailed();
  assert.equal(store.syncState('test-id'), 'pending');
  const cloud = remote();
  await store.synchronize(cloud);
  assert.equal(store.syncState('test-id'), 'synced');
  assert.equal(cloud.documents.size, 1);
});

test('clear queues all deletions and never reseeds after reload', async () => {
  const { store, indexedDB } = await setup(legacy(), historySeeds);
  await store.clear();
  assert.equal(store.list().length, 0);
  assert.equal((await store.pending()).filter((entry) => entry.deleted).length, 5);
  const reopened = new HistoryStore({ indexedDB });
  await reopened.open(legacy(), historySeeds);
  assert.equal(reopened.list().length, 0);
});

test('validation failure leaves both the record and queue unchanged', async () => {
  const { store } = await setup();
  await store.create(record());
  const revision = (await store.pending())[0].revision;
  await assert.rejects(store.update('test-id', { question: ' ', answer: 'Yes.' }), /invalid question/);
  assert.equal(store.list()[0].question, 'A question?');
  assert.equal((await store.pending())[0].revision, revision);
});
