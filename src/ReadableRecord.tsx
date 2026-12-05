import { useState, type ReactNode } from 'react';
import { CaretRight } from '@phosphor-icons/react';
import { t } from './i18n';
import { nodeText, parseData, type DataNode } from './structured-data';

const children = (node: DataNode) => node.children || [];
const field = (node: DataNode, name: string) =>
  children(node).find(({ key }) => key === name)?.node;
const bodyFields =
  /^(messages|conversations|question|instruction|prompt|input|input_raw|solver_input|场景描述|数据特征|思考逻辑|steps|rounds|trajectory|output|answer|response|completion|text|content|options|参考文献)$/i;
const identityFields =
  /^(id|name|title|model|source|language|qa_type|qc_status|status|reasoning_effort|model_rounds|tool_calls)$/;

function Disclosure({
  label,
  children,
  initial = false,
}: {
  label: string;
  children: () => ReactNode;
  initial?: boolean;
}) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="record-disclosure">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        <CaretRight size={13} className={open ? 'expanded' : ''} />
        {label}
      </button>
      {open && <div>{children()}</div>}
    </section>
  );
}

function ReadingValue({
  node,
  depth = 0,
  name = '',
}: {
  node: DataNode;
  depth?: number;
  name?: string;
}) {
  const [full, setFull] = useState(false),
    [count, setCount] = useState(12);
  if (node.type !== 'object' && node.type !== 'array') {
    const text = nodeText(node),
      limit = 1600;
    if (name === 'result' && text.length < 20_000 && /^[\[{]/.test(text)) {
      const parsed = parseData(text, 'json');
      if (!parsed.error && parsed.root)
        return <ReadingValue node={parsed.root} depth={depth + 1} />;
    }
    return (
      <div>
        <pre className={/^(code|arguments)$/i.test(name) ? 'record-code' : 'record-prose'}>
          {full ? text : text.slice(0, limit)}
          {!full && text.length > limit ? '…' : ''}
        </pre>
        {text.length > limit && (
          <button className="data-text-action" onClick={() => setFull(!full)}>
            {full ? t('收起') : t('展开全文')}
          </button>
        )}
      </div>
    );
  }
  const list = children(node);
  if (!list.length)
    return <span className="record-muted">{node.type === 'array' ? '[]' : '{}'}</span>;
  if (depth >= 5)
    return (
      <Disclosure label={t('展开 {count} 个字段', { count: list.length })}>
        {() => <ReadingValue node={node} name={name} />}
      </Disclosure>
    );
  if (node.type === 'array') {
    if (list.every(({ node }) => !node.children))
      return (
        <ol className="record-simple-list">
          {list.slice(0, count).map(({ node }, i) => (
            <li key={i}>
              <ReadingValue node={node} depth={depth + 1} />
            </li>
          ))}
          {list.length > count && (
            <li>
              <button className="data-text-action" onClick={() => setCount(count + 12)}>
                {t('再显示 12 项')}
              </button>
            </li>
          )}
        </ol>
      );
    const messages = list.every(
      ({ node }) =>
        node.type === 'object' &&
        (field(node, 'role') || field(node, 'from')) &&
        (field(node, 'content') || field(node, 'value')),
    );
    return (
      <div className={messages ? 'record-conversation' : 'record-sequence'}>
        {list.slice(0, count).map(({ node }, i) => {
          if (messages) {
            const role = nodeText(field(node, 'role') || field(node, 'from'));
            const text = field(node, 'content') || field(node, 'value')!;
            return (
              <section
                className={'record-message ' + (/^(user|human)$/i.test(role) ? 'from-user' : '')}
                key={i}
              >
                <header>{role}</header>
                <ReadingValue node={text} depth={depth + 1} />
                {children(node)
                  .filter(({ key }) => !['role', 'from', 'content', 'value'].includes(key))
                  .map(({ key, node }) => (
                    <Disclosure key={key} label={key}>
                      {() => <ReadingValue node={node} depth={depth + 1} name={key} />}
                    </Disclosure>
                  ))}
              </section>
            );
          }
          const label =
            node.type === 'object'
              ? field(node, 'step') ||
                field(node, 'title') ||
                field(node, 'tool') ||
                field(node, 'name') ||
                field(node, 'round')
              : undefined;
          return (
            <Disclosure
              key={i}
              label={label ? nodeText(label).slice(0, 140) : String(i + 1)}
              initial={i === 0 && depth < 2}
            >
              {() => <ReadingValue node={node} depth={depth + 1} />}
            </Disclosure>
          );
        })}
        {list.length > count && (
          <button className="data-text-action" onClick={() => setCount(count + 12)}>
            {t('再显示 12 项')}
          </button>
        )}
      </div>
    );
  }
  const important = list.filter(
    ({ key }) =>
      bodyFields.test(key) ||
      /^(visible_text|calls|args|arguments|result|decision|action_plan|purpose|code|推荐算法|evidence)$/i.test(
        key,
      ),
  );
  const shown = important.length ? important : list;
  const other = important.length ? list.filter((child) => !important.includes(child)) : [];
  if (
    !important.length &&
    list.length <= 20 &&
    list.every(({ node }) => !node.children && (node.value?.length || 0) < 180)
  )
    return (
      <dl className="record-properties">
        {list.map(({ key, node }, i) => (
          <div key={i}>
            <dt>{key}</dt>
            <dd>
              <ReadingValue node={node} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return (
    <div className="record-fields">
      {shown.slice(0, count).map(({ key, node }, i) => (
        <section className="record-field" key={i + ':' + key}>
          <h4>{key}</h4>
          <ReadingValue node={node} depth={depth + 1} name={key} />
        </section>
      ))}
      {shown.length > count && (
        <button className="data-text-action" onClick={() => setCount(count + 12)}>
          {t('再显示 12 项')}
        </button>
      )}
      {!!other.length && (
        <Disclosure label={t('来源与其他字段（{count}）', { count: other.length })}>
          {() => <ReadingValue node={{ type: 'object', children: other }} depth={depth + 1} />}
        </Disclosure>
      )}
    </div>
  );
}

export function ReadableRecord({ node }: { node: DataNode }) {
  if (node.type !== 'object') return <ReadingValue node={node} />;
  const all = children(node),
    primary = all.filter(({ key }) => bodyFields.test(key)),
    metadata = all.filter(({ key }) => !bodyFields.test(key));
  return (
    <div className="readable-record">
      {primary.length ? (
        primary.map(({ key, node: value }, i) =>
          key === 'solver_input' && field(node, 'rounds') ? (
            <Disclosure key={key} label={key}>
              {() => <ReadingValue node={value} name={key} />}
            </Disclosure>
          ) : (
            <section className="record-field" key={i + ':' + key}>
              <h4>{key}</h4>
              <ReadingValue node={value} name={key} />
            </section>
          ),
        )
      ) : (
        <ReadingValue node={node} />
      )}
      {primary.length > 0 && metadata.length > 0 && (
        <Disclosure label={t('来源与其他字段（{count}）', { count: metadata.length })}>
          {() => <ReadingValue node={{ type: 'object', children: metadata }} />}
        </Disclosure>
      )}
    </div>
  );
}

export function RecordCard({
  node,
  number,
  first,
  onSource,
}: {
  node: DataNode;
  number: number;
  first: boolean;
  onSource: () => void;
}) {
  const [open, setOpen] = useState(first),
    [raw, setRaw] = useState(false);
  const titleNode =
    field(node, 'question') ||
    field(node, '场景描述') ||
    field(node, 'title') ||
    field(node, 'name') ||
    field(field(node, 'solver_input') || node, 'question');
  const messages = field(node, 'messages') || field(node, 'conversations');
  const question =
    titleNode?.value ||
    (messages?.children?.length
      ? (field(messages.children[0].node, 'content') || field(messages.children[0].node, 'value'))
          ?.value
      : '') ||
    node.value ||
    '';
  const metadata = children(node)
    .filter(({ key, node }) => identityFields.test(key) && node.value && node.value.length < 120)
    .slice(0, 5);
  const category = messages
    ? t('对话记录')
    : field(node, 'rounds')
      ? t('执行轨迹')
      : field(node, '思考逻辑') || field(node, 'steps')
        ? t('步骤记录')
        : field(node, 'options')
          ? t('题目与答案')
          : t('记录内容');
  return (
    <article className={'data-record readable-card ' + (open ? 'expanded' : '')}>
      <button className="record-card-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="record-number">{number}</span>
        <span className="record-card-title">
          {open
            ? category
            : question
              ? question.slice(0, 80) + (question.length > 80 ? '…' : '')
              : t('记录 {number}', { number })}
        </span>
        <CaretRight size={15} className={open ? 'expanded' : ''} />
      </button>
      {!!metadata.length && (
        <div className="record-metadata">
          {metadata.map(({ key, node }, i) => (
            <span key={i} title={key + ': ' + node.value}>
              {key}: {node.value}
            </span>
          ))}
        </div>
      )}
      {open && (
        <>
          <ReadableRecord node={node} />
          <footer className="record-card-footer">
            <button className="data-text-action" onClick={onSource}>
              {t('查看源码')}
            </button>
            <button className="data-text-action" aria-expanded={raw} onClick={() => setRaw(!raw)}>
              {t('全部字段')}
            </button>
          </footer>
          {raw && <ReadingValue node={node} />}
        </>
      )}
    </article>
  );
}
