import React from 'react';
import {
  ArrowRight,
  ClipboardCheck,
  Plus,
  QrCode,
  ScanLine,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Equipment,
  EquipmentCategory,
  GlobalEquipmentModel,
  MaintenanceLog,
  StationSettings,
  StatusFilter,
  User,
} from '../types';
import {
  formatCzechDate,
  formatRelativeDue,
  getStatusLabel,
  getStatusTextClass,
} from '../utils';

export interface InventoryStats {
  total: number;
  overdue: number;
  needsCheck: number;
  needsRepair: number;
  outOfService: number;
  good: number;
  readyRate: number;
}

interface DashboardViewProps {
  user: User;
  stationSettings: StationSettings;
  isAdmin: boolean;
  canEditEquipment: boolean;
  stats: InventoryStats;
  modelsCount: number;
  pendingReviewModels: GlobalEquipmentModel[];
  attentionItems: Equipment[];
  recentLogs: MaintenanceLog[];
  categoryMap: Record<string, EquipmentCategory>;
  equipmentMap: Record<string, Equipment>;
  onOpenQuickCheck: () => void;
  onOpenScanner: () => void;
  onOpenAdd: () => void;
  onOpenQrLabels: () => void;
  onOpenModelInCatalog: (modelId: string) => void;
  onJumpToInventory: (filter: StatusFilter) => void;
  onOpenDetail: (item: Equipment) => void;
  onOpenQrModal: (item: Equipment) => void;
  onOpenCheck: (item: Equipment) => void;
  onOpenAllHistory: () => void;
}

