const requestResult = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

const committed = (transaction) => new Promise((resolve, reject) => {
  transaction.oncomplete = resolve;
  transaction.onabort = () => reject(transaction.error || new Error('History transaction was aborted.'));
  transaction.onerror = () => reject(transaction.error);
});

export class HistoryStore {
  constructor({ name = 'the-void-history', indexedDB = globalThis.indexedDB, notify = () => {} } = {}) {
    this.name = name;
    this.indexedDB = indexedDB;
    this.notify = notify;
    this.records = [];
    this.pendingCount = 0;
    this.outbox = new Map();
    // Changes the cloud permanently rejected, by ID, with the revision that failed and why.
    this.failures = new Map();
  }

  get failedCount() {
    return this.failures.size;
  }

  // 'pending' waits for upload, 'failed' was rejected by the cloud, 'synced' matches the cloud.
  syncState(id) {
    const revision = this.outbox.get(id);
    if (revision === undefined) return 'synced';
    return this.failures.get(id)?.revision === revision ? 'failed' : 'pending';
  }

  retryFailed() {
    this.failures.clear();
  }

  async open(legacyStorage, seeds) {
    if (!this.indexedDB) throw new Error('Browser storage is unavailable. Allow this site to store data to save history.');
    const request = this.indexedDB.open(this.name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('records', { keyPath: 'id' });
      db.createObjectStore('outbox', { keyPath: 'id' });
      db.createObjectStore('meta');
    };
    request.onblocked = () => this.notify('error', 'History upgrade is blocked. Close other tabs and reload.');
    this.db = await requestResult(request);
    this.db.onversionchange = () => {
      this.db.close();
      this.notify('error', 'History storage changed in another tab. Reload this page.');
    };
    // Read legacy input before the transaction; malformed data must not mark migration complete.
    const check = this.db.transaction('meta');
    const migrated = await requestResult(check.objectStore('meta').get('migrated'));
    if (!migrated) {
      const legacy = JSON.parse(legacyStorage?.getItem('void-history-entries') || '[]');
      if (!Array.isArray(legacy)) throw new Error('Existing history is malformed. It has not been removed.');
      const entries = [
        ...(legacyStorage?.getItem('void-history-cleared') === 'true' ? [] : seeds),
        ...legacy,
      ].map((entry, index) => this.normalize({
        ...entry,
        id: entry.id || `void-legacy-${index}-${entry.createdAt}`,
      }));
      // The marker and all seeds/legacy records commit together, even across competing tabs.
      const tx = this.db.transaction(['records', 'outbox', 'meta'], 'readwrite');
      const done = committed(tx);
      const marker = tx.objectStore('meta').get('migrated');
      marker.onsuccess = () => {
        if (marker.result) return;
        for (const entry of entries) {
          tx.objectStore('records').put(entry);
          tx.objectStore('outbox').put(entry);
        }
        tx.objectStore('meta').put(true, 'migrated');
      };
      await done;
    }
    await this.refresh();
  }

  normalize(entry) {
    for (const field of ['id', 'question', 'answer', 'category', 'sequence', 'createdAt']) {
      if (typeof entry[field] !== 'string' || !entry[field].trim()) {
        throw new Error(`History has an invalid ${field}. No changes were saved.`);
      }
    }
    if (entry.id.includes('/') || !Number.isFinite(Date.parse(entry.createdAt))) {
      throw new Error('History has an invalid ID or date. No changes were saved.');
    }
    for (const field of ['question', 'answer', 'commentary']) {
      if ((entry[field] ?? '').length > 10000 || (entry[field] != null && typeof entry[field] !== 'string')) {
        throw new Error(`${field} must be text of at most 10,000 characters.`);
      }
    }
    return {
      id: entry.id, question: entry.question.trim(), answer: entry.answer.trim(),
      category: entry.category, sequence: entry.sequence, commentary: entry.commentary || '',
      createdAt: entry.createdAt, updatedAt: new Date().toISOString(),
      revision: crypto.randomUUID(), deleted: false,
    };
  }

