import {
  computeCylindricalDiagnostics,
  computeCylindricalMetrics,
  type CylindricalForecastDiagnostics,
  type CylindricalMappingConfig,
  type CylindricalMetrics,
  type HourlySession,
} from './cylindricalChartMath.ts';
import type {
  ComexCandle,
  CylinderFigureCatalogRow,
  NextDayDirection,
} from '../types/comexGold.ts';
import { comexCandlesToCylinderSession } from '../utils/comexCylinderAdapter.ts';

/** Threshold (|nextClose - close| / close <= 0.20%) defining sideways/flat next-day movement */
export const NEXT_DAY_FLAT_THRESHOLD_PCT = 0.2;

export function computeNextDayDirection(
  currentClose: number,
  nextClose: number | null,
): { direction: NextDayDirection | null; changePct: number | null } {
  if (nextClose === null || !Number.isFinite(currentClose) || currentClose <= 0 || !Number.isFinite(nextClose)) {
    return { direction: null, changePct: null };
  }
  const changePct = ((nextClose - currentClose) / currentClose) * 100;
  const roundedPct = Number(changePct.toFixed(2));
  if (Math.abs(changePct) <= NEXT_DAY_FLAT_THRESHOLD_PCT) {
    return { direction: 'флет', changePct: roundedPct };
  }
  return {
    direction: changePct > 0 ? 'рост' : 'падение',
    changePct: roundedPct,
  };
}

export const DEFAULT_COMEX_CYLINDER_CONFIG: CylindricalMappingConfig = {
  envelopeWorldHeight: 4.8,
  baseY: 0.45,
  // Calibrated for COMEX Gold contract volume (~100k–300k contracts/day)
  volumeScalePerMillion: 155,
  heightBasis: 'start-end',
  volumeMultiplier: 1.0,
  spreadMultiplier: 1.0,
};

export interface CylinderFigureClassification {
  abstractName: string;
  family: string;
  aspectRatio: number;
  helixPitchDeg: number;
  closeLocationValue: number;
  netRatio: number;
  shapeSummary: string;
}

/**
 * Classifies a day's 3D cylindrical figure into a canonical abstract sculptural archetype
 * based on its exact 3D proportions (2R/H), helix pitch angle, start-to-end vs excursion span,
 * cap alignment (CLV), and late-sector volume concentration.
 * Maximally similar 3D figures receive identical abstract names.
 */
