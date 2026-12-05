import { PrettySource } from './PrettySource';
import { RecordCard } from './ReadableRecord';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import {
  Code,
  BracketsCurly,
  CaretRight,
  MagnifyingGlass,
  Table,
  ListBullets,
  X,
} from '@phosphor-icons/react';
import { t } from './i18n';
import {
  DATA_LIMITS,
  nodeMatches,
  nodeText,
  type DataNode,
  type DataResult,
} from './structured-data';
import './data-document.css';

function TreeValue({
  node,
  label = '$',
  depth = 0,
  query = '',
}: {
  node: DataNode;
  label?: string;
  depth?: number;
  query?: string;
}) {
  const [open, setOpen] = useState(depth < 1),
    [count, setCount] = useState(50),
    [full, setFull] = useState(false);
  const children = node.children;
  const matched = useMemo(
    () =>
      children?.filter(
        ({ key, node }) =>
          !query || key.toLocaleLowerCase().includes(query) || nodeMatches(node, query),
      ),
    [children, query],
  );
  const text = nodeText(node),
    expanded = !!children && (open || (!!query && depth < 2));
  return (
    <div className="data-tree-node">
      <div className="data-tree-line">
        {children ? (
          <button
            className="data-fold"
            aria-label={expanded ? t('折叠字段') : t('展开字段')}
            aria-expanded={expanded}
            onClick={() => setOpen(!open)}
          >
            <CaretRight size={13} className={expanded ? 'expanded' : ''} />
          </button>
        ) : (
          <span className="data-fold" />
        )}
        <span className="data-key">{label}</span>
        <span className="data-colon">:</span>
        <span className={'data-value data-' + node.type}>
          {full || text.length <= 600 ? text : text.slice(0, 600) + '…'}
        </span>
        {text.length > 600 && (
          <button className="data-text-action" onClick={() => setFull(!full)}>
            {full ? t('收起') : t('展开全文')}
          </button>
        )}
      </div>
      {expanded && (
        <div className="data-tree-children">
          {matched?.slice(0, count).map(({ key, node }, i) => (
            <TreeValue
              key={i + ':' + key}
              node={node}
              label={key}
              depth={depth + 1}
              query={query}
            />
          ))}
          {(matched?.length || 0) > count && (
            <button className="data-text-action data-more" onClick={() => setCount(count + 50)}>
              {t('再显示 50 项')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function errorText(reason: string) {
  if (reason === 'size') return t('内容超过结构预览上限（400 万字符），请使用源码模式。');
  if (reason === 'complexity') return t('结构过深或条目过多，请使用源码模式查看完整内容。');
  if (reason === 'timeout') return t('预览处理超时，请使用源码模式或重试。');
  return t('格式暂不完整，请在源码中修正。原文保持不变。');
}

export function DataDocument({
  content,
  format,
  onSource,
}: {
  content: string;
  format: string;
  onSource: (line?: number) => void;
}) {
  const [result, setResult] = useState<DataResult | null>(null),
    [busy, setBusy] = useState(true),
    [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<'tree' | 'table' | 'records' | 'pretty'>(
    format === 'json' ? 'tree' : format === 'csv' || format === 'tsv' ? 'table' : 'records',
  );
  const [query, setQuery] = useState(''),
    [page, setPage] = useState(0),
    [selected, setSelected] = useState<number | null>(null);
  const search = useDeferredValue(query.trim().toLocaleLowerCase());
  useEffect(() => {
    setBusy(true);
    setResult(null);
    setSelected(null);
    if (content.length > DATA_LIMITS.characters) {
      setResult({ records: [], columns: [], issues: 0, error: 'size' });
      setBusy(false);
      return;
    }
    let worker: Worker | undefined,
      live = true,
      timeout: ReturnType<typeof setTimeout>;
    const fail = () => {
      if (!live) return;
      worker?.terminate();
      setResult({ records: [], columns: [], issues: 0, error: 'timeout' });
      setBusy(false);
    };
    const timer = setTimeout(() => {
      try {
        worker = new Worker(new URL('./structured-data.worker.ts', import.meta.url), {
          type: 'module',
        });
        timeout = setTimeout(fail, 5000);
        worker.onmessage = (event: MessageEvent<DataResult>) => {
          if (!live) return;
          clearTimeout(timeout);
          worker?.terminate();
          setResult(event.data);
          setBusy(false);
        };
        worker.onerror = (event) => {
          event.preventDefault();
          clearTimeout(timeout);
          fail();
        };
        worker.postMessage({ content, format });
      } catch {
        fail();
      }
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
      clearTimeout(timeout);
      worker?.terminate();
    };
  }, [content, format, attempt]);
  useEffect(() => {
    setPage(0);
    setSelected(null);
  }, [search, view, content]);
  const records = useMemo(
    () =>
      result?.records
        .map((record, index) => ({ ...record, index }))
        .filter(
          (record) =>
            !search ||
            (record.node
              ? nodeMatches(record.node, search)
              : record.raw?.toLocaleLowerCase().includes(search)),
        ) || [],
    [result, search],
  );
  const pages = Math.max(1, Math.ceil(records.length / 50)),
    currentPage = Math.min(page, pages - 1);
  const slice = records.slice(currentPage * 50, (currentPage + 1) * 50);
  const delimited = format === 'csv' || format === 'tsv';
  const prettyBlocks = useMemo(() => {
    if (view !== 'pretty') return [];
    if (format === 'json') return [{ source: content, line: 1, valid: true }];
    return records.slice(currentPage * 50, (currentPage + 1) * 50).map((record) => ({
      source: content.slice(record.from ?? 0, record.to ?? 0),
      line: record.line,
      valid: !!record.node,
    }));
  }, [view, content, format, records, currentPage]);
  const selectedRecord = selected === null ? null : result?.records[selected];
  return (
    <section className="data-document" aria-label={t('数据预览')} aria-busy={busy}>
      <header className="data-toolbar">
        <span className="data-format-label">
          <BracketsCurly size={18} />
          {format.toUpperCase()}
        </span>
        <div className="data-views" aria-label={t('数据展示方式')}>
          {!delimited && format === 'json' && (
            <button aria-pressed={view === 'tree'} onClick={() => setView('tree')}>
              {t('结构')}
            </button>
          )}
          {!delimited && (
            <button aria-pressed={view === 'records'} onClick={() => setView('records')}>
              <ListBullets size={14} />
              {t('阅读')}
            </button>
          )}
          {!delimited && (
            <button aria-pressed={view === 'pretty'} onClick={() => setView('pretty')}>
              <Code size={14} />
              {t('规整源码')}
            </button>
          )}
          <button
            aria-pressed={view === 'table'}
            onClick={() => setView('table')}
            disabled={!result?.columns.length}
          >
            <Table size={14} />
            {t('表格')}
          </button>
        </div>
        <label className="data-search">
          <MagnifyingGlass size={15} />
          <input
            aria-label={t('查找字段或内容')}
            placeholder={t('查找字段或内容')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </header>
      {busy ? (
        <div className="data-empty" role="status">
          {t('正在整理数据…')}
        </div>
      ) : result?.error ? (
        <div className="data-empty" role="alert">
          <BracketsCurly size={28} />
          <h3>{t('暂时无法展示结构')}</h3>
          <p>{errorText(result.error)}</p>
          {result.line && (
            <p>
              {t('第 {line} 行，第 {column} 列', { line: result.line, column: result.column || 1 })}
            </p>
          )}
          <div>
            <button onClick={() => onSource(result.line)}>{t('查看源码')}</button>
            {result.error === 'timeout' && (
              <button onClick={() => setAttempt(attempt + 1)}>{t('重试')}</button>
            )}
          </div>
        </div>
      ) : (
        result && (
          <>
            <div className="data-summary">
              <span>
                {view === 'tree' || (view === 'pretty' && format === 'json')
                  ? t('按原文顺序展示，预览不会改写文件。')
                  : t('{count} 条记录', { count: records.length })}
              </span>
              {result.issues > 0 && (
                <span className="data-warning">
                  {t('{count} 条记录需要检查', { count: result.issues })}
                </span>
              )}
              {result.limited && (
                <span className="data-warning">
                  {t('已达到预览上限，请在源码中查看其余内容。')}
                </span>
              )}
            </div>
            <div className={'data-scroll' + (view === 'pretty' ? ' pretty-source-scroll' : '')}>
              {view === 'pretty' ? (
                <PrettySource blocks={prettyBlocks} jsonl={format === 'jsonl'} query={search} />
              ) : view === 'tree' && result.root ? (
                !search || nodeMatches(result.root, search) ? (
                  <TreeValue node={result.root} query={search} />
                ) : (
                  <p className="data-empty">{t('没有匹配的内容')}</p>
                )
              ) : (
                <>
                  {view === 'table' ? (
                    <div className="data-table-scroll">
                      <table className="data-table">
                        <thead>
                          <tr>
                            <th>#</th>
                            {result.columns.map((key) => (
                              <th key={key}>
                                {delimited
                                  ? result.root?.children?.[Number(key)]?.node.value ||
                                    t('列 {number}', { number: Number(key) + 1 })
                                  : key}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {slice.map((record) => (
                            <tr
                              key={record.index}
                              className={selected === record.index ? 'selected' : ''}
                            >
                              <th>
                                <button
                                  aria-label={t('查看记录 {number}', { number: record.line })}
                                  onClick={() => setSelected(record.index)}
                                >
                                  {record.line}
                                </button>
                              </th>
                              {record.error && !record.node ? (
                                <td colSpan={result.columns.length}>
                                  <button
                                    className="data-invalid"
                                    onClick={() => onSource(record.line)}
                                  >
                                    {t('这一行不是有效的 JSON，点击查看源码。')}
                                  </button>
                                </td>
                              ) : (
                                result.columns.map((key) => {
                                  const values = record.node?.children?.filter(
                                    (child) => child.key === key,
                                  );
                                  return (
                                    <td key={key}>
                                      <button
                                        className="data-cell"
                                        title={values
                                          ?.slice(0, 5)
                                          .map(({ node }) => nodeText(node).slice(0, 240))
                                          .join(' · ')
                                          .slice(0, 600)}
                                        onClick={() => setSelected(record.index)}
                                      >
                                        {values?.length
                                          ? values
                                              .slice(0, 5)
                                              .map(
                                                ({ node }) =>
                                                  nodeText(node).slice(0, 240) +
                                                  (nodeText(node).length > 240 ? '…' : ''),
                                              )
                                              .join(' · ')
                                              .slice(0, 600)
                                          : record.node?.type !== 'object'
                                            ? nodeText(record.node).slice(0, 240)
                                            : '—'}
                                      </button>
                                    </td>
                                  );
                                })
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    slice.map((record, i) =>
                      record.node ? (
                        <RecordCard
                          key={record.index}
                          node={record.node}
                          number={record.line}
                          first={i === 0}
                          onSource={() => onSource(format === 'json' ? 1 : record.line)}
                        />
                      ) : (
                        <article className="data-record" key={record.index}>
                          <header>
                            <span>{t('记录 {number}', { number: record.line })}</span>
                            <button
                              className="data-text-action"
                              onClick={() => onSource(format === 'json' ? 1 : record.line)}
                            >
                              {t('查看源码')}
                            </button>
                          </header>
                          {record.node ? (
                            <TreeValue node={record.node} query={search} />
                          ) : (
                            <div className="data-record-error">
                              <p>{t('这一行不是有效的 JSON，点击查看源码。')}</p>
                              <pre>{record.raw}</pre>
                            </div>
                          )}
                          {record.error === 'columns' && (
                            <p className="data-warning">{t('此行列数与表头不一致。')}</p>
                          )}
                        </article>
                      ),
                    )
                  )}
                  {!records.length && <p className="data-empty">{t('没有匹配的内容')}</p>}
                </>
              )}
            </div>
            {view !== 'tree' && !(view === 'pretty' && format === 'json') && (
              <footer className="data-pagination">
                <span>
                  {view === 'table' ? t('每页最多 50 条 · 最多展示 20 列') : t('每页最多 50 条')}
                </span>
                <div>
                  <button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
                    {t('上一页')}
                  </button>
                  <span>
                    {currentPage + 1} / {pages}
                  </span>
                  <button
                    disabled={currentPage + 1 >= pages}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    {t('下一页')}
                  </button>
                </div>
              </footer>
            )}
            {selectedRecord && (
              <aside className="data-inspector" aria-label={t('记录详情')}>
                <header>
                  <strong>{t('记录 {number}', { number: selectedRecord.line })}</strong>
                  <button aria-label={t('关闭')} onClick={() => setSelected(null)}>
                    <X size={16} />
                  </button>
                </header>
                <div>
                  {selectedRecord.node && <TreeValue key={selected!} node={selectedRecord.node} />}
                </div>
              </aside>
            )}
          </>
        )
      )}
    </section>
  );
}
