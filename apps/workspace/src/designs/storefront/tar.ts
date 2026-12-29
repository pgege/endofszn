import { gunzipSync, gzipSync } from 'node:zlib';

/**
 * Gzipped tar archives in memory, for moving a design into a sandbox and its build out again through the sandbox
 * interface (writeFile/readFile carry one file each). Written here rather than shelling out to the host's tar, whose
 * flags differ between macOS, GNU and busybox (the service image is Alpine).
 */

const BLOCK = 512;

function header(name: string, size: number, type: string): Buffer {
  const block = Buffer.alloc(BLOCK);
  block.write(name.slice(0, 100), 0, 'utf8');
  block.write('0000644\0', 100);
  block.write('0000000\0', 108);
  block.write('0000000\0', 116);
  block.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  block.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, '0')}\0`, 136);
  block.write('        ', 148);
  block.write(type, 156);
  block.write('ustar\0', 257);
  block.write('00', 263);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return block;
}

const padding = (size: number) => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);

/** A pax record (`<length> path=<value>\n`), whose length counts its own digits. */
function paxRecord(key: string, value: string): Buffer {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body) + 1;
  while (String(length).length + Buffer.byteLength(body) !== length) length++;
  return Buffer.from(`${length}${body}`);
}

/** Packs files (relative paths with `/`) into a .tar.gz; names over 100 bytes get a pax header. */
export function packTar(files: Iterable<[string, Buffer]>): Buffer {
  const parts: Buffer[] = [];
  for (const [name, bytes] of files) {
    if (Buffer.byteLength(name) > 100) {
      const pax = paxRecord('path', name);
      parts.push(header('PaxHeader', pax.length, 'x'), pax, padding(pax.length));
    }
    parts.push(header(name, bytes.length, '0'), bytes, padding(bytes.length));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return gzipSync(Buffer.concat(parts));
}

const text = (block: Buffer, start: number, length: number) => {
  const field = block.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.subarray(0, end === -1 ? length : end).toString('utf8');
};

function paxPath(data: Buffer): string | null {
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) break;
    const length = Number(data.subarray(offset, space).toString());
    if (!length) break;
    const record = data.subarray(space + 1, offset + length - 1).toString('utf8');
    if (record.startsWith('path=')) return record.slice(5);
    offset += length;
  }
  return null;
}

/**
 * The regular files in a .tar.gz, by relative path. Directories, links and anything that would land outside the
 * archive's root (absolute paths, `..`) are left out. Reads ustar, GNU long names and pax paths.
 */
export function unpackTar(archive: Buffer): Map<string, Buffer> {
  const data = gunzipSync(archive);
  const files = new Map<string, Buffer>();
  let offset = 0;
  let longName: string | null = null;
  while (offset + BLOCK <= data.length) {
    const block = data.subarray(offset, offset + BLOCK);
    if (block.every(byte => byte === 0)) break;
    const size = parseInt(text(block, 124, 12).trim() || '0', 8);
    const type = text(block, 156, 1) || '0';
    const body = data.subarray(offset + BLOCK, offset + BLOCK + size);
    offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    if (type === 'L') {
      longName = text(body, 0, body.length);
      continue;
    }
    if (type === 'x') {
      longName = paxPath(body) ?? longName;
      continue;
    }
    const prefix = text(block, 345, 155);
    const name = (longName ?? (prefix ? `${prefix}/${text(block, 0, 100)}` : text(block, 0, 100))).replace(/^(\.\/)+/, '');
    longName = null;
    if (type !== '0' || !name || name.startsWith('/') || name.split('/').includes('..')) continue;
    files.set(name, Buffer.from(body));
  }
  return files;
}
