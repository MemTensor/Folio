import { useEffect, useRef, useState } from 'react';
import { ArrowsClockwise, MagnifyingGlass, Stop } from '@phosphor-icons/react';
import { bridge } from './bridge';
import { DataDocument } from './DataDocument';
import { t, errorMessage } from './i18n';
import type { LargeTextPage } from './types';
import './data-document.css';
const mb = (bytes: number) => (bytes / 1024 / 1024).toFixed(1) + ' MB';
export function LargeDataDocument({
  path,
  version,
  size,
  format,
  onRefresh,
}: {
  path: string;
  version: string;
  size: number;
  format: string;
  onRefresh: () => void;
}) {
  const [page, setPage] = useState<LargeTextPage | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [query, setQuery] = useState(''),
    [activeQuery, setActiveQuery] = useState(''),
    [offset, setOffset] = useState('0'),
    [history, setHistory] = useState<number[]>([]),
    [raw, setRaw] = useState(false);
  const current = useRef<string | null>(null);
  const cancel = () => {
    const id = current.current;
    current.current = null;
    if (id) void bridge.cancelLargeText(id).catch(() => {});
    setBusy(false);
  };
  const load = async (start: number, search?: string) => {
    cancel();
    const id = crypto.randomUUID();
    current.current = id;
    setBusy(true);
    setError('');
    try {
      let cursor = start;
      const deadline = Date.now() + 5 * 60 * 1000;
      while (current.current === id) {
        const next = await bridge.readLargeText({
          id,
          path,
          version,
          offset: cursor,
          ...(search ? { query: search } : {}),
        });
        if (current.current !== id) return;
        setPage(next);
        setOffset(String(next.start));
        if (!search || next.found || next.eof || next.nextOffset <= cursor) break;
        cursor = next.nextOffset;
        if (Date.now() >= deadline) {
          setError(t('查找已暂停，可继续查找或缩小范围。'));
          break;
        }
        // Only an explicit search advances through the file. Yield between
        // bounded chunks so navigation and cancellation always take effect.
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    } catch (error) {
      if (current.current === id) setError(errorMessage(error));
    } finally {
      if (current.current === id) {
        current.current = null;
        setBusy(false);
      }
    }
  };
  useEffect(() => {
    setPage(null);
    setHistory([]);
    void load(0);
    return () => {
      const id = current.current;
      current.current = null;
      if (id) void bridge.cancelLargeText(id).catch(() => {});
    };
  }, [path, version]);
  const jsonl = format === 'jsonl';
  const fragment = page?.partialStart || page?.partialEnd;
  return (
    <section className="large-data-document">
      <div className="large-data-heading">
        <span>
          {t('大文件 · 按需读取 · 只读')} · {mb(size)}
        </span>
        <button onClick={onRefresh} disabled={busy}>
          <ArrowsClockwise size={14} />
          {t('刷新')}
        </button>
      </div>
      <div className="large-data-controls">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setHistory([]);
            setActiveQuery(query);
            void load(0, query);
          }}
        >
          <MagnifyingGlass size={14} />
          <input
            aria-label={t('搜索整个文件（区分大小写）')}
            placeholder={t('搜索整个文件（区分大小写）')}
            value={query}
            maxLength={200}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button disabled={busy || !query.trim()}>{t('查找')}</button>
        </form>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const value = Number(offset);
            if (Number.isSafeInteger(value) && value >= 0 && value <= size) {
              setHistory([]);
              setActiveQuery('');
              void load(value);
            }
          }}
        >
          <label>
            {t('字节位置')}
            <input
              type="number"
              min={0}
              max={size}
              step={1}
              value={offset}
              onChange={(event) => setOffset(event.target.value)}
            />
          </label>
          <button disabled={busy}>{t('跳转')}</button>
        </form>
        {busy && (
          <button onClick={cancel}>
            <Stop size={14} />
            {t('取消')}
          </button>
        )}
      </div>
      {error && (
        <p className="large-data-notice" role="alert">
          {t(error)}
        </p>
      )}
      {page && (
        <div className="large-data-notice">
          <span>
            {t('已读取 {start}–{end} 字节；行号仅对应当前片段。', {
              start: page.start,
              end: page.nextOffset,
            })}
          </span>
          {fragment && <span>{t('当前位置包含不完整记录，已按原文片段展示。')}</span>}
          <span>{t('搜索按 8 MiB 分段推进，可随时取消；五分钟后暂停。')}</span>
        </div>
      )}
      {busy && (
        <p className="large-data-notice" role="status">
          {t('正在按需读取…')}
        </p>
      )}
      <div className="large-data-body">
        {page?.content ? (
          jsonl && !fragment && !raw ? (
            <DataDocument
              key={version}
              content={page.content.replace(/^\uFEFF/, '')}
              format="jsonl"
              onSource={() => setRaw(true)}
            />
          ) : (
            <div className="reading-scroll">
              <pre className="plain-text-reading">{page.content}</pre>
            </div>
          )
        ) : (
          !busy &&
          page && (
            <div className="data-empty">
              {page.eof ? t('已到文件末尾。') : t('本段未找到匹配，可继续查找。')}
            </div>
          )
        )}
      </div>
      <footer className="large-data-footer">
        <span>{t('未加载全文，不自动扫描或建立全文件索引。')}</span>
        <div>
          {raw && jsonl && !fragment && <button onClick={() => setRaw(false)}>{t('预览')}</button>}
          <button
            disabled={busy || !history.length}
            onClick={() => {
              const previous = history.at(-1)!;
              setHistory(history.slice(0, -1));
              void load(previous);
            }}
          >
            {t('上一页')}
          </button>
          <button
            disabled={busy || !page || page.eof}
            onClick={() => {
              if (!page) return;
              setHistory([...history.slice(-99), page.start]);
              void load(page.nextOffset, activeQuery || undefined);
            }}
          >
            {activeQuery ? t('继续查找') : t('下一页')}
          </button>
        </div>
      </footer>
    </section>
  );
}
