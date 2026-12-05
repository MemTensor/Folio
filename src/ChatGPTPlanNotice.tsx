import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { agentConnection, watchAgentConnection } from './agent-connection.mjs';
import { bridge } from './bridge';
import { t } from './i18n';
let dismissedThisSession = false;
export function ChatGPTPlanNotice() {
  const connection = useSyncExternalStore(watchAgentConnection, agentConnection);
  const [dismissed, setDismissed] = useState(() => {
    try {
      return dismissedThisSession || localStorage.getItem('folio-chatgpt-plan-explained') === '1';
    } catch {
      return dismissedThisSession;
    }
  });
  const visible = !dismissed && connection.phase === 'ready' && !!connection.planUsage;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!visible || !dialog.current) return;
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, [visible]);
  if (!visible) return null;
  const dismiss = () => {
    dismissedThisSession = true;
    setDismissed(true);
    try {
      localStorage.setItem('folio-chatgpt-plan-explained', '1');
    } catch {}
  };
  return (
    <dialog
      ref={dialog}
      className="chatgpt-plan-dialog"
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div className="modal-backdrop">
        <section
          className="modal chatgpt-plan-notice"
          role="dialog"
          aria-modal="true"
          aria-labelledby="chatgpt-plan-notice-title"
        >
          <h2 id="chatgpt-plan-notice-title">{t('已启用 ChatGPT 订阅额度')}</h2>
          <p>
            {t(
              'Folio 中符合条件的 Agent 请求会使用你的 ChatGPT 订阅额度。你可以随时管理用量或撤销授权。',
            )}
          </p>
          <div className="modal-actions">
            <button onClick={() => void bridge.agentManageUsage().catch(() => {})}>
              {t('管理额度')}
            </button>
            <button className="primary" autoFocus onClick={dismiss}>
              {t('知道了')}
            </button>
          </div>
        </section>
      </div>
    </dialog>
  );
}
