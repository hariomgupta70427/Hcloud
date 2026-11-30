import type { TelegramClient } from '@mtcute/web';
import { putManifest } from '@/lib/manifestStore';
import { MARKER_PREFIX } from '@/lib/storageChannel';
import { isIndexDocument } from '@/index/oplog';
import type { FileIndex } from '@/index/index';
import {
    buildManifest,
    formatScanReport,
    groupDocuments,
    sanitizeEntryName,
    REBUILD_LIMITATION,
    type ChannelDocument,
    type NonDocumentMessage,
    type RebuiltFile,
    type ScanFacts,
} from '@/services/rebuildChannelCore';

/**
 * The async half of the rebuild: scan the channel and repopulate the index.
 *
 * The pure grouping, layout validation and reporting live in `rebuildChannelCore.ts`
 * and are unit-tested. This file owns the two things that need a client: enumerating
 * the channel and writing the recovery.
 *
 * 🔴 A PARTIAL SCAN MUST NOT PRODUCE A "SUCCESSFUL" REBUILD. If iteration is cut short —
 * a dropped connection, a channel that stops paginating, a FLOOD_WAIT — the result would
 * be a fraction of the files presented as the whole index. That is the same
 * missing-files-as-success shape the product is built to prevent, so a scan that does
 * not terminate cleanly throws and writes nothing.
 *
 * The WRITE loop is different on purpose: one file that cannot be written must not
 * discard the recovery of every other file, so failures there are collected per file
 * and reported, never swallowed and never fatal.
 */

export type { NonDocumentMessage };

export interface ChannelScan extends ScanFacts {
    documents: ChannelDocument[];
    nonDocuments: NonDocumentMessage[];
}

/** The fields of `tl.RawDocument` a rebuild needs. */
interface RawDocumentFields {
    id: unknown;
    size?: number;
    dcId?: number;
    mimeType?: string;
    /** Unix seconds. */
    date?: number;
    attributes?: Array<{ _: string; fileName?: string }>;
}

/**
 * The raw Telegram document behind a message's media, whatever mtcute called it.
 *
 * 🔴 NOT `media.type === 'document'`. mtcute's `parseDocument` picks a subclass from the
 * document's ATTRIBUTES: a `documentAttributeVideo` yields a `Video`, an audio attribute
 * yields `Audio` or `Voice`, a sticker attribute a `Sticker` — every one of them wrapping
 * the same `tl.RawDocument`, and every one of them holding bytes we can read back.
 * Filtering on the subclass would silently skip a recoverable file, which in a recovery
 * tool is the worst possible failure. Photo media is excluded because its `raw` is a
 * `tl.RawPhoto` and has no document to address.
 */
function rawDocumentOf(media: unknown): RawDocumentFields | null {
    const raw = (media as { raw?: { _?: string } } | null | undefined)?.raw;
    if (!raw || raw._ !== 'document') return null;
    return raw as RawDocumentFields;
}

/**
 * Enumerate the storage channel.
 *
 * Every message is classified: a file document, or a non-document (type + text). The
 * marker is the only non-document this design writes today; anything else is reported
 * so a manifest message, a snapshot or a pointer is never silently skipped — that
 * report is what answers whether the channel carries an index at all.
 *
 * `iterHistory` defaults to `limit: Infinity` and pages in chunks of 100, so this walks
 * the whole channel rather than a first page.
 */