  async refresh() {
    const tx = this.db.transaction(['records', 'outbox']);
    const [records, outbox] = await Promise.all([
      requestResult(tx.objectStore('records').getAll()),
      requestResult(tx.objectStore('outbox').getAll()),
    ]);
    this.records = records.filter((entry) => !entry.deleted)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    this.outbox = new Map(outbox.map((entry) => [entry.id, entry.revision]));
    this.pendingCount = outbox.length;
    // A newer edit, or an upload from another tab, replaces a failed revision.
    for (const [id, failure] of this.failures) {
      if (this.outbox.get(id) !== failure.revision) this.failures.delete(id);
    }
    // Only announce real changes, so periodic refreshes (e.g. failed sync retries) don't
    // make every open page rebuild its list.
    const signature = JSON.stringify([
      records.map((entry) => entry.revision), outbox.map((entry) => entry.revision), [...this.failures.keys()],
    ]);
    if (signature === this.signature) return this.records;
    this.signature = signature;
    this.notify('change');
    return this.records;
  }

  list() {
    return this.records;
  }

  close() {
    this.db?.close();
    this.db = null;
    this.records = [];
    this.pendingCount = 0;
    this.outbox = new Map();
    this.failures.clear();
    this.signature = null;
  }

  async mutate(id, transform) {
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const done = committed(tx);
    let validationError;
    const request = tx.objectStore('records').get(id);
    request.onsuccess = () => {
      try {
        const record = transform(request.result);
        // A durable outbox and the visible record must never diverge.
        tx.objectStore('records').put(record);
        tx.objectStore('outbox').put(record);
      } catch (error) {
        validationError = error;
        tx.abort();
      }
    };
    try { await done; } catch (error) { throw validationError || error; }
    await this.refresh();
  }

  async create(entry) {
    const record = this.normalize({ ...entry, id: entry.id || crypto.randomUUID() });
    await this.mutate(record.id, (existing) => {
      if (existing) throw new Error('This history ID already exists.');
      return record;
    });
    return record;
  }

  async update(id, changes) {
    await this.mutate(id, (existing) => {
      if (!existing || existing.deleted) throw new Error('This decision no longer exists. Refresh the log.');
      return this.normalize({
        ...existing, question: changes.question, answer: changes.answer, commentary: changes.commentary,
      });
    });
  }

  async remove(id) {
    await this.mutate(id, (existing) => {
      if (!existing || existing.deleted) throw new Error('This decision no longer exists.');
      return { ...existing, deleted: true, revision: crypto.randomUUID(), updatedAt: new Date().toISOString() };
    });
  }

  async clear() {
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const done = committed(tx);
    const request = tx.objectStore('records').getAll();
    request.onsuccess = () => {
      for (const entry of request.result.filter((record) => !record.deleted)) {
        const deleted = { ...entry, deleted: true, revision: crypto.randomUUID(), updatedAt: new Date().toISOString() };
        tx.objectStore('records').put(deleted);
        tx.objectStore('outbox').put(deleted);
      }
    };
    await done;
    await this.refresh();
  }

  async pending() {
    return requestResult(this.db.transaction('outbox').objectStore('outbox').getAll());
  }

  async acknowledge(sent) {
    const tx = this.db.transaction('outbox', 'readwrite');
    const done = committed(tx);
    const request = tx.objectStore('outbox').get(sent.id);
    request.onsuccess = () => {
      // An edit during an upload replaces the outbox revision and must survive its acknowledgement.
      if (request.result?.revision === sent.revision) tx.objectStore('outbox').delete(sent.id);
    };
    await done;
  }

  async merge(remoteRecords) {
    const tx = this.db.transaction(['records', 'outbox'], 'readwrite');
    const done = committed(tx);
    for (const record of remoteRecords) {
      const request = tx.objectStore('outbox').get(record.id);
      request.onsuccess = () => {
        if (!request.result) tx.objectStore('records').put(record);
      };
    }
    await done;
    await this.refresh();
  }

  async synchronize(remote, online = () => true) {
    const retryable = async () => (await this.pending())
      .filter((record) => this.failures.get(record.id)?.revision !== record.revision);
    let pending;
    while (online() && (pending = await retryable()).length) {
      for (const record of pending) {
        if (!online()) return;
        try {
          await remote.put(record);
        } catch (error) {
          // A change the cloud will never accept must not block every later change.
          if (!error.permanent) throw error;
          this.failures.set(record.id, { revision: record.revision, message: error.message });
          continue;
        }
        this.failures.delete(record.id);
        await this.acknowledge(record);
      }
    }
    if (online()) await this.merge(await remote.list());
  }
}
