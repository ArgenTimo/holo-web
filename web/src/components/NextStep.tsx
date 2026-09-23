import type { FixTarget, HumanStatus } from '../lib/human-status';

const TONE_LABEL: Record<HumanStatus['tone'], string> = {
  wait: 'Подождите',
  do: 'Что дальше',
  problem: 'Не получилось',
  done: 'Готово',
};

/**
 * The status a screen leads with — large, in words, with the fix beside it
 * (T6). Codes and logs live in «Подробности», never here.
 */
export function StatusCard({
  status,
  onFix,
}: {
  status: HumanStatus;
  onFix?(target: FixTarget): void;
}) {
  return (
    <div className={`next next-${status.tone}`} role={status.tone === 'problem' ? 'alert' : 'status'}>
      <div className="next-label">
        {status.tone === 'wait' && <span className="spinner" aria-hidden />}
        {TONE_LABEL[status.tone]}
      </div>
      <div className="next-body">
        <div className="next-title">{status.title}</div>
        {status.detail && <div className="next-detail">{status.detail}</div>}
        {status.warnings.length > 0 && (
          <ul className="next-warnings">
            {status.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
      </div>
      {status.fix && onFix && (
        <button type="button" className="next-action" onClick={() => onFix(status.fix!.target)}>
          {status.fix.label}
        </button>
      )}
    </div>
  );
}