export async function scanChannel(
    tg: TelegramClient,
    channelId: number,
    log: (line: string) => void
): Promise<ChannelScan> {
    const documents: ChannelDocument[] = [];
    const nonDocuments: NonDocumentMessage[] = [];
    let messages = 0;
    let markerFound = false;
    const chatId = String(channelId);

    try {
        for await (const msg of tg.iterHistory(channelId)) {
            messages++;
            const media = msg.media as
                | { type?: string; fileName?: string | null; mimeType?: string }
                | null
                | undefined;
            const raw = rawDocumentOf(media);

            if (!raw) {
                const text = typeof msg.text === 'string' ? msg.text : null;
                const isMarker = text != null && text.startsWith(MARKER_PREFIX);
                if (isMarker) markerFound = true;
                nonDocuments.push({
                    messageId: msg.id,
                    kind: media?.type ? `media:${media.type}` : 'no media (text or service)',
                    // 🔴 THE FULL TEXT. It used to be `text.slice(0, 200)`, which silently
                    // destroyed every oplog message before anything could parse it: the
                    // marker block alone is 114 characters, so a one-op batch (310 chars)
                    // reached the parser cut off mid-JSON at `{"op":"createFolder","ts` and
                    // failed. A snapshot survived only because it is a DOCUMENT and its
                    // caption was never sliced — which is exactly why the 2026-09-15 log
                    // could read "snapshot present (6 records), 0 oplog message(s)" with the
                    // folder's oplog message sitting in the channel.
                    //
                    // Truncation belongs at DISPLAY, not at capture. `formatScanReport`
                    // truncates for its own output.
                    text,
                    isMarker,
                });
                continue;
            }

            // The filename attribute is the authority: it is what our upload wrote
            // (`documentAttributeFilename`) and what the ordinal suffix lives in.
            const attrName =
                raw.attributes?.find((a) => a._ === 'documentAttributeFilename')?.fileName ?? null;
            const fileName = attrName ?? media?.fileName ?? null;

            documents.push({
                messageId: msg.id,
                chatId,
                fileName,
                // A Long, so stringified rather than coerced to a lossy number.
                docId: raw.id != null ? String(raw.id) : '',
                dcId: raw.dcId ?? 0,
                size: raw.size ?? 0,
                mimeType:
                    typeof raw.mimeType === 'string' && raw.mimeType !== ''
                        ? raw.mimeType
                        : (media?.mimeType ?? 'application/octet-stream'),
                // `Message.text` is the text OR the media caption, so this is the caption
                // here. Kept so an index snapshot — a document in this same channel —
                // can be identified by its marker instead of being listed as a file.
                caption: typeof msg.text === 'string' && msg.text !== '' ? msg.text : null,
                dateMs: typeof raw.date === 'number' ? raw.date * 1000 : Date.now(),
                mediaType: typeof media?.type === 'string' ? media.type : 'unknown',
            });
        }
    } catch (err) {
        log(
            `channel scan did not complete: ${err instanceof Error ? `${err.name}: ${err.message}` : String(err)} ` +
            `— aborting; a partial index would look like success`
        );
        throw err;
    }

    log(
        `channel ${channelId}: ${messages} message(s), ${documents.length} document(s), ` +
        `${nonDocuments.length} non-document(s)` +
        (markerFound ? ', marker found' : ', NO marker (is this the right channel?)')
    );
    return { channelId, messages, documents, nonDocuments, markerFound };
}

/** Scan and report, writing nothing. The answer to "what is actually in there". */
export async function inspectChannel(
    tg: TelegramClient,
    channelId: number,
    log: (line: string) => void
): Promise<{ scan: ChannelScan; report: string[] }> {
    const scan = await scanChannel(tg, channelId, log);
    return { scan, report: formatScanReport(scan) };
}

/** One file the rebuild could not write, and why. */
export interface RebuildFailure {
    name: string;
    reason: string;
}

/** What the rebuild did, for the caller to state plainly. */
export interface RebuildSummary {
    channelId: number;
    messages: number;
    /** Channel documents that were file parts. */
    documents: number;
    nonDocuments: number;
    markerFound: boolean;
    files: RebuiltFile[];
    /** Names of files the index did not already have. */
    added: string[];
    /**
     * Names of files the index DID already have. The manifest id is deterministic, so
     * a re-run after a partial success does not duplicate.
     */
    alreadyPresent: string[];
    /** Files whose channel layout cannot be addressed safely — deliberately not written. */
    refused: RebuildFailure[];
    /** Files that threw while being written. Reported, never silent. */
    failed: RebuildFailure[];
    /** Names the index would not accept verbatim, with what changed. */
    renamed: Array<{ from: string; to: string; why: string }>;
    /** The full factual inventory, ready to paste. */
    report: string[];
    /** Comprehensively what a rebuilt entry is missing, stated once. */
    limitation: string;
}

