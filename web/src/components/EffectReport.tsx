/**
 * What the holo glitch covers in the animation on screen (decision 0027):
 * which places, why, how hard, for how long — with the model's settings
 * applied exactly as the app applies them (`glitchTimeline`).
 */

import { useState } from 'react';

import { glitchTimeline, type EffectClipTrack, type GlitchSettings } from '@holo/shared';

export interface EffectState {
  status: 'off' | 'no-clip' | 'computing' | 'ready';
  /** 0..1 while computing. */
  progress: number;
  track: EffectClipTrack | null;
}

/** Human names for the bones a glitch most often lands on, with their gender. */
const BONE_WORDS: [RegExp, string, 'f' | 'n' | 'm'][] = [
  [/(up)?leg|thigh|calf|shin|knee/i, 'нога', 'f'],
  [/forearm|lowerarm/i, 'предплечье', 'n'],
  [/arm|shoulder|clavicle/i, 'плечо', 'n'],
  [/hand|finger|thumb|index|middle|ring|pinky/i, 'кисть', 'f'],
  [/foot|toe|ball/i, 'стопа', 'f'],
  [/spine|chest|hips|pelvis/i, 'корпус', 'm'],
  [/neck|head/i, 'шея', 'f'],
];

const SIDES = {
  left: { f: 'левая', n: 'левое', m: 'левый' },
  right: { f: 'правая', n: 'правое', m: 'правый' },
} as const;

export function boneWord(bone: string): string {
  const plain = bone.replace(/^mixamorig\d*:?/i, '');
  const found = BONE_WORDS.find(([pattern]) => pattern.test(plain));
  if (!found) return bone;
  const [, word, gender] = found;
  const side = /left|_l$|\.l$|^l_/i.test(plain) ? 'left' : /right|_r$|\.r$|^r_/i.test(plain) ? 'right' : null;
  return side ? `${SIDES[side][gender]} ${word}` : word;
}

export const REASON_WORDS = {
  collapse: 'схлопывается',
  stretch: 'растягивается',
  crease: 'ломается складкой',
  intersect: 'проходит сквозь другую часть тела',
} as const;

interface Props {
  state: EffectState;
  settings: GlitchSettings;
  showZones: boolean;
  onShowZones(on: boolean): void;
}

/** Short, for the zone list. */
const REASON_SHORT = {
  collapse: 'схлопывание',
  stretch: 'растяжение',
  crease: 'излом',
  intersect: 'сквозь тело',
} as const;

const FIRST_ZONES = 5;

export function EffectReport({ state, settings, showZones, onShowZones }: Props) {
  const [allZones, setAllZones] = useState(false);
  if (state.status === 'off') return null;
  if (state.status === 'no-clip') {
    return (
      <p className="muted small effect-report" role="status">
        Выберите анимацию: глитч появляется только там, где она ломает модель — растяжения, схлопывания,
        изломы, проход одной части тела сквозь другую.
      </p>
    );
  }
  if (state.status === 'computing' || !state.track) {
    return (
      <div className="effect-report" role="status">
        <span className="muted small">Анализ анимации — ищу места, где она ломает модель…</span>
        <div className="progress">
          <div className="progress-bar" style={{ width: `${Math.max(4, Math.round(state.progress * 100))}%` }} />
        </div>
      </div>
    );
  }

  const track = state.track;
  const rows = track.volumes
    .map((volume) => {
      const line = glitchTimeline(volume, track.fps, settings, true);
      const frames = line.filter((value) => value > 0).length;
      return { volume, peak: Math.max(0, ...line), seconds: frames / track.fps };
    })
    .filter((row) => row.peak > 0)
    .sort((a, b) => b.peak - a.peak);
  const worst = Math.max(0, ...track.volumes.map((volume) => volume.peak));

  if (rows.length === 0) {
    return (
      <p className="muted small effect-report" role="status">
        {worst > 0
          ? `Закрывать нечего при этих настройках: артефакты лёгкие (до ${Math.round(worst * 100)}%) или короче минимальной длительности. Поднимите чувствительность или уменьшите длительность.`
          : 'Багов и артефактов в этой анимации нет — закрывать нечего. Обычное движение глитч не трогает.'}
      </p>
    );
  }

  return (
    <div className="effect-report" role="status">
      <div className="row wrap effect-report-head">
        <span className="small">
          Закрыто мест: <strong>{rows.length}</strong>
        </span>
        <label className="choice inline small">
          <input type="checkbox" checked={showZones} onChange={(e) => onShowZones(e.target.checked)} />
          показать зоны целиком
        </label>
      </div>
      <ul className="effect-zones">
        {(allZones ? rows : rows.slice(0, FIRST_ZONES)).map(({ volume, peak, seconds }, index) => (
          <li key={`${volume.bone}-${index}`} title={`${boneWord(volume.bone)} — ${REASON_WORDS[volume.reason]}`}>
            <span className="effect-zone-name">{boneWord(volume.bone)}</span>
            <span className={volume.reason === 'intersect' ? 'effect-zone-reason through' : 'effect-zone-reason'}>
              {REASON_SHORT[volume.reason]}
            </span>
            <span className="effect-zone-bar" title={`до ${Math.round(peak * 100)}%`}>
              <span style={{ width: `${Math.round(peak * 100)}%` }} />
            </span>
            <span className="muted small mono">{seconds.toFixed(1)} с</span>
          </li>
        ))}
      </ul>
      {rows.length > FIRST_ZONES && (
        <button type="button" className="ghost small effect-zones-more" onClick={() => setAllZones(!allZones)}>
          {allZones ? 'свернуть' : `ещё ${rows.length - FIRST_ZONES}`}
        </button>
      )}
    </div>
  );
}
