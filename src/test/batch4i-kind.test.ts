/**
 * Batch 4I Track B — Kind column labels (audit #9).
 *
 * Folders showed "Folder" in BOTH the Size and Kind columns, and every
 * non-media file showed the generic "File" — a PDF and a .txt were
 * indistinguishable. `displayKind` names the real kind; the Size column
 * is covered by the chrome render tests (folder size renders "—").
 */
import { describe, it, expect } from 'vitest';
import { displayKind } from '@/pages/filesView';
import type { IndexEntry } from '@/index/index';

function entry(over: Partial<IndexEntry> & { id: string; name: string }): IndexEntry {
    return {
        parentId: null,
        kind: 'file',
        size: 1024,
        mimeType: 'application/octet-stream',
        createdAt: '2026-11-20T10:00:00.000Z',
        updatedAt: '2026-11-22T10:00:00.000Z',
        trashedAt: null,
        status: 'complete',
        durableBytes: 1024,
        contentRoot: 'a'.repeat(64),
        manifest: null,
        ...over,
    };
}

describe('displayKind', () => {
    it('a folder is a Folder', () => {
        expect(
            displayKind(entry({ id: 'f', name: 'photos', kind: 'folder', size: 0, mimeType: 'inode/directory' })),
        ).toBe('Folder');
    });

    it('a PDF is a PDF, not a generic File', () => {
        expect(displayKind(entry({ id: 'p', name: 'deck.pdf', mimeType: 'application/pdf' }))).toBe('PDF');
    });

    it('.txt and .md are Text', () => {
        expect(displayKind(entry({ id: 't', name: 'notes.txt', mimeType: 'text/plain' }))).toBe('Text');
        expect(displayKind(entry({ id: 'm', name: 'notes.md', mimeType: 'text/markdown' }))).toBe('Text');
    });

    it('media kinds keep their names', () => {
        expect(displayKind(entry({ id: 'i', name: 'photo.jpg', mimeType: 'image/jpeg' }))).toBe('Image');
        expect(displayKind(entry({ id: 'v', name: 'clip.mp4', mimeType: 'video/mp4' }))).toBe('Video');
        expect(displayKind(entry({ id: 'a', name: 'track.mp3', mimeType: 'audio/mpeg' }))).toBe('Audio');
    });

    it('spreadsheets, presentations and documents are told apart', () => {
        expect(
            displayKind(
                entry({
                    id: 's',
                    name: 'sheet.xlsx',
                    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                }),
            ),
        ).toBe('Spreadsheet');
        expect(
            displayKind(
                entry({
                    id: 'd',
                    name: 'deck.pptx',
                    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                }),
            ),
        ).toBe('Presentation');
        expect(
            displayKind(
                entry({
                    id: 'w',
                    name: 'doc.docx',
                    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                }),
            ),
        ).toBe('Document');
    });

    it('archives and code are named, not "File"', () => {
        expect(displayKind(entry({ id: 'z', name: 'data.zip', mimeType: 'application/zip' }))).toBe('Archive');
        expect(displayKind(entry({ id: 'c', name: 'app.py', mimeType: 'text/x-python' }))).toBe('Code');
    });

    it('an unknown extension stays "File" — no invented kind', () => {
        expect(displayKind(entry({ id: 'u', name: 'mystery.xyz', mimeType: 'application/octet-stream' }))).toBe(
            'File',
        );
    });

    it('an interrupted upload has no kind to show yet', () => {
        // Batch 4I integration: 'interrupted' is not a status in IndexEntry
        // — an upload that never finished stays 'uploading' (its bytes are
        // not all here), so that is the value this test must use.
        expect(
            displayKind(entry({ id: 'v', name: 'clip.mp4', mimeType: 'video/mp4', status: 'uploading' })),
        ).toBe('File');
    });

    it('the extension wins over a generic stored MIME', () => {
        // Windows leaves File.type empty for common containers; the stored
        // MIME is octet-stream, but the name still says what the file is.
        expect(displayKind(entry({ id: 'v', name: 'clip.mkv', mimeType: 'application/octet-stream' }))).toBe(
            'Video',
        );
        expect(displayKind(entry({ id: 'p', name: 'deck.pdf', mimeType: 'application/octet-stream' }))).toBe(
            'PDF',
        );
    });
});
