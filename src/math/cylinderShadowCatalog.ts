import type {
  ComexCandle,
  CylinderShadowCatalogRow,
  NextDayDirection,
} from '../types/comexGold.ts';

export interface ShadowProfileClassification {
  shadowName: string;
  shadowFamily: string;
  upperCapShadowPct: number;
  lowerCapShadowPct: number;
  wickAsymmetry: number;
  wickToBodyRatio: number;
  shadowSummary: string;
}

/**
 * Analyzes both macro 3D cap-protruding shadows (above/below Start–End cylinder caps)
 * and micro helical candle wick asymmetry across a COMEX Gold day.
 * Maximally similar 3D shadow structures receive the exact same abstract name.
 */
export function classifyCylinderShadows(candles: ComexCandle[]): ShadowProfileClassification {
  if (candles.length === 0) {
    return {
      shadowName: 'Равновесная теневая кромка',
      shadowFamily: 'Сбалансированные тени',
      upperCapShadowPct: 0,
      lowerCapShadowPct: 0,
      wickAsymmetry: 0,
      wickToBodyRatio: 0,
      shadowSummary: 'Недостаточно свечей для расчёта теней вокруг 3D цилиндра.',
    };
  }

  const startPrice = candles[0].open;
  const endPrice = candles[candles.length - 1].close;
  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  let sumUpperWick = 0;
  let sumLowerWick = 0;
  let sumBody = 0;

  for (const c of candles) {
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
    sumUpperWick += Math.max(0, c.high - Math.max(c.open, c.close));
    sumLowerWick += Math.max(0, Math.min(c.open, c.close) - c.low);
    sumBody += Math.abs(c.close - c.open);
  }

  const span = Math.max(0.01, maxPrice - minPrice);
  const capTop = Math.max(startPrice, endPrice);
  const capBot = Math.min(startPrice, endPrice);

  const upperCapShadowPct = ((maxPrice - capTop) / span) * 100;
  const lowerCapShadowPct = ((capBot - minPrice) / span) * 100;
  const wickTotal = Math.max(0.01, sumUpperWick + sumLowerWick);
  const wickAsymmetry = (sumLowerWick - sumUpperWick) / wickTotal;
  const wickToBodyRatio = wickTotal / Math.max(0.01, sumBody);

  let shadowName: string;
  let shadowFamily: string;
  let shadowSummary: string;

  if (upperCapShadowPct <= 11 && lowerCapShadowPct <= 11) {
    shadowFamily = 'Гладкий контур';
    shadowName = 'Гладкий бесшлейфовый ствол';
    shadowSummary = `Тени почти не выходят за торцы Start–End (верх ${upperCapShadowPct.toFixed(0)}%, низ ${lowerCapShadowPct.toFixed(0)}%) — ценовой ход упакован внутрь корпуса цилиндра.`;
  } else if (upperCapShadowPct >= 25 && lowerCapShadowPct >= 25) {
    shadowFamily = 'Двусторонние ореолы';
    if (wickToBodyRatio >= 1.25) {
      shadowName = 'Шипастый двусторонний ореол';
      shadowSummary = `Крупные выступы теней над и под торцами (${upperCapShadowPct.toFixed(0)}% / ${lowerCapShadowPct.toFixed(0)}%) с высокой плотностью фитилей (${wickToBodyRatio.toFixed(2)}× от тел).`;
    } else {
      shadowName = 'Широкая теневая корона';
      shadowSummary = `Симметричный разлёт верхних и нижних теней за пределы торцов барабана (${upperCapShadowPct.toFixed(0)}% сверху, ${lowerCapShadowPct.toFixed(0)}% снизу).`;
    }
  } else if (
    upperCapShadowPct - lowerCapShadowPct >= 14 ||
    (upperCapShadowPct >= 24 && wickAsymmetry <= -0.04)
  ) {
    shadowFamily = 'Верхнее теневое давление';
    if (upperCapShadowPct >= 44) {
      shadowName = 'Высокий верхний шлейф';
      shadowSummary = `Доминирующий верхний выброс (${upperCapShadowPct.toFixed(0)}% размаха) возвышается над верхним торцом 3D цилиндра.`;
    } else if (wickAsymmetry <= -0.1) {
      shadowName = 'Потолок верхних отказов';
      shadowSummary = `По всей спирали преобладают верхние тени отторжения (асимметрия ${wickAsymmetry.toFixed(2)}, верхний выход ${upperCapShadowPct.toFixed(0)}%).`;
    } else {
      shadowName = 'Верхний теневой гребень';
      shadowSummary = `Умеренный перевес верхней тени над корпусом (${upperCapShadowPct.toFixed(0)}% против ${lowerCapShadowPct.toFixed(0)}% снизу).`;
    }
  } else if (
    lowerCapShadowPct - upperCapShadowPct >= 14 ||
    (lowerCapShadowPct >= 24 && wickAsymmetry >= 0.04)
  ) {
    shadowFamily = 'Нижняя теневая опора';
    if (lowerCapShadowPct >= 44) {
      shadowName = 'Глубокий нижний корень';
      shadowSummary = `Глубокая нижняя тень (${lowerCapShadowPct.toFixed(0)}% размаха) опускается под основание 3D цилиндра с возвратом цены внутрь торца.`;
    } else if (wickAsymmetry >= 0.12) {
      shadowName = 'Опорная подушка выкупа';
      shadowSummary = `Вдоль витков преобладают нижние фитили выкупа (асимметрия +${wickAsymmetry.toFixed(2)}, нижний шлейф ${lowerCapShadowPct.toFixed(0)}%).`;
    } else {
      shadowName = 'Нижний теневой киль';
      shadowSummary = `Устойчивый нижний выступ под основанием цилиндра (${lowerCapShadowPct.toFixed(0)}% против ${upperCapShadowPct.toFixed(0)}% сверху).`;
    }
  } else if (wickToBodyRatio >= 1.22) {
    shadowFamily = 'Турбулентная поверхность';
    shadowName = 'Иглистый теневой контур';
    shadowSummary = `Плотная бахрома из верхних и нижних фитилей по всей поверхности спирали (${wickToBodyRatio.toFixed(2)}× к телам свечей).`;
  } else if (wickAsymmetry >= 0.09) {
    shadowFamily = 'Нижняя теневая опора';
    shadowName = 'Скрытый нижний подпор';
    shadowSummary = `При компактных торцах внутри цилиндра преобладают нижние фитили поддержки (+${wickAsymmetry.toFixed(2)}).`;
  } else if (wickAsymmetry <= -0.07) {
    shadowFamily = 'Верхнее теневое давление';
    shadowName = 'Скрытый верхний навес';
    shadowSummary = `Внутри границ цилиндра заметно давление верхних фитилей (${wickAsymmetry.toFixed(2)}) без глубокого нижнего выхода.`;
  } else {
    shadowFamily = 'Сбалансированные тени';
    shadowName = 'Равновесная теневая кромка';
    shadowSummary = `Умеренные и симметричные тени сверху и снизу (${upperCapShadowPct.toFixed(0)}% / ${lowerCapShadowPct.toFixed(0)}%) без перекоса фитилей.`;
  }

  return {
    shadowName,
    shadowFamily,
    upperCapShadowPct: Number(upperCapShadowPct.toFixed(1)),
    lowerCapShadowPct: Number(lowerCapShadowPct.toFixed(1)),
    wickAsymmetry: Number(wickAsymmetry.toFixed(2)),
    wickToBodyRatio: Number(wickToBodyRatio.toFixed(2)),
    shadowSummary,
  };
}

export function analyzeComexDayShadows(
  date: string,
  candles: ComexCandle[],
  granularity: '10m' | '1h',
  nextDayInfo?: {
    direction: NextDayDirection | null;
    changePct: number | null;
    nextDate: string | null;
  },
): CylinderShadowCatalogRow {
  const classified = classifyCylinderShadows(candles);

  return {
    date,
    shadowName: classified.shadowName,
    shadowFamily: classified.shadowFamily,
    nextDayDirection: nextDayInfo?.direction ?? null,
    nextDayChangePct: nextDayInfo?.changePct ?? null,
    nextDayDate: nextDayInfo?.nextDate ?? null,
    granularity,
    candleCount: candles.length,
    upperCapShadowPct: classified.upperCapShadowPct,
    lowerCapShadowPct: classified.lowerCapShadowPct,
    wickAsymmetry: classified.wickAsymmetry,
    wickToBodyRatio: classified.wickToBodyRatio,
    shadowSummary: classified.shadowSummary,
  };
}
