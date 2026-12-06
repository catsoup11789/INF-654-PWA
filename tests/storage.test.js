import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { HistoryStore } from '../assets/js/history-store.js';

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

test('failed writes retain pending data for an idempotent retry', async () => {
  const { store } = await setup();
  await store.create(record());
  await assert.rejects(store.synchronize({ put: async () => { throw new Error('permission denied'); } }), /permission denied/);
  assert.equal((await store.pending()).length, 1);
  const cloud = remote();
  await store.synchronize(cloud);
  assert.equal(cloud.documents.size, 1);
});

test('app.js checks the same offline cache version that sw.js creates', async () => {
  const { readFile } = await import('node:fs/promises');
  const cacheName = (source, constant) => source.match(new RegExp(`const ${constant} = '([^']+)'`))?.[1];
  const worker = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../assets/js/app.js', import.meta.url), 'utf8');
  assert.ok(cacheName(worker, 'CACHE_NAME'));
  assert.equal(cacheName(app, 'OFFLINE_CACHE_NAME'), cacheName(worker, 'CACHE_NAME'));
});