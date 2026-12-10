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
