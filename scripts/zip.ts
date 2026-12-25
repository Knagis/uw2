// Reads zip files, as far as original.ts needs it: files that are stored or deflated, as all programs of today write them.
import { inflateRawSync } from "node:zlib";

export interface ZipEntry {
    /** With its folders. */
    readonly path: string;
    readonly size: number;
    /** Unpacks it. */
    readonly read: () => Uint8Array;
}

const END = 0x06054b50, ENTRY = 0x02014b50, STORED = 0, DEFLATED = 8;
/** The end has this size, and a comment of any length up to 64 KB after it. */
const END_SIZE = 22, LONGEST_COMMENT = 0xffff;

export const isZip = (data: Uint8Array): boolean => endOf(Buffer.from(data.buffer, data.byteOffset, data.length)) !== undefined;

/** Where the end begins. */
function endOf(zip: Buffer): number | undefined {
    for (let at = zip.length - END_SIZE; at >= Math.max(0, zip.length - END_SIZE - LONGEST_COMMENT); at--) {
        if (zip.readUInt32LE(at) === END) {
            return at;
        }
    }
    return undefined;
}

/** The files in it. */
export function entriesOf(data: Uint8Array): ZipEntry[] {
    const zip = Buffer.from(data.buffer, data.byteOffset, data.length), end = endOf(zip);
    if (end === undefined) {
        throw new Error("this is no zip file");
    }
    const entries: ZipEntry[] = [];
    let at = zip.readUInt32LE(end + 16);
    for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
        if (zip.readUInt32LE(at) !== ENTRY) {
            throw new Error("the list of files in the zip file is damaged");
        }
        const method = zip.readUInt16LE(at + 10), packed = zip.readUInt32LE(at + 20), size = zip.readUInt32LE(at + 24), nameLength = zip.readUInt16LE(at + 28);
        const path = zip.toString("latin1", at + 46, at + 46 + nameLength), local = zip.readUInt32LE(at + 42);
        entries.push({
            path, size,
            read: () => {
                const begin = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28), content = zip.subarray(begin, begin + packed);
                if (method !== STORED && method !== DEFLATED) {
                    throw new Error(`${path} is packed in an old way (method ${method}). Unpack the zip file with another program and give the folder instead`);
                }
                return new Uint8Array(method === STORED ? content : inflateRawSync(content, { maxOutputLength: Math.max(1, size) }));
            },
        });
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    }
    return entries;
}
