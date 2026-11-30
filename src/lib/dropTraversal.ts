/**
 * Drag-and-drop upload: walk what the user dropped (Windows round 2 item 4).
 *
 * A file dropped onto the page arrives in `DataTransfer.items` as an entry;
 * a FOLDER arrives as a directory entry whose contents are NOT in
 * `DataTransfer.files` — the flat list holds the folder itself as a zero-byte
 * entry, which the flat planner refuses ("use Upload folder"). So the drop
 * handler walks the entries instead: files keep their bytes, directories are
 * read in batches until empty, and every file comes back with the relative
 * path the existing folder planner (`planFolderUpload`) already understands.
 *
 * The returned files carry their path on `webkitRelativePath` — the same
 * property the folder picker sets — so the drop feeds `onFolderPick`
 * unchanged. `webkitRelativePath` is a prototype getter on File; an own
 * property shadows it (guarded: a host object that refuses the property
 * still uploads, flat, under its own name).
 *
 * One deliberate limit: an entry whose `file()` callback errors (the file
 * vanished mid-drag) is skipped, not reported — the rest of the drop still
 * uploads. An empty dropped folder yields no files, so no folder is created;
 * the picker behaves the same way.
 */

/** One dropped file, with the path it had inside the drop. */
export interface DroppedFile {
    file: File;
    /** Path relative to the drop, e.g. `Photos/2025/a.jpg` or `a.txt`. */
    relativePath: string;
}

/** Attach the dropped path to a file so `planFolderUpload` reads it. */
export function withRelativePath(file: File, relativePath: string): File {
    try {
        Object.defineProperty(file, 'webkitRelativePath', { value: relativePath, configurable: true });
    } catch {
        /* a host object that refuses the property still uploads, flat */
    }
    return file;
}

/**
 * Routing for the drop handler: any file that arrived inside a folder takes
 * the folder flow (which also uploads the flat files in the same drop, under
 * the folder being viewed); a drop of only top-level files takes the flat
 * `enqueue` path.
 */
export function droppedFilesNeedFolderFlow(files: readonly DroppedFile[]): boolean {
    return files.some((f) => f.relativePath.includes('/'));
}

/** Walk every dropped item and return the files, with their paths. */
export async function collectDroppedFiles(items: readonly DataTransferItem[]): Promise<DroppedFile[]> {
    const out: DroppedFile[] = [];
    for (const item of items) {
        if (item.kind !== 'file') continue;
        const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
        if (entry) {
            await walkEntry(entry, out);
            continue;
        }
        // No entry API (an old browser): the file itself, under its own name.
        const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
        if (file) out.push({ file: withRelativePath(file, file.name), relativePath: file.name });
    }
    return out;
}

async function walkEntry(entry: FileSystemEntry, out: DroppedFile[]): Promise<void> {
    if (entry.isFile) {
        const file = await readEntryFile(entry as FileSystemFileEntry);
        if (!file) return;
        const rel = entry.fullPath ? entry.fullPath.replace(/^\//, '') : entry.name;
        out.push({ file: withRelativePath(file, rel || entry.name), relativePath: rel || entry.name });
        return;
    }
    if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        for (const child of await readAllEntries(reader)) {
            await walkEntry(child, out);
        }
    }
}

function readEntryFile(entry: FileSystemFileEntry): Promise<File | null> {
    return new Promise((resolve) => {
        try {
            entry.file(
                (file) => resolve(file),
                () => resolve(null)
            );
        } catch {
            resolve(null);
        }
    });
}

/**
 * `readEntries` returns children in batches and signals the end with an
 * empty batch — one call is never enough. Errors mid-read return what was
 * collected so far rather than failing the whole drop.
 */
async function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
    const all: FileSystemEntry[] = [];
    for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve) => {
            try {
                reader.readEntries(
                    (entries) => resolve(entries),
                    () => resolve([])
                );
            } catch {
                resolve([]);
            }
        });
        if (batch.length === 0) return all;
        all.push(...batch);
    }
}
