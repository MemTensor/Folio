import { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { Code } from '@phosphor-icons/react';
import { t } from './i18n';
import { typesetMath } from './mathjax';
import { imageURL } from './image-url.mjs';
import type { LatexResult } from './latex';
import './latex-document.css';

export function useLatexPreview(path: string, content: string, enabled: boolean) {
  const [state, setState] = useState<{
    path: string;
    content: string;
    result: LatexResult | null;
    failed?: boolean;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let worker: Worker | undefined,
      timeout: ReturnType<typeof setTimeout>,
      live = true;
    const fail = () => {
      if (live) {
        worker?.terminate();
        setState({ path, content, result: null, failed: true });
      }
    };
    const start = setTimeout(() => {
      try {
        worker = new Worker(new URL('./latex.worker.ts', import.meta.url), { type: 'module' });
        timeout = setTimeout(fail, 5000);
        worker.onmessage = (event: MessageEvent<LatexResult>) => {
          if (live) {
            clearTimeout(timeout);
            worker?.terminate();
            setState({ path, content, result: event.data });
          }
        };
        worker.onerror = (event) => {
          event.preventDefault();
          clearTimeout(timeout);
          fail();
        };
        worker.postMessage({ content });
      } catch {
        fail();
      }
    }, 120);
    return () => {
      live = false;
      clearTimeout(start);
      clearTimeout(timeout);
      worker?.terminate();
    };
  }, [path, content, enabled]);
  return state?.path === path && state.content === content && enabled ? state : null;
}

export function LatexDocument({
  result,
  failed,
  path,
  remoteImages,
  onSource,
}: {
  result: LatexResult | null;
  failed?: boolean;
  path: string;
  remoteImages: boolean;
  onSource: (line?: number) => void;
}) {
  const root = useRef<HTMLElement>(null);
  const blocks = useMemo(
    () =>
      result?.blocks.map((block) => ({
        ...block,
        html: DOMPurify.sanitize(block.html, {
          ADD_ATTR: ['data-math-source', 'data-math-display', 'data-tex-asset'],
        }),
      })) || [],
    [result],
  );
  useEffect(() => {
    const article = root.current;
    if (!article) return;
    for (const asset of article.querySelectorAll<HTMLElement>('[data-tex-asset]')) {
      const src = imageURL(asset.dataset.texAsset || '', { path, remoteImages });
      if (src) {
        const image = document.createElement('img');
        image.src = src;
        image.alt = asset.dataset.texAsset || '';
        image.loading = 'lazy';
        asset.replaceChildren(image);
      }
    }
    void typesetMath(article);
  }, [blocks, path, remoteImages]);
  return (
    <div className="reading-scroll latex-scroll">
      <div className="latex-preview-note">
        <span>{t('LaTeX 轻量预览')}</span>
        <span>{t('选择段落旁的源码按钮可定位编辑。')}</span>
        <button onClick={() => onSource()}>
          <Code size={15} />
          {t('源码')}
        </button>
      </div>
      {failed && (
        <div className="latex-preview-warning" role="status">
          {t('预览处理超时，请切换到源码继续编辑。')}
        </div>
      )}
      {!result && !failed && (
        <div className="panel-empty" role="status">
          {t('正在排版…')}
        </div>
      )}
      {!!result?.unsupported.length && (
        <div className="latex-preview-warning">
          {t('部分 LaTeX 语法以源码显示；不会执行命令或读取其他文件。')}
        </div>
      )}
      {result?.limited && (
        <div className="latex-preview-warning" role="status">
          {t('预览已达到处理上限，请使用源码查看完整内容。')}
        </div>
      )}
      <article className="markdown-body reading-article latex-document" ref={root}>
        {blocks.map((block) => (
          <section
            className={'latex-block latex-block-' + block.kind}
            key={block.from}
            data-tex-line={block.line}
            data-tex-from={block.from}
            data-tex-to={block.to}
          >
            <div className="latex-block-body" dangerouslySetInnerHTML={{ __html: block.html }} />
            <button
              className="latex-source-link"
              title={t('编辑第 {line} 行源码', { line: block.line })}
              aria-label={t('编辑第 {line} 行源码', { line: block.line })}
              onClick={() => onSource(block.line)}
            >
              <Code size={16} />
            </button>
          </section>
        ))}
      </article>
    </div>
  );
}
