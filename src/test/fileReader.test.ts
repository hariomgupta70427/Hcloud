import { describe, it, expect } from 'vitest';
import type { TelegramClient } from '@mtcute/web';
import { beginManifest } from '@/lib/fileManifest';
import { TelegramFileReader } from '@/services/fileReader';

/**
 * Stream-path flood-wait bounds (audit #3).
 *
 * The streaming reader issues raw `upload.getFile` calls. Without retry
 * options those run on mtcute's defaults, and a throttled read looks exactly
 * like a slow read — forever. Every call must carry the bounded options from
 * accountStorage, so a flood wait fails loudly after 5 retries / 300 s
 * instead of sleeping through it.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

class FakeStreamTelegram {
    readonly callOptions: unknown[] = [];
    readonly getFileCalls: Array<{ offset: number; limit: number }> = [];

    getMessages = async (_chatId: unknown, ids: number[]): Promise<Any[]> => [
        {
            media: {
                type: 'document',
                raw: { id: 4242, accessHash: '99', fileReference: new Uint8Array([1]), dcId: 2 },
            },
            _messageId: ids[0],
        },
    ];

    getPoolSize = async (): Promise<number> => 4;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    call = async (req: Any, opts?: unknown): Promise<Any> => {
        if (req._ !== 'upload.getFile') throw new Error(`unexpected request ${req._}`);
        this.callOptions.push(opts);
        this.getFileCalls.push({ offset: req.offset, limit: req.limit });
        return { _: 'upload.file', bytes: new Uint8Array(req.limit).fill(7) };
    };

    asClient(): TelegramClient {
        return this as unknown as TelegramClient;
    }
}

describe('TelegramFileReader — bounded flood-wait on the stream path (audit #3)', () => {
    it('every upload.getFile call carries bounded retry options', async () => {
        const size = 2 * 1024 * 1024;
        const manifest = beginManifest({
            id: 'reader-test',
            name: 'clip.mp4',
            mimeType: 'video/mp4',
            size,
            sourceLastModified: 1_700_000_000_000,
            chatId: '-1001',
            logicalPartSize: size,
        });
        manifest.parts[0].messageId = 7;
        manifest.status = 'complete';
        manifest.durableBytes = size;

        const tg = new FakeStreamTelegram();
        const reader = new TelegramFileReader(tg.asClient(), manifest, () => {});
        const out = await reader.readAll(0, size - 1, new AbortController().signal);

        expect(out.length).toBe(size);
        expect(out.every((b) => b === 7)).toBe(true);
        expect(tg.callOptions.length).toBeGreaterThan(0);
        for (const opts of tg.callOptions) {
            expect(opts).toMatchObject({ maxRetryCount: 5, floodSleepThreshold: 300 });
        }
    });
});
