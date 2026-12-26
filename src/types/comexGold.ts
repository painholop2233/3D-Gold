export interface ComexCandle {
  /** Unix timestamp in seconds (start of interval) */
  timestamp: number;
  /** Exchange local date YYYY-MM-DD in America/New_York */
  date: string;
  /** Exchange local time HH:MM in America/New_York (or date for daily bars) */
  timeLabel: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ComexQuote {
  symbol: string;
  shortName: string;
  exchangeName: string;
  currency: string;
  timezone: string;
  regularMarketPrice: number;
  previousClose: number;
  change: number;
  changePercent: number;
  dayHigh: number;
  dayLow: number;
  dayVolume: number;
  marketTime: number;
  fetchedAt: number;
}

export interface ComexYtdResponse {
  quote: ComexQuote;
  dailyCandles: ComexCandle[];
  tenMinAvailableDates: string[];
  yearStartDate: string;
  latestDate: string;
}

export interface ComexDayResponse {
  date: string;
  granularity: '10m' | '1h';
  candles: ComexCandle[];
  quote: ComexQuote;
  tenMinMinDate: string | null;
}

export interface ComexStreamPayload {
  quote: ComexQuote;
  latestDailyCandle: ComexCandle | null;
  todayDate: string;
  todayTenMinCandles: ComexCandle[];
  updateIntervalSec: number;
  serverTime: number;
}

export type NextDayDirection = 'рост' | 'падение' | 'флет';

export interface CylinderFigureCatalogRow {
  date: string;
  abstractName: string;
  nextDayDirection: NextDayDirection | null;
  nextDayChangePct: number | null;
  nextDayDate: string | null;
  family: string;
  granularity: '10m' | '1h';
  candleCount: number;
  aspectRatio: number;
  helixPitchDeg: number;
  closeLocationValue: number;
  netRatio: number;
  shapeSummary: string;
}

export interface ComexCylinderCatalogResponse {
  rows: CylinderFigureCatalogRow[];
  uniqueShapes: number;
  totalDays: number;
  generatedAt: number;
}

export interface CylinderShadowCatalogRow {
  date: string;
  shadowName: string;
  shadowFamily: string;
  nextDayDirection: NextDayDirection | null;
  nextDayChangePct: number | null;
  nextDayDate: string | null;
  granularity: '10m' | '1h';
  candleCount: number;
  upperCapShadowPct: number;
  lowerCapShadowPct: number;
  wickAsymmetry: number;
  wickToBodyRatio: number;
  shadowSummary: string;
}

export interface ComexShadowCatalogResponse {
  rows: CylinderShadowCatalogRow[];
  uniqueProfiles: number;
  totalDays: number;
  generatedAt: number;
}


