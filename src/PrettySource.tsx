import { useEffect, useRef, useState } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, drawSelection, keymap, lineNumbers } from '@codemirror/view';
import {
  foldAll,
  foldGutter,
  foldKeymap,
  foldService,
  HighlightStyle,
  syntaxHighlighting,
  unfoldAll,
} from '@codemirror/language';
import { json } from '@codemirror/lang-json';
import { tags } from '@lezer/highlight';
import { search, searchKeymap, SearchQuery, setSearchQuery } from '@codemirror/search';
import { defaultKeymap } from '@codemirror/commands';
import { getLocale, t } from './i18n';
import { previewBudget } from './preview-budget.mjs';
import type { PrettyBlock, PrettyResult } from './pretty-json';

const colors = HighlightStyle.define([
  { tag: tags.propertyName, color: 'var(--text)' },
  { tag: tags.string, color: 'var(--accent)' },
  { tag: tags.number, color: 'var(--amber)' },
  { tag: [tags.bool, tags.null, tags.punctuation], color: 'var(--muted)' },
]);

export function PrettySource({
  blocks,
  jsonl,
  query,
}: {
  blocks: PrettyBlock[];
  jsonl: boolean;
  query: string;
}) {
  const [result, setResult] = useState<PrettyResult | null>(null),
    [error, setError] = useState('');
  const host = useRef<HTMLDivElement>(null),
    editor = useRef<EditorView | null>(null);
  const locale = getLocale();
  useEffect(() => {
    setResult(null);
    setError('');
    let worker: Worker | undefined,
      live = true,
      timeout: ReturnType<typeof setTimeout>;
    const failed = () => {
      if (!live) return;
      setError(t('规整源码暂不可用，请切换到原始源码查看。'));
      worker?.terminate();
    };
    try {
      worker = new Worker(new URL('./structured-data.worker.ts', import.meta.url), {
        type: 'module',
      });
      timeout = setTimeout(failed, 5000);
      worker.onmessage = (event: MessageEvent<PrettyResult>) => {
        if (!live) return;
        clearTimeout(timeout);
        worker?.terminate();
        event.data.error
          ? setError(t('规整展示超过上限或格式不完整，请查看原始源码。'))
          : setResult(event.data);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        clearTimeout(timeout);
        failed();
      };
      worker.postMessage({ operation: 'pretty', blocks });
    } catch {
      failed();
    }
    return () => {
      live = false;
      clearTimeout(timeout);
      worker?.terminate();
    };
  }, [blocks]);
  useEffect(() => {
    if (!result || !host.current) return;
    const folds = new Map(result.folds.map((fold) => [fold.line, fold]));
    const origins = new Map(result.origins.map((origin) => [origin.line, origin.sourceLine]));
    const lightweight = !previewBudget(result.text).allowed;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: result.text,
        extensions: [
          EditorState.lineSeparator.of('\n'),
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          drawSelection(),
          lineNumbers(jsonl ? { formatNumber: (line) => String(origins.get(line) ?? '') } : {}),
          foldService.of((state, from) => folds.get(state.doc.lineAt(from).number) || null),
          foldGutter(),
          ...(!lightweight ? [json(), syntaxHighlighting(colors), EditorView.lineWrapping] : []),
          search({ top: true }),
          keymap.of([...searchKeymap, ...foldKeymap, ...defaultKeymap]),
          EditorView.contentAttributes.of({
            'aria-label': t('规整源码（只读）'),
            'data-testid': 'pretty-source',
          }),
          EditorView.domEventHandlers({
            keydown: (event) => {
              if (
                (event.metaKey || event.ctrlKey) &&
                ['a', 'c', 'f', 'g', 'x', 'v', 'b', 'i', 'k', '[', ']', '/'].includes(
                  event.key.toLowerCase(),
                )
              )
                event.stopPropagation();
              return false;
            },
          }),
        ],
      }),
    });
    editor.current = view;
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, [result, jsonl, locale]);
  useEffect(() => {
    editor.current?.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({ search: query, literal: true, caseSensitive: false }),
      ),
    });
  }, [query, result]);
  return (
    <section className="pretty-source" aria-label={t('规整源码')} aria-busy={!result && !error}>
      <header>
        <span>{jsonl ? t('只读规整展示 · 行号对应原始记录') : t('只读规整展示 · 不改写原文')}</span>
        <div>
          <button
            disabled={!result}
            onClick={() => {
              if (editor.current) foldAll(editor.current);
            }}
          >
            {t('全部折叠')}
          </button>
          <button
            disabled={!result}
            onClick={() => {
              if (editor.current) unfoldAll(editor.current);
            }}
          >
            {t('全部展开')}
          </button>
        </div>
      </header>
      {error ? (
        <p className="data-empty" role="alert">
          {error}
        </p>
      ) : (
        !result && (
          <p className="data-empty" role="status">
            {t('正在规整源码…')}
          </p>
        )
      )}
      <div className="pretty-source-host" ref={host} />
    </section>
  );
}
