const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { MAX_BYTES } = require('./file-store.cjs');
const largeFormat = (file) => /\.(json|jsonl|ndjson|csv|tsv|txt|log)$/i.test(file);
const stamp = (stat) =>
  crypto
    .createHash('sha256')
    .update([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':'))
    .digest('hex');
async function openTextDocument(store, target) {
  const file = await store.safe(target),
    stat = await fs.stat(file);
  if (!stat.isFile() || !largeFormat(file) || stat.size <= MAX_BYTES) return store.read(file);
  return {
    path: file,
    content: '',
    hash: stamp(stat),
    eol: 'LF',
    bom: false,
    mtime: stat.mtimeMs,
    size: stat.size,
    large: { version: stamp(stat), size: stat.size },
  };
}

class LargeTextReader {
  constructor() {
    this.active = null;
    this.retiring = new Set();
    this.closed = false;
  }
  cancel(id) {
    if (!this.active || (id && this.active.id !== id)) return;
    const task = this.active;
    this.active = null;
    clearTimeout(task.timer);
    task.reject(Object.assign(Error('已取消数据读取。'), { code: 'LARGE_CANCELED' }));
    const pending = task.worker.terminate().catch(() => {});
    this.retiring.add(pending);
    void pending.finally(() => this.retiring.delete(pending));
  }
  async read(store, input) {
    if (
      !input ||
      typeof input.id !== 'string' ||
      !/^[\w-]{1,80}$/.test(input.id) ||
      typeof input.version !== 'string' ||
      !/^[a-f0-9]{64}$/.test(input.version) ||
      !Number.isSafeInteger(input.offset) ||
      input.offset < 0 ||
      (input.query !== undefined &&
        (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 200))
    )
      throw Error('数据读取请求无效。');
    const file = await store.safe(input.path);
    if (!largeFormat(file)) throw Error('数据读取请求无效。');
    if (this.closed || this.retiring.size >= 2) throw Error('上一次数据读取仍在结束，请稍后重试。');
    this.cancel();
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'large-text-worker.cjs'), {
        workerData: {
          file,
          root: store.root,
          version: input.version,
          offset: input.offset,
          query: input.query,
        },
      });
      const task = { id: input.id, worker, reject, timer: null };
      this.active = task;
      const finish = (error, result) => {
        if (this.active !== task) return;
        this.active = null;
        clearTimeout(task.timer);
        const pending = worker.terminate().catch(() => {});
        this.retiring.add(pending);
        void pending.finally(() => this.retiring.delete(pending));
        error ? reject(error) : resolve(result);
      };
      task.timer = setTimeout(
        () =>
          finish(
            Object.assign(Error('数据读取超时，请重试或缩小查找范围。'), { code: 'LARGE_TIMEOUT' }),
          ),
        5000,
      );
      worker.once('message', ({ error, result }) =>
        finish(error ? Object.assign(Error(error.message), { code: error.code }) : null, result),
      );
      worker.once('error', (error) => finish(error));
      worker.once('exit', () => finish(Error('数据读取线程已退出，请重试。')));
    });
  }
  async close() {
    this.closed = true;
    this.cancel();
    await Promise.allSettled([...this.retiring]);
  }
}
module.exports = { LargeTextReader, openTextDocument, stamp };
