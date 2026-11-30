/// <reference lib="webworker" />
/**
 * S3 worker variant — mirrors src/workers/mtprotoWorker.ts exactly in shape:
 *   BaseTelegramClient({ apiId, apiHash, storage: new IdbStorage(db) })
 *   new TelegramWorker({ client, customMethods, onLastDisconnected: 'nothing' })
 *   worker.mount()
 *
 * Differences from production, all deliberate:
 *   • apiId/apiHash are PLACEHOLDERS (123456 / 'spike-placeholder-...').
 *     They are not real Telegram credentials and are never used to sign in.
 *   • The client is NEVER connected: no connect(), no call(), no getMe(),
 *     no sign-in flow. The worker only proves the client constructs, its
 *     IndexedDB storage works, and the page can talk to it over the port.
 *   • customMethods exposes spikeStatus(), which does a storage round-trip
 *     (kv set → get → compare) inside the worker and reports the facts.
 */
import { BaseTelegramClient, IdbStorage, TelegramWorker } from '@mtcute/web';

const DB_NAME = 'hcloud-spike-s2s3-worker';

// PLACEHOLDER — not a real Telegram api_id/api_hash. Never sign in with these.
const apiId = 123456;
const apiHash = 'spike-placeholder-not-a-real-hash';

const storage = new IdbStorage(DB_NAME);
const client = new BaseTelegramClient({ apiId, apiHash, storage });

const customMethods = {
  async spikeStatus(): Promise<{
    clientConstructed: boolean;
    dbName: string;
    hasAuthKeysRepo: boolean;
    hasKvRepo: boolean;
    kvRoundTripOk: boolean;
    kvRoundTripDetail: string;
    selfCached: unknown;
  }> {
    // mtcute lifecycle: the low-level driver opens IndexedDB only on
    // client.mt.storage.load(); kv.set is a deferred write flushed by
    // client.mt.storage.save(). (client.storage is the high-level manager —
    // no load()/save() on it.) Skipping either makes get() throw
    // (db undefined) or silently return null.
    await client.mt.storage.load();
    const probe = new Uint8Array([104, 99, 108, 111, 117, 100, 45, 115, 112, 105, 107, 101]); // "hcloud-spike"
    let kvRoundTripOk = false;
    let kvRoundTripDetail = 'not attempted';
    try {
      storage.kv.set('spike-key', probe);
      await client.mt.storage.save();
      const back = await storage.kv.get('spike-key');
      if (back && back.length === probe.length && back.every((b, i) => b === probe[i])) {
        kvRoundTripOk = true;
        kvRoundTripDetail = `wrote ${probe.length} bytes, read back identical`;
      } else {
        kvRoundTripDetail = back ? `read back ${back.length} bytes, mismatch` : 'read back null';
      }
    } catch (err) {
      kvRoundTripDetail = `error: ${err instanceof Error ? err.message : String(err)}`;
    }

    let selfCached: unknown = null;
    try {
      // Safe read (no throw when empty) — mirrors cachedSelfId() in mtprotoPort.ts.
      selfCached = client.storage.self.getCached(true);
    } catch (err) {
      selfCached = `error: ${err instanceof Error ? err.message : String(err)}`;
    }

    return {
      clientConstructed: client instanceof BaseTelegramClient,
      dbName: storage.dbName,
      hasAuthKeysRepo: Boolean(storage.authKeys),
      hasKvRepo: Boolean(storage.kv),
      kvRoundTripOk,
      kvRoundTripDetail,
      selfCached,
    };
  },
};

const worker = new TelegramWorker({ client, customMethods, onLastDisconnected: 'nothing' });
worker.mount();
