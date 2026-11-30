/**
 * Channel-side record types shared by the rebuild logic and the reconciler.
 *
 * These describe what a Telegram storage channel can actually be observed to
 * contain — the survivable minimum a rebuild may rely on. They live in
 * @hcloud/core (not in the web app) because the reconciler, which is pure, needs
 * them and must stay free of any mtcute/IndexedDB import.
 */

/**
 * A document observed in the channel — the ONLY data a rebuild may rely on.
 *
 * Everything a full manifest needs beyond this lived in IndexedDB and is gone. This
 * type is the survivable minimum.
 */
export interface ChannelDocument {
    /** The message id in the storage channel — the durable key. */
    messageId: number;
    /** The channel id, as a string, e.g. '-1004332910998'. */
    chatId: string;
    /** The document's filename, or null when Telegram did not carry one. */
    fileName: string | null;
    /** Telegram's server-assigned document id, as a decimal string. */
    docId: string;
    /** The DC holding this document. */
    dcId: number;
    /** Bytes in this document. */
    size: number;
    /** MIME type the sender (our upload) declared. */
    mimeType: string;
    /**
     * The message's caption, when it had one.
     *
     * Carried so an INDEX document — a snapshot, posted as a document in this same
     * channel — can be told apart from one of the user's files by its marker, without a
     * second scan. Null for our file parts, which are posted with no caption.
     */
    caption?: string | null;
    /** When the document was posted — a stand-in for the file's own date. */
    dateMs: number;
    /**
     * How mtcute classified the media: 'document', or 'video' / 'audio' / 'voice' /
     * 'sticker'.
     *
     * Recorded rather than filtered on. Our own upload sends `type: 'document'`, so
     * our parts always read back as 'document'; anything else is an invariant-7
     * violation and is reported as one, but its bytes are still recovered.
     */
    mediaType: string;
}

/** A non-file message. The channel marker is one of these. */
export interface NonDocumentMessage {
    messageId: number;
    kind: string;
    /** The message text, when it is a text message. */
    text: string | null;
    /**
     * Whether this is the channel's own bootstrap marker.
     *
     * Decided by the scan, which owns `MARKER_PREFIX`, rather than re-tested here: a
     * second copy of that literal would be free to drift from the one that writes it.
     */
    isMarker: boolean;
}

/** A logical part, rebased from the channel coordinates. */
export interface RebuiltPart {
    /** Order in the file. 0-based. */
    index: number;
    size: number;
    chatId: string;
    messageId: number;
    docId: string;
    dcId: number;
    dateMs: number;
}

/** One file reconstructed from the channel. */
export interface RebuiltFile {
    name: string;
    parts: RebuiltPart[];
    /** Sum of the part sizes. */
    size: number;
    /** The newest part date, as a stand-in for the file's own updated time. */
    lastDateMs: number;
    /** The real MIME when there is one part; null for a multi-part file. */
    mimeHint: string | null;
    /**
     * The part size the read path must address this file with. Derived from the
     * documents, never assumed from the current constant.
     */
    logicalPartSize: number;
    /**
     * Why this file must NOT be written to the index, or null when it is safe.
     *
     * A refusal is not an error: it is a file whose channel layout cannot be addressed
     * correctly by the read path, so writing an entry for it would produce a file that
     * opens and silently serves the wrong bytes.
     */
    refusal: string | null;
    /** mtcute media types seen across this file's parts, deduped. */
    mediaTypes: string[];
}