export function classifyCylinderFigure(
  session: HourlySession,
  metrics: CylindricalMetrics,
  diagnostics: CylindricalForecastDiagnostics,
): CylinderFigureClassification {
  const span = Math.max(0.01, session.maxPrice - session.minPrice);
  const netRatio = Math.abs(session.endPrice - session.startPrice) / span;
  const drumTop = Math.max(session.startPrice, session.endPrice);
  const drumBot = Math.min(session.startPrice, session.endPrice);
  const upperExc = (session.maxPrice - drumTop) / span;
  const lowerExc = (drumBot - session.minPrice) / span;

  const ar = metrics.radius > 0 ? diagnostics.aspectRatio : 0;
  const pitch = diagnostics.helixPitchDeg;
  const clv = diagnostics.closeLocationValue;
  const lateVol = diagnostics.lateQuarterVolumeSharePct;

  let abstractName: string;
  let family: string;
  let shapeSummary: string;

  if (ar >= 7.5 || (ar >= 4.5 && netRatio <= 0.14)) {
    family = 'Сжатые диски и торы';
    if (lateVol >= 22) {
      abstractName = 'Утяжелённый тор';
      shapeSummary = `Сверхнизкая высота между торцами (2R/H = ${ar.toFixed(2)}) при концентрации ${lateVol.toFixed(0)}% объёма в финальном секторе кольца.`;
    } else {
      abstractName = 'Сжатый диск равновесия';
      shapeSummary = `Почти сомкнутые стартовый и финальный торцы (2R/H = ${ar.toFixed(2)}, угол ${pitch.toFixed(1)}°) формируют широкий плоский диск.`;
    }
  } else if (ar <= 0.85 && netRatio >= 0.5) {
    family = 'Вытянутые вертикальные столбы';
    if (pitch >= 0) {
      if (clv >= 0.55) {
        abstractName = 'Восходящий обелиск';
        shapeSummary = `Стройный высокий цилиндр вверх (2R/H = ${ar.toFixed(2)}, шаг +${pitch.toFixed(1)}°) с закрытием у верхней кромки.`;
      } else {
        abstractName = 'Рассечённая колонна роста';
        shapeSummary = `Вытянутый вверх ствол (2R/H = ${ar.toFixed(2)}, шаг +${pitch.toFixed(1)}°) с выступающим верхним гребнем над торцом.`;
      }
    } else if (clv <= -0.55) {
      abstractName = 'Нисходящий монолит';
      shapeSummary = `Узкий вытянутый цилиндр вниз (2R/H = ${ar.toFixed(2)}, шаг ${pitch.toFixed(1)}°) с давлением к нижнему основанию.`;
    } else {
      abstractName = 'Опрокинутый шпиль';
      shapeSummary = `Крутой нисходящий ствол (2R/H = ${ar.toFixed(2)}, шаг ${pitch.toFixed(1)}°) с нижним шлейфом отскока.`;
    }
  } else if (pitch >= 6.5) {
    family = 'Восходящие спирали';
    if (lowerExc >= 0.16 && netRatio < 0.6) {
      abstractName = 'Восходящая чаша-спираль';
      shapeSummary = `Спираль с глубоким нижним прогибом и выходом вверх (+${pitch.toFixed(1)}°, 2R/H = ${ar.toFixed(2)}).`;
    } else if (lateVol >= 21) {
      abstractName = 'Раскрученная пружина вверх';
      shapeSummary = `Плавный подъём витков (+${pitch.toFixed(1)}°) с расширением массы к финальной четверти (${lateVol.toFixed(0)}%).`;
    } else {
      abstractName = 'Ступенчатый виток вверх';
      shapeSummary = `Сбалансированный восходящий барабан (2R/H = ${ar.toFixed(2)}, шаг +${pitch.toFixed(1)}°).`;
    }
  } else if (pitch <= -6.5) {
    family = 'Нисходящие каскады';
    if (upperExc >= 0.16 && netRatio < 0.6) {
      abstractName = 'Арка падения';
      shapeSummary = `Высокая верхняя дуга над стартом с последующим спуском витка (${pitch.toFixed(1)}°, 2R/H = ${ar.toFixed(2)}).`;
    } else if (lateVol >= 21) {
      abstractName = 'Воронка сжатия вниз';
      shapeSummary = `Нисходящий барабан (${pitch.toFixed(1)}°) со сгущением объёма у нижнего выхода (${lateVol.toFixed(0)}%).`;
    } else {
      abstractName = 'Нисходящий каскад';
      shapeSummary = `Ровная нисходящая спираль (2R/H = ${ar.toFixed(2)}, шаг ${pitch.toFixed(1)}°).`;
    }
  } else if (upperExc > lowerExc * 1.45 && upperExc >= 0.18) {
    family = 'Асимметричные купола и чаши';
    abstractName = 'Купол с короной';
    shapeSummary = `Компактный барабан (2R/H = ${ar.toFixed(2)}, шаг ${pitch.toFixed(1)}°) с высоким купольным выступом сверху.`;
  } else if (lowerExc > upperExc * 1.45 && lowerExc >= 0.18) {
    family = 'Асимметричные купола и чаши';
    abstractName = 'Перевёрнутая чаша';
    shapeSummary = `Компактный барабан (2R/H = ${ar.toFixed(2)}, шаг ${pitch.toFixed(1)}°) с глубокой нижней петлёй под основанием.`;
  } else if (ar >= 2.4) {
    family = 'Сжатые диски и торы';
    abstractName = 'Плоское кольцо дрейфа';
    shapeSummary = `Широкий низкий цилиндр (2R/H = ${ar.toFixed(2)}) с мягким боковым перекосом витков (${pitch.toFixed(1)}°).`;
  } else {
    family = 'Сбалансированные веретёна';
    abstractName = 'Веретено колебаний';
    shapeSummary = `Симметричный цилиндр равновесия (2R/H = ${ar.toFixed(2)}, шаг ${pitch.toFixed(1)}°) с двусторонними волнами вокруг центра масс.`;
  }

  return {
    abstractName,
    family,
    aspectRatio: Number(ar.toFixed(2)),
    helixPitchDeg: Number(pitch.toFixed(1)),
    closeLocationValue: Number(clv.toFixed(2)),
    netRatio: Number(netRatio.toFixed(2)),
    shapeSummary,
  };
}

export function analyzeComexDayCylinder(
  date: string,
  candles: ComexCandle[],
  granularity: '10m' | '1h',
  nextDayInfo?: {
    direction: NextDayDirection | null;
    changePct: number | null;
    nextDate: string | null;
  },
): CylinderFigureCatalogRow {
  const session = comexCandlesToCylinderSession(date, candles, granularity);
  const metrics = computeCylindricalMetrics(session, DEFAULT_COMEX_CYLINDER_CONFIG);
  const diagnostics = computeCylindricalDiagnostics(session, metrics, 1.0, 1.0);
  const classified = classifyCylinderFigure(session, metrics, diagnostics);

  return {
    date,
    abstractName: classified.abstractName,
    nextDayDirection: nextDayInfo?.direction ?? null,
    nextDayChangePct: nextDayInfo?.changePct ?? null,
    nextDayDate: nextDayInfo?.nextDate ?? null,
    family: classified.family,
    granularity,
    candleCount: candles.length,
    aspectRatio: classified.aspectRatio,
    helixPitchDeg: classified.helixPitchDeg,
    closeLocationValue: classified.closeLocationValue,
    netRatio: classified.netRatio,
    shapeSummary: classified.shapeSummary,
  };
}
