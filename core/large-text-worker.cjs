const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const { within } = require('./file-store.cjs');
const { stamp } = require('./large-text.cjs');
const PAGE_BYTES = 256 * 1024,
  SEARCH_BYTES = 8 * 1024 * 1024;
const changed = () =>
  Object.assign(Error('文件已变化，请刷新后继续浏览。'), { code: 'LARGE_CHANGED' });
async function run() {
  const { file, root, version, query } = workerData;
  if (!within(root, await fs.realpath(file))) throw changed();
  const handle = await fs.open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stamp(stat) !== version || workerData.offset > stat.size) throw changed();
    const offset = workerData.offset;
    // A byte seek can land in a record; mark that fragment instead of parsing it
    // as a complete JSONL object or claiming an absolute line number.
    const byte = Buffer.alloc(1);
    let partialStart = false;
    if (offset) {
      await handle.read(byte, 0, 1, offset - 1);
      partialStart = byte[0] !== 10;
    }
    const maximum = query ? SEARCH_BYTES : PAGE_BYTES;
    let position = offset,
      scanned = 0,
      found = false;
    let result = {
      content: '',
      start: offset,
      nextOffset: offset,
      partialStart,
      partialEnd: false,
      eof: offset === stat.size,
      scanned: 0,
      found: false,
      size: stat.size,
    };
    const wanted = query ? Buffer.from(query, 'utf8') : null;
    let overlap = Buffer.alloc(0);
    while (position < stat.size && scanned < maximum) {
      const buffer = Buffer.alloc(Math.min(PAGE_BYTES, maximum - scanned, stat.size - position));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (!bytesRead) break;
      const bytes = buffer.subarray(0, bytesRead);
      if (wanted) {
        const haystack = Buffer.concat([overlap, bytes]);
        const at = haystack.indexOf(wanted);
        if (at < 0) {
          overlap = haystack.subarray(Math.max(0, haystack.length - wanted.length + 1));
          position += bytesRead;
          scanned += bytesRead;
          continue;
        }
        // Re-read from the matching byte. The UI labels any incomplete first
        // record and can continue from its exact byte offset.
        const matchAt = position - overlap.length + at;
        const prefix = Buffer.alloc(Math.min(64 * 1024, matchAt));
        if (prefix.length) await handle.read(prefix, 0, prefix.length, matchAt - prefix.length);
        const newline = prefix.lastIndexOf(10);
        position = newline >= 0 ? matchAt - prefix.length + newline + 1 : matchAt - prefix.length;
        partialStart = position > 0 && newline < 0;
        found = true;
        const matched = Buffer.alloc(Math.min(PAGE_BYTES, stat.size - position));
        const read = await handle.read(matched, 0, matched.length, position);
        result = page(matched.subarray(0, read.bytesRead), position, stat.size, partialStart);
        result.scanned = scanned + bytesRead;
        result.found = true;
        break;
      }
      result = page(bytes, position, stat.size, partialStart);
      break;
    }
    if (wanted && !found)
      result = {
        ...result,
        start: offset,
        // Preserve a small overlap across separate search requests too, so a
        // literal crossing the 8 MiB boundary cannot disappear between jobs.
        nextOffset:
          position >= stat.size ? position : Math.max(offset + 1, position - wanted.length + 1),
        eof: position >= stat.size,
        scanned,
        found: false,
      };
    if (stamp(await handle.stat()) !== version) throw changed();
    parentPort.postMessage({ result });
  } finally {
    await handle.close();
  }
}
function page(bytes, offset, size, partialStart) {
  let end = bytes.length,
    lines = 0;
  // Emit at most 50 physical lines and 256 KiB. A single unbounded line is a
  // clearly labelled raw fragment, never buffered until its eventual newline.
  for (let i = 0; i < bytes.length; i++)
    if (bytes[i] === 10 && ++lines >= 50) {
      end = i + 1;
      break;
    }
  if (end === bytes.length && offset + end < size) {
    const last = bytes.lastIndexOf(10);
    if (last >= 0) end = last + 1;
    else {
      let start = end - 1;
      while (start > 0 && (bytes[start] & 0xc0) === 0x80) start--;
      const lead = bytes[start];
      const expected = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
      if (end - start < expected) end = start;
    }
  }
  const partialEnd = offset + end < size && bytes[end - 1] !== 10;
  const content = new TextDecoder('utf-8').decode(bytes.subarray(0, end));
  return {
    content,
    start: offset,
    nextOffset: offset + end,
    partialStart,
    partialEnd,
    eof: offset + end >= size,
    scanned: end,
    found: false,
    size,
  };
}
run().catch((error) =>
  parentPort.postMessage({
    error: {
      code: error.code || 'LARGE_READ',
      message: ['LARGE_CHANGED'].includes(error.code)
        ? error.message
        : '暂时无法读取这段数据，请刷新或重试。',
    },
  }),
);
