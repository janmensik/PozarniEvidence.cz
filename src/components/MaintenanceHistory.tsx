import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ClipboardList,
  RefreshCw,
  Search,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  CheckOutcome,
  Equipment,
  EquipmentCategory,
  GlobalEquipmentModel,
  MaintenanceLog,
} from '../types';
import { apiService } from '../services/api';
import { getErrorMessage, isAbortError } from '../lib/errors';
import { formatCzechDate, getStatusLabel, getStatusTextClass } from '../utils';

const PAGE_SIZE = 50;

interface MaintenanceHistoryProps {
  equipmentMap: Record<string, Equipment>;
  categoryMap?: Record<string, EquipmentCategory>;
  modelMap?: Record<string, GlobalEquipmentModel>;
  equipment?: Equipment | null;
  embedded?: boolean;
  onClose?: () => void;
  onSelectEquipmentCheck?: (item: Equipment) => void;
  onSelectEquipment?: (item: Equipment) => void;
}

const MaintenanceHistory: React.FC<MaintenanceHistoryProps> = ({
  equipmentMap,
  categoryMap = {},
  modelMap = {},
  equipment,
  embedded = false,
  onClose,
  onSelectEquipmentCheck,
  onSelectEquipment,
}) => {
  const [logs, setLogs] = useState<MaintenanceLog[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [outcomeFilter, setOutcomeFilter] = useState<'All' | CheckOutcome>('All');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [reloadNonce, setReloadNonce] = useState(0);

  const loadMoreAbortRef = useRef<AbortController | null>(null);

  const equipmentId = equipment?.id;

  // Fetch initial page whenever scope or server-side filters change
  useEffect(() => {
    const controller = new AbortController();
    loadMoreAbortRef.current?.abort();
    setLoading(true);
    setError(null);

    apiService
      .getLogsPage({
        equipmentId,
        statusAfter: outcomeFilter === 'All' ? undefined : outcomeFilter,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        limit: PAGE_SIZE,
        signal: controller.signal,
      })
      .then((page) => {
        if (controller.signal.aborted) return;
        setLogs(page.items);
        setTotalCount(page.totalCount);
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return;
        setError(getErrorMessage(err, 'Nepodařilo se načíst historii kontrol.'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [equipmentId, outcomeFilter, fromDate, toDate, reloadNonce]);

  const handleLoadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingMore) return;
    loadMoreAbortRef.current?.abort();
    const controller = new AbortController();
    loadMoreAbortRef.current = controller;
    setLoadingMore(true);
    setError(null);

    try {
      const page = await apiService.getLogsPage({
        equipmentId,
        statusAfter: outcomeFilter === 'All' ? undefined : outcomeFilter,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        cursor: nextCursor,
        limit: PAGE_SIZE,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setLogs((prev) => {
        const seen = new Set(prev.map((l) => l.id));
        const merged = [...prev];
        for (const item of page.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setTotalCount(page.totalCount);
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return;
      setError(getErrorMessage(err, 'Nepodařilo se načíst starší záznamy.'));
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }, [equipmentId, fromDate, hasMore, loadingMore, nextCursor, outcomeFilter, toDate]);

  useEffect(() => {
    return () => {
      loadMoreAbortRef.current?.abort();
    };
  }, []);

  const filteredLogs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((log) => {
      const item = equipmentMap[log.equipmentId];
      const model = item ? modelMap[item.modelId] : undefined;
      return (
        log.performedBy.toLowerCase().includes(q) ||
        log.notes.toLowerCase().includes(q) ||
        log.equipmentId.toLowerCase().includes(q) ||
        ((item?.name ?? log.equipmentName)?.toLowerCase().includes(q) ?? false) ||
        (item?.inventoryNumber?.toLowerCase().includes(q) ?? false) ||
        (item?.serialNumber?.toLowerCase().includes(q) ?? false) ||
        (model?.name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [logs, equipmentMap, modelMap, searchTerm]);

  const hasDateFilter = Boolean(fromDate || toDate);

  return (
    <div className="space-y-5">
      {!embedded && equipment && onClose && (
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Zpět do inventáře</span>
        </button>
      )}

      {embedded ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-600">
            {loading ? (
              'Načítání záznamů kontrol…'
            ) : hasMore ? (
              <span className="tabular-nums">
                Načteno <strong className="text-slate-900">{logs.length}</strong> z{' '}
                <strong className="text-slate-900">{totalCount}</strong> kontrol
              </span>
            ) : (
              <span className="tabular-nums">
                Celkem <strong className="text-slate-900">{totalCount}</strong>{' '}
                {totalCount === 1 ? 'záznam' : totalCount >= 2 && totalCount <= 4 ? 'záznamy' : 'záznamů'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              disabled={loading}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Obnovit</span>
            </button>
            {equipment && onSelectEquipmentCheck && (
              <button
                type="button"
                onClick={() => onSelectEquipmentCheck(equipment)}
                className="min-h-[36px] whitespace-nowrap rounded-xl bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700"
              >
                Provést novou kontrolu
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {equipment ? `Historie kontrol — ${equipment.name}` : 'Protokol kontrol jednotky'}
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              {equipment ? (
                <>
                  <span className="font-mono font-semibold text-slate-700">{equipment.id}</span>
                  {equipment.inventoryNumber ? (
                    <>
                      {' '}
                      · <span className="font-mono text-slate-700">ev.č. {equipment.inventoryNumber}</span>
                    </>
                  ) : null}
                  {equipment.serialNumber ? (
                    <>
                      {' '}
                      · <span className="font-mono text-slate-600">Výr. č.: {equipment.serialNumber}</span>
                    </>
                  ) : null}{' '}
                  · {categoryMap[equipment.categoryId]?.name ?? 'Ostatní'}
                  {modelMap[equipment.modelId] ? ` · ${modelMap[equipment.modelId].name}` : ''} ·{' '}
                  {equipment.location} ·{' '}
                  {loading ? (
                    'Načítání…'
                  ) : hasMore ? (
                    <span className="tabular-nums">
                      Načteno {logs.length} z {totalCount} záznamů
                    </span>
                  ) : (
                    <span className="tabular-nums">Celkem {totalCount} záznamů</span>
                  )}
                </>
              ) : loading ? (
                'Načítání chronologického protokolu kontrol…'
              ) : hasMore ? (
                <>
                  Chronologický přehled provedených kontrol — načteno{' '}
                  <span className="font-medium text-slate-700 tabular-nums">{logs.length}</span> z{' '}
                  <span className="font-medium text-slate-700 tabular-nums">{totalCount}</span>{' '}
                  odpovídajících záznamů.
                </>
              ) : (
                <>
                  Chronologický přehled provedených kontrol (zobrazeno všech{' '}
                  <span className="font-medium text-slate-700 tabular-nums">{totalCount}</span>{' '}
                  odpovídajících záznamů).
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Obnovit</span>
            </button>

            {equipment && onSelectEquipmentCheck && (
              <button
                type="button"
                onClick={() => onSelectEquipmentCheck(equipment)}
                className="min-h-[40px] whitespace-nowrap rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
              >
                Provést novou kontrolu
              </button>
            )}
          </div>
        </div>
      )}

      {/* Filter toolbar */}
      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                equipment
                  ? 'Hledat v načtených poznámkách nebo podle osoby...'
                  : 'Hledat v načtených záznamech (vybavení, ID, hasič)...'
              }
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-3.5 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
            {(
              [
                { value: 'All', label: 'Vše' },
                { value: 'Good', label: 'V pořádku' },
                { value: 'Needs Repair', label: 'K opravě' },
                { value: 'Out of Service', label: 'Mimo provoz' },
              ] as const
            ).map((tab) => {
              const active = outcomeFilter === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setOutcomeFilter(tab.value)}
                  className={`min-h-[34px] shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Server-side date range filters */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-500">
            <Calendar className="h-3.5 w-3.5" />
            <span>Období:</span>
          </span>
          <input
            type="date"
            aria-label="Datum od"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
          />
          <span className="text-slate-400">–</span>
          <input
            type="date"
            aria-label="Datum do"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
          />
          {hasDateFilter && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
            >
              <X className="h-3 w-3" />
              <span>Zrušit období</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-5 py-3.5 text-sm text-red-900"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Zkusit znovu</span>
          </button>
        </div>
      )}

      {/* Log entries */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
          <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-slate-200 border-t-red-600" />
          <p className="mt-3 text-sm text-slate-500">Načítání záznamů kontrol…</p>
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
          <ClipboardList className="mx-auto h-9 w-9 text-slate-300" />
          <p className="mt-3 text-sm font-medium text-slate-900">Žádné záznamy k zobrazení</p>
          <p className="mt-1 text-sm text-slate-500">
            {totalCount === 0
              ? 'Pro zvolená kritéria nebyla zaznamenána žádná kontrola.'
              : 'V aktuálně načtených záznamech se neshoduje hledaný výraz. Zkuste načíst starší záznamy nebo upravit filtr.'}
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {filteredLogs.map((log) => {
            const linkedItem = equipmentMap[log.equipmentId];
            return (
              <div key={log.id} className="p-5 transition-colors hover:bg-slate-50/70">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {formatCzechDate(log.checkDate, 'd. M. yyyy · HH:mm')}
                    </span>
                    {!equipment && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        {linkedItem && onSelectEquipment ? (
                          <button
                            type="button"
                            onClick={() => onSelectEquipment(linkedItem)}
                            className="inline-flex items-baseline gap-2 text-left hover:underline"
                          >
                            <span className="font-mono text-xs font-semibold text-slate-600">
                              {log.equipmentId}
                            </span>
                            <span className="text-sm font-semibold text-slate-900">
                              {linkedItem.name}
                            </span>
                          </button>
                        ) : (
                          <>
                            <span className="font-mono text-xs font-semibold text-slate-600">
                              {log.equipmentId}
                            </span>
                            <span className="text-sm font-semibold text-slate-900">
                              {linkedItem?.name ?? log.equipmentName}
                            </span>
                            {log.equipmentArchived && (
                              <span className="text-xs text-slate-500">(vyřazeno)</span>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </div>
                  <span
                    className={`whitespace-nowrap text-xs font-semibold ${getStatusTextClass(log.statusAfter)}`}
                  >
                    {getStatusLabel(log.statusAfter)}
                  </span>
                </div>

                <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-500">
                  <UserIcon className="h-3.5 w-3.5 text-slate-400" />
                  <span>Provedl: {log.performedBy}</span>
                </div>

                {log.completedTasks && log.completedTasks.length > 0 && (
                  <ul className="mt-3 space-y-1 text-xs text-slate-600">
                    {log.completedTasks.map((taskTitle, idx) => (
                      <li key={idx} className="flex items-start gap-1.5">
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>{taskTitle}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {log.notes && (
                  <p className="mt-2.5 text-sm leading-relaxed text-slate-700">{log.notes}</p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Footer */}
      {!loading && totalCount > 0 && (
        <div className="flex flex-col items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 text-xs text-slate-500 sm:flex-row">
          <span className="tabular-nums">
            {searchTerm.trim()
              ? `Filtrováno ${filteredLogs.length} z ${logs.length} načtených záznamů (celkem ${totalCount} na serveru).`
              : `Načteno ${logs.length} z ${totalCount} záznamů.`}
          </span>

          {hasMore && (
            <button
              type="button"
              onClick={() => void handleLoadMore()}
              disabled={loadingMore}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              {loadingMore ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  <span>Načítání starších…</span>
                </>
              ) : (
                <>
                  <ChevronDown className="h-4 w-4" />
                  <span>
                    Načíst starší záznamy (zbývá {Math.max(0, totalCount - logs.length)})
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default MaintenanceHistory;