const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  stationSettings,
  isAdmin,
  canEditEquipment,
  stats,
  modelsCount,
  pendingReviewModels,
  attentionItems,
  recentLogs,
  categoryMap,
  equipmentMap,
  onOpenQuickCheck,
  onOpenScanner,
  onOpenAdd,
  onOpenQrLabels,
  onOpenModelInCatalog,
  onJumpToInventory,
  onOpenDetail,
  onOpenQrModal,
  onOpenCheck,
  onOpenAllHistory,
}) => {
  return (
    <div className="space-y-7">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-balance text-slate-900">
          {stationSettings.stationName || user.stationName}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Přehled provozuschopnosti a termínů pravidelných kontrol
        </p>
      </div>

      {/* Quick Actions Bar */}
      <section
        aria-label="Rychlé akce"
        className={`grid grid-cols-2 gap-3 ${canEditEquipment ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}
      >
        <button
          type="button"
          onClick={onOpenQuickCheck}
          className="flex min-h-[64px] items-center gap-3 rounded-2xl bg-red-600 px-4 py-3.5 text-left text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15">
            <ClipboardCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">Přidat novou kontrolu</div>
            <div className="hidden truncate text-xs text-red-100 sm:block">
              Vybrat kus a zapsat revizi
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenScanner}
          className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-left text-slate-900 transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-50 text-red-600">
            <ScanLine className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">Skenovat QR</div>
            <div className="hidden truncate text-xs text-slate-500 sm:block">
              Fotoaparát nebo ruční ID
            </div>
          </div>
        </button>

        {canEditEquipment && (
          <button
            type="button"
            onClick={onOpenAdd}
            className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-left text-slate-900 transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
              <Plus className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">Přidat vybavení</div>
              <div className="hidden truncate text-xs text-slate-500 sm:block">
                Nový kus do inventáře
              </div>
            </div>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenQrLabels}
          className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 text-left text-slate-900 transition-colors hover:border-slate-300 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
            <QrCode className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold">QR štítky k tisku</div>
            <div className="hidden truncate text-xs text-slate-500 sm:block">
              Tiskový arch pro techniku
            </div>
          </div>
        </button>
      </section>

      {/* Admin notice for newly created global models awaiting exact periodical checks */}
      {isAdmin && pendingReviewModels.length > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 px-5 py-4 sm:flex-row sm:items-center">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-amber-950">
              Nové globální modely čekají na přesné nastavení kontrol ({pendingReviewModels.length})
            </div>
            <p className="mt-0.5 truncate text-xs text-amber-800">
              {pendingReviewModels.map((m) => m.name).join(', ')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenModelInCatalog(pendingReviewModels[0].id)}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 self-start whitespace-nowrap rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 sm:self-auto"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Nastavit kontroly</span>
          </button>
        </div>
      )}

      {/* 4-column KPI strip */}
      <section
        aria-label="Souhrnné statistiky"
        className="grid grid-cols-2 divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0"
      >
        <button
          type="button"
          onClick={() => onJumpToInventory('All')}
          className="p-5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-red-600"
        >
          <div className="text-xs font-medium text-slate-500">Celkem položek</div>
          <div className="mt-2 font-mono text-3xl font-bold tracking-tight text-slate-900 tabular-nums">
            {stats.total}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {modelsCount} modelů v katalogu
          </div>
        </button>

        <button
          type="button"
          onClick={() => onJumpToInventory('Overdue')}
          className="border-l border-slate-200 p-5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-red-600 sm:border-l-0"
        >
          <div className="text-xs font-medium text-slate-500">Po termínu</div>
          <div
            className={`mt-2 font-mono text-3xl font-bold tracking-tight tabular-nums ${
              stats.overdue > 0 ? 'text-red-600' : 'text-slate-900'
            }`}
          >
            {stats.overdue}
          </div>
          <div className="mt-1 text-xs text-slate-500">Okamžitá revize</div>
        </button>

        <button
          type="button"
          onClick={() =>
            onJumpToInventory(stats.needsRepair > 0 ? 'Needs Repair' : 'Needs Check')
          }
          className="p-5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-red-600"
        >
          <div className="text-xs font-medium text-slate-500">Ke kontrole a opravě</div>
          <div
            className={`mt-2 font-mono text-3xl font-bold tracking-tight tabular-nums ${
              stats.needsCheck + stats.needsRepair > 0 ? 'text-amber-600' : 'text-slate-900'
            }`}
          >
            {stats.needsCheck + stats.needsRepair}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.needsCheck} kontrol · {stats.needsRepair} oprav
          </div>
        </button>

        <button
          type="button"
          onClick={() => onJumpToInventory('Good')}
          className="border-l border-slate-200 p-5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-red-600 sm:border-l-0"
        >
          <div className="text-xs font-medium text-slate-500">Akceschopnost</div>
          <div className="mt-2 font-mono text-3xl font-bold tracking-tight text-emerald-700 tabular-nums">
            {stats.readyRate}%
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {stats.good} v pořádku · {stats.outOfService} mimo provoz
          </div>
        </button>
      </section>

      {/* Two-column operational workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Priority attention queue */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Vyžaduje pozornost</h2>
              <p className="text-xs text-slate-500">
                Seřazeno podle naléhavosti a nejbližšího termínu kontroly
              </p>
            </div>
            <button
              type="button"
              onClick={() => onJumpToInventory('All')}
              className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-red-600 hover:text-red-700"
            >
              <span>Celý inventář</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {attentionItems.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-900">Veškeré vybavení je v pořádku</p>
              <p className="mt-1 text-xs text-slate-500">
                Aktuálně není žádná položka po termínu ani nevyžaduje opravu.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {attentionItems.slice(0, 6).map((item) => {
                const cat = categoryMap[item.categoryId];
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between gap-3 px-6 py-4 transition-colors hover:bg-slate-50/70 sm:flex-row sm:items-center"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenDetail(item)}
                      className="group min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-mono font-semibold text-slate-700 tabular-nums transition-colors group-hover:text-red-600">
                          {item.id}
                        </span>
                        {item.inventoryNumber && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-mono text-slate-600">
                              ev.č. {item.inventoryNumber}
                            </span>
                          </>
                        )}
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className={`font-semibold ${getStatusTextClass(item.status)}`}>
                          {getStatusLabel(item.status)}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-slate-500 tabular-nums">
                          {formatRelativeDue(item.nextCheckDate)}
                        </span>
                      </div>
                      <div className="mt-1 truncate text-sm font-semibold text-slate-900 transition-colors group-hover:text-red-600">
                        {item.name}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-slate-500">
                        {item.location} · {cat?.name ?? 'Ostatní'}
                        {item.serialNumber ? ` · Výr. č.: ${item.serialNumber}` : ''}
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenQrModal(item)}
                        title="QR štítek"
                        aria-label={`QR štítek pro ${item.name}`}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                      >
                        <QrCode className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenCheck(item)}
                        className="min-h-[36px] whitespace-nowrap rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                      >
                        Kontrola
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Recent inspection feed */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Poslední kontroly</h2>
              <p className="text-xs text-slate-500">Nedávno zapsané revize jednotky</p>
            </div>
            <button
              type="button"
              onClick={onOpenAllHistory}
              className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-red-600 hover:text-red-700"
            >
              <span>Celý protokol</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {recentLogs.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">
              Zatím nebyly provedeny žádné kontroly.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recentLogs.slice(0, 5).map((log) => {
                const eq = equipmentMap[log.equipmentId];
                const body = (
                  <>
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={`truncate text-sm font-semibold text-slate-900 ${
                          eq ? 'transition-colors group-hover:text-red-600' : ''
                        }`}
                      >
                        {eq?.name ?? log.equipmentName ?? log.equipmentId}
                      </span>
                      <span
                        className={`shrink-0 whitespace-nowrap text-xs font-semibold ${getStatusTextClass(log.statusAfter)}`}
                      >
                        {getStatusLabel(log.statusAfter)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                      <span>{log.performedBy}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {formatCzechDate(log.checkDate, 'd. M. yyyy')}
                      </span>
                    </div>
                    {log.notes && (
                      <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
                        {log.notes}
                      </p>
                    )}
                  </>
                );

                return eq ? (
                  <button
                    key={log.id}
                    type="button"
                    onClick={() => onOpenDetail(eq)}
                    className="group block w-full px-6 py-4 text-left transition-colors hover:bg-slate-50/70 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-red-600"
                  >
                    {body}
                  </button>
                ) : (
                  <div key={log.id} className="px-6 py-4">
                    {body}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default DashboardView;
