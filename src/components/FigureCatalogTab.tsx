import { useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Box,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  Search,
} from 'lucide-react';
import type {
  ComexCylinderCatalogResponse,
  CylinderFigureCatalogRow,
  NextDayDirection,
} from '../types/comexGold';
import { downloadXlsxWorkbook } from '../utils/xlsxExport';

interface FigureCatalogTabProps {
  catalog: ComexCylinderCatalogResponse | null;
  loading: boolean;
  error: string | null;
  selectedDate: string;
  onRetry: () => void;
  onOpenIn3D: (date: string) => void;
}

type SortField = 'date' | 'name' | 'direction';
type SortDir = 'asc' | 'desc';
type DirectionFilter = 'all' | NextDayDirection;

function directionLabel(dir: NextDayDirection | null): string {
  return dir ?? '—';
}

function directionColorClass(dir: NextDayDirection | null): string {
  if (dir === 'рост') return 'text-emerald-400';
  if (dir === 'падение') return 'text-rose-400';
  if (dir === 'флет') return 'text-slate-300';
  return 'text-slate-500';
}

export function FigureCatalogTab({
  catalog,
  loading,
  error,
  selectedDate,
  onRetry,
  onOpenIn3D,
}: FigureCatalogTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [nameFilter, setNameFilter] = useState<string>('all');
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>('all');
  const [sortField, setSortField] = useState<SortField>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [focusedDate, setFocusedDate] = useState<string>(selectedDate);
  const [copiedTsv, setCopiedTsv] = useState<boolean>(false);

  const rows = catalog?.rows ?? [];

  const archetypeCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rows) {
      map.set(r.abstractName, (map.get(r.abstractName) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [rows]);

  const directionCounts = useMemo(() => {
    const counts = { рост: 0, падение: 0, флет: 0 };
    for (const r of rows) {
      if (r.nextDayDirection) counts[r.nextDayDirection] += 1;
    }
    return counts;
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = rows.filter((r) => {
      if (nameFilter !== 'all' && r.abstractName !== nameFilter) return false;
      if (directionFilter !== 'all' && r.nextDayDirection !== directionFilter) return false;
      if (q) {
        return (
          r.date.toLowerCase().includes(q) ||
          r.abstractName.toLowerCase().includes(q) ||
          (r.nextDayDirection ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    return list.slice().sort((a, b) => {
      let cmp = 0;
      if (sortField === 'date') {
        cmp = a.date.localeCompare(b.date);
      } else if (sortField === 'name') {
        cmp = a.abstractName.localeCompare(b.abstractName, 'ru');
      } else {
        cmp = directionLabel(a.nextDayDirection).localeCompare(
          directionLabel(b.nextDayDirection),
          'ru',
        );
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [rows, searchQuery, nameFilter, directionFilter, sortField, sortDir]);

  const activeRow: CylinderFigureCatalogRow | null = useMemo(() => {
    if (filteredRows.length === 0) return null;
    return (
      filteredRows.find((r) => r.date === focusedDate) ??
      filteredRows.find((r) => r.date === selectedDate) ??
      filteredRows[0]
    );
  }, [filteredRows, focusedDate, selectedDate]);

  const matchingRows = useMemo(() => {
    if (!activeRow) return [];
    return rows.filter(
      (r) => r.abstractName === activeRow.abstractName && r.date !== activeRow.date,
    );
  }, [rows, activeRow]);

  const matchingStats = useMemo(() => {
    if (!activeRow) return { рост: 0, падение: 0, флет: 0 };
    const stats = { рост: 0, падение: 0, флет: 0 };
    for (const r of rows) {
      if (r.abstractName === activeRow.abstractName && r.nextDayDirection) {
        stats[r.nextDayDirection] += 1;
      }
    }
    return stats;
  }, [rows, activeRow]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'date' ? 'desc' : 'asc');
    }
  };

  const handleDownloadCsv = () => {
    const header = 'Дата,Название,Направление движения цены в следующий день\n';
    const body = filteredRows
      .map(
        (r) =>
          `${r.date},"${r.abstractName.replace(/"/g, '""')}",${directionLabel(r.nextDayDirection)}`,
      )
      .join('\n');
    const blob = new Blob(['\uFEFF' + header + body], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'comex-gold-3d-figures.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadGoogleSheetsXlsx = () => {
    downloadXlsxWorkbook('comex-gold-3d-figures.xlsx', {
      sheetName: '3D Фигуры COMEX Gold',
      headers: [
        'Дата',
        'Название',
        'Направление движения цены в следующий день',
      ],
      rows: filteredRows.map((r) => [
        r.date,
        r.abstractName,
        directionLabel(r.nextDayDirection),
      ]),
      colWidths: [16, 32, 42],
    });
  };

  const handleCopyForGoogleSheets = async () => {
    const header = 'Дата\tНазвание\tНаправление движения цены в следующий день';
    const lines = filteredRows.map(
      (r) => `${r.date}\t${r.abstractName}\t${directionLabel(r.nextDayDirection)}`,
    );
    try {
      await navigator.clipboard.writeText([header, ...lines].join('\n'));
      setCopiedTsv(true);
      window.setTimeout(() => setCopiedTsv(false), 1800);
    } catch {
      // Fallback: trigger TSV download if clipboard API is restricted
      const blob = new Blob(['\uFEFF' + [header, ...lines].join('\n')], {
        type: 'text/tab-separated-values;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'comex-gold-3d-figures.tsv';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#070a0f]">
      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#0b0f17] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <h2 className="font-display text-sm font-semibold text-white whitespace-nowrap">
            Каталог 3D фигур COMEX Gold
          </h2>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="font-mono-tabular text-slate-400">
            {rows.length} дней YTD
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span className="font-mono-tabular text-slate-400">
            {catalog?.uniqueShapes ?? 0} абстрактных форм
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по дате или названию"
              aria-label="Поиск по дате или названию"
              className="w-52 rounded-lg border border-slate-800 bg-[#070a0f] py-1.5 pr-3 pl-8 text-xs text-slate-200 placeholder:text-slate-500 focus:border-amber-500/60 focus:outline-none"
            />
          </div>

          <select
            value={nameFilter}
            onChange={(e) => setNameFilter(e.target.value)}
            aria-label="Фильтр по названию 3D фигуры"
            className="rounded-lg border border-slate-800 bg-[#070a0f] px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-500/60 focus:outline-none"
          >
            <option value="all">Все фигуры ({rows.length})</option>
            {archetypeCounts.map(([name, count]) => (
              <option key={name} value={name}>
                {name} ({count})
              </option>
            ))}
          </select>

          <select
            value={directionFilter}
            onChange={(e) => setDirectionFilter(e.target.value as DirectionFilter)}
            aria-label="Фильтр по направлению на следующий день"
            className="rounded-lg border border-slate-800 bg-[#070a0f] px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-500/60 focus:outline-none"
          >
            <option value="all">След. день: все</option>
            <option value="рост">рост ({directionCounts.рост})</option>
            <option value="падение">падение ({directionCounts.падение})</option>
            <option value="флет">флет ({directionCounts.флет})</option>
          </select>

          <button
            type="button"
            onClick={handleDownloadGoogleSheetsXlsx}
            disabled={filteredRows.length === 0}
            title="Скачать книгу .xlsx для загрузки в Google Таблицы (Файл → Импортировать)"
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Google Таблицы (.xlsx)</span>
          </button>

          <button
            type="button"
            onClick={handleCopyForGoogleSheets}
            disabled={filteredRows.length === 0}
            title="Скопировать таблицу для быстрой вставки в Google Таблицы (Ctrl+V)"
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#070a0f] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {copiedTsv ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{copiedTsv ? 'Скопировано' : 'Копировать'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadCsv}
            disabled={filteredRows.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#070a0f] px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:text-white disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>CSV</span>
          </button>
        </div>
      </div>

      {/* Main Split: 3-Column Data Table + Selected Geometry Summary */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Table Viewport */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {loading && rows.length === 0 ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="h-9 rounded bg-slate-800/40" />
              ))}
            </div>
          ) : error && rows.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm text-rose-300">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="rounded-lg border border-slate-700 bg-[#0b0f17] px-4 py-2 text-xs font-medium text-slate-200 hover:text-white"
              >
                Повторить анализ
              </button>
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm text-slate-400">
                Нет фигур, соответствующих текущему фильтру.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setNameFilter('all');
                  setDirectionFilter('all');
                }}
                className="rounded-lg border border-slate-700 bg-[#0b0f17] px-4 py-2 text-xs font-medium text-slate-200 hover:text-white"
              >
                Сбросить фильтр
              </button>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              <table className="w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 border-b border-slate-800 bg-[#0b0f17] text-xs font-medium text-slate-400">
                  <tr>
                    <th className="w-40 px-5 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('date')}
                        className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors"
                      >
                        <span>Дата</span>
                        <ArrowUpDown className="h-3 w-3 text-slate-500" />
                      </button>
                    </th>
                    <th className="px-5 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors"
                      >
                        <span>Название</span>
                        <ArrowUpDown className="h-3 w-3 text-slate-500" />
                      </button>
                    </th>
                    <th className="w-64 px-5 py-2.5">
                      <button
                        type="button"
                        onClick={() => toggleSort('direction')}
                        className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors whitespace-nowrap"
                      >
                        <span>Направление на след. день</span>
                        <ArrowUpDown className="h-3 w-3 text-slate-500" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 text-sm">
                  {filteredRows.map((row) => {
                    const isActive = activeRow?.date === row.date;
                    return (
                      <tr
                        key={row.date}
                        onClick={() => setFocusedDate(row.date)}
                        onDoubleClick={() => onOpenIn3D(row.date)}
                        className={`cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-amber-500/12 text-white'
                            : 'text-slate-200 hover:bg-slate-800/40'
                        }`}
                      >
                        <td
                          className={`px-5 py-2.5 font-mono-tabular text-xs ${
                            isActive ? 'font-semibold text-amber-300' : 'text-slate-300'
                          }`}
                        >
                          {row.date}
                        </td>
                        <td className="px-5 py-2.5 text-sm font-medium text-slate-100">
                          {row.abstractName}
                        </td>
                        <td
                          className={`px-5 py-2.5 text-xs font-medium ${directionColorClass(
                            row.nextDayDirection,
                          )}`}
                        >
                          {directionLabel(row.nextDayDirection)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {activeRow && (
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-800 bg-[#0b0f17] px-4 py-2 lg:hidden">
              <div className="min-w-0 text-xs">
                <div className="flex items-center gap-2 font-mono-tabular">
                  <span className="text-amber-300">{activeRow.date}</span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className={directionColorClass(activeRow.nextDayDirection)}>
                    {directionLabel(activeRow.nextDayDirection)}
                  </span>
                </div>
                <div className="truncate font-medium text-slate-200">{activeRow.abstractName}</div>
              </div>
              <button
                type="button"
                onClick={() => onOpenIn3D(activeRow.date)}
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
              >
                <Box className="h-3.5 w-3.5" />
                <span>В 3D</span>
              </button>
            </div>
          )}
        </div>

        {/* Right Structural Inspector Pane */}
        {activeRow && (
          <aside className="hidden w-88 shrink-0 flex-col justify-between border-l border-slate-800 bg-[#0a0e16] p-5 lg:flex overflow-y-auto">
            <div className="space-y-5">
              <div>
                <div className="flex items-center gap-2 text-xs font-mono-tabular text-slate-400">
                  <span>{activeRow.date}</span>
                  <span aria-hidden="true">·</span>
                  <span>{activeRow.granularity} ({activeRow.candleCount} свечей)</span>
                </div>
                <h3 className="mt-1.5 font-display text-lg font-semibold text-white">
                  {activeRow.abstractName}
                </h3>
                <p className="mt-0.5 text-xs text-amber-300/90">{activeRow.family}</p>
                <p className="mt-3 text-xs leading-relaxed text-slate-300">
                  {activeRow.shapeSummary}
                </p>
              </div>

              <div className="border-t border-slate-800 pt-4">
                <div className="text-xs font-medium text-slate-400 mb-2">
                  Следующий торговый день
                </div>
                {activeRow.nextDayDirection ? (
                  <div className="flex items-baseline justify-between text-xs">
                    <span className={`font-semibold text-sm ${directionColorClass(activeRow.nextDayDirection)}`}>
                      {activeRow.nextDayDirection}
                    </span>
                    <span className="font-mono-tabular text-slate-400">
                      {activeRow.nextDayDate} ·{' '}
                      {(activeRow.nextDayChangePct ?? 0) >= 0 ? '+' : ''}
                      {(activeRow.nextDayChangePct ?? 0).toFixed(2)}%
                    </span>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Текущая последняя сессия — следующий день ещё не закрыт.
                  </p>
                )}
              </div>

              <div className="border-t border-slate-800 pt-4">
                <div className="text-xs font-medium text-slate-400 mb-2.5">
                  Геометрия 3D цилиндра
                </div>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
                  <div>
                    <dt className="text-slate-500">Пропорция 2R/H</dt>
                    <dd className="mt-0.5 font-mono-tabular font-semibold text-slate-100">
                      {activeRow.aspectRatio.toFixed(2)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Угол витка</dt>
                    <dd
                      className={`mt-0.5 font-mono-tabular font-semibold ${
                        activeRow.helixPitchDeg >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {activeRow.helixPitchDeg >= 0 ? '+' : ''}
                      {activeRow.helixPitchDeg.toFixed(1)}°
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">CLV (торец)</dt>
                    <dd className="mt-0.5 font-mono-tabular font-semibold text-slate-100">
                      {activeRow.closeLocationValue >= 0 ? '+' : ''}
                      {activeRow.closeLocationValue.toFixed(2)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Сдвиг / размах</dt>
                    <dd className="mt-0.5 font-mono-tabular font-semibold text-slate-100">
                      {(activeRow.netRatio * 100).toFixed(0)}%
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="border-t border-slate-800 pt-4">
                <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                  <span>Дни с такой же 3D фигурой</span>
                  <span className="font-mono-tabular text-slate-500">
                    {matchingRows.length + 1} всего
                  </span>
                </div>
                <div className="mb-2.5 flex items-center gap-2 text-[11px] font-mono-tabular text-slate-400">
                  <span className="text-emerald-400">рост {matchingStats.рост}</span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-rose-400">падение {matchingStats.падение}</span>
                  <span aria-hidden="true" className="text-slate-600">·</span>
                  <span className="text-slate-300">флет {matchingStats.флет}</span>
                </div>
                {matchingRows.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Уникальная конфигурация среди текущих сессий.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {matchingRows.slice(0, 12).map((m) => (
                      <button
                        key={m.date}
                        type="button"
                        onClick={() => setFocusedDate(m.date)}
                        className="rounded border border-slate-800 bg-[#070a0f] px-2 py-1 font-mono-tabular text-[11px] text-slate-300 transition-colors hover:border-amber-500/40 hover:text-amber-300"
                      >
                        {m.date}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="mt-6 border-t border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => onOpenIn3D(activeRow.date)}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap"
              >
                <Box className="h-3.5 w-3.5" />
                <span>Открыть {activeRow.date} в 3D</span>
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