/**
 * Rebuild the index from the channel, writing both the manifest and the entry.
 *
 * All rebuilt entries land at the root and read as `complete`. The manifest id is
 * deterministic from the channel coordinates, so re-running is idempotent. Nothing is
 * verified here and no digest is fabricated: `buildManifest` leaves `contentRoot`
 * empty, which is what tells the read path and the lab that this entry has no stored
 * digest to compare against.
 *
 * The manifest is written before the index entry. If the process dies between the two,
 * `LocalFileIndex.open()` adopts a manifest with no entry on the next load, so the file
 * still appears — and a re-run is idempotent either way.
 */
export async function rebuildFromChannel(
    tg: TelegramClient,
    channelId: number,
    index: FileIndex,
    log: (line: string) => void
): Promise<RebuildSummary> {
    const scan = await scanChannel(tg, channelId, log);
    // The index's OWN documents are not the user's files. A snapshot is posted as a
    // document in this same channel, so without this it would be grouped as a file
    // called hcloud-index-snapshot.json and listed in the UI.
    const userDocuments = scan.documents.filter((d) => !isIndexDocument(d));
    const indexDocuments = scan.documents.length - userDocuments.length;
    if (indexDocuments > 0) {
        log(`ignoring ${indexDocuments} index document(s) — they are the index, not files`);
    }
    const files = groupDocuments(userDocuments);

    const added: string[] = [];
    const alreadyPresent: string[] = [];
    const refused: RebuildFailure[] = [];
    const failed: RebuildFailure[] = [];
    const renamed: Array<{ from: string; to: string; why: string }> = [];

    for (const file of files) {
        // A layout the read path cannot address correctly is not written at all: an
        // entry for it would open and serve the WRONG BYTES with no error anywhere.
        if (file.refusal) {
            refused.push({ name: file.name, reason: file.refusal });
            log(`REFUSED ${file.name}: ${file.refusal}`);
            continue;
        }

        try {
            const safe = sanitizeEntryName(file.name);
            if (safe.changed) {
                renamed.push({ from: file.name, to: safe.name, why: safe.changed });
                log(`name adjusted for the index: ${file.name} -> ${safe.name} (${safe.changed})`);
            }

            const manifest = buildManifest({ ...file, name: safe.name });
            if (await index.get(manifest.id)) {
                alreadyPresent.push(safe.name);
                continue;
            }

            await putManifest(manifest);
            await index.putFile(manifest, null); // root — the folder tree is not in the channel
            added.push(safe.name);
            log(
                `rebuilt ${safe.name}: ${file.parts.length} logical part(s), ${file.size} bytes, ` +
                `mime ${manifest.mimeType}, logicalPartSize ${manifest.logicalPartSize}, ` +
                `messageId(s) ${file.parts.map((p) => p.messageId).join(', ')}`
            );
        } catch (err) {
            // One unwritable file must not discard the recovery of all the others.
            const reason = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
            failed.push({ name: file.name, reason });
            log(`FAILED ${file.name}: ${reason}`);
        }
    }

    return {
        channelId,
        messages: scan.messages,
        documents: userDocuments.length,
        nonDocuments: scan.nonDocuments.length,
        markerFound: scan.markerFound,
        files,
        added,
        alreadyPresent,
        refused,
        failed,
        renamed,
        report: formatScanReport(scan),
        limitation: REBUILD_LIMITATION,
    };
}

export { REBUILD_LIMITATION };
