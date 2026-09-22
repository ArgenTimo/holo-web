import type { NextStep } from '../lib/next-step';

const TONE_LABEL: Record<NextStep['tone'], string> = {
  wait: 'Подождите',
  do: 'Следующий шаг',
  problem: 'Нужно исправить',
  done: 'Готово',
};

/** The one thing to do now, above everything that merely states a fact. */
export function NextStepBanner({ step }: { step: NextStep }) {
  return (
    <div className={`next next-${step.tone}`}>
      <div className="next-label">
        {step.tone === 'wait' && <span className="spinner" aria-hidden />}
        {TONE_LABEL[step.tone]}
      </div>
      <div className="next-body">
        <strong>{step.title}</strong>
        {step.detail && <div className="muted small">{step.detail}</div>}
      </div>
      {step.action && (
        <a className="next-action" href={`#${step.action.target}`}>
          {step.action.label} ↓
        </a>
      )}
    </div>
  );
}
