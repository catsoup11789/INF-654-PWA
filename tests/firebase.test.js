import { test } from 'node:test';
import assert from 'node:assert/strict';

test('Firestore rules enforce private ownership, shape, immutable IDs and deletion markers', async () => {
  const signup = async () => {
    const response = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ returnSecureToken: true }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const owner = await signup();
  const other = await signup();
  const url = `http://127.0.0.1:8085/v1/projects/demo-the-void/databases/(default)/documents/users/${owner.localId}/history/rules-record`;
  const record = {
    id: 'rules-record', question: 'Private?', answer: 'Yes.', commentary: '', category: 'Food',
    sequence: '001', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    revision: crypto.randomUUID(), deleted: false,
  };
  const write = (value, token = owner.idToken) => fetch(url, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: Object.fromEntries(Object.entries(value).map(([key, field]) => [
        key, typeof field === 'boolean' ? { booleanValue: field } : { stringValue: field },
      ])),
    }),
  });
  assert.equal((await write(record)).status, 200);
  assert.equal((await fetch(url)).status, 403);
  assert.equal((await fetch(url, { headers: { Authorization: `Bearer ${other.idToken}` } })).status, 403);
  assert.equal((await write(record, other.idToken)).status, 403);
  assert.equal((await fetch(url.replace('/rules-record', ''), { headers: { Authorization: `Bearer ${other.idToken}` } })).status, 403);
  assert.equal((await write({ ...record, id: 'another-id' })).status, 403);
  assert.equal((await write({ ...record, question: '' })).status, 403);
  assert.equal((await write({ ...record, createdAt: 'different' })).status, 403);
  assert.equal((await write({ ...record, deleted: true })).status, 200);
  assert.equal((await fetch(url, { method: 'DELETE', headers: { Authorization: `Bearer ${owner.idToken}` } })).status, 403);
});
