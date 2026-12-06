import React from 'react';
import {
  AlertCircle,
  Boxes,
  ClipboardCheck,
  Download,
  History,
  Pencil,
  Plus,
  QrCode,
  Search,
  X,
} from 'lucide-react';
import {
  CategoryFilter,
  Equipment,
  EquipmentCategory,
  GlobalEquipmentModel,
  SortOption,
  StatusFilter,
} from '../types';
import {
  formatCzechDate,
  formatIntervalDays,
  formatRelativeDue,
  getStatusLabel,
  getStatusTextClass,
} from '../utils';
import EquipmentCard from './EquipmentCard';

const STATUS_TABS: { value: StatusFilter; label: string }[] = [
  { value: 'All', label: 'Vše' },
  { value: 'Overdue', label: 'Po termínu' },
  { value: 'Needs Check', label: 'Ke kontrole' },
  { value: 'Needs Repair', label: 'K opravě' },
  { value: 'Good', label: 'V pořádku' },
  { value: 'Out of Service', label: 'Mimo provoz' },
];

interface InventoryViewProps {
  inventoryCount: number;
  filteredInventory: Equipment[];
  categories: EquipmentCategory[];
  categoryMap: Record<string, EquipmentCategory>;
  modelMap: Record<string, GlobalEquipmentModel>;
  canEditEquipment: boolean;
  searchTerm: string;
  onSearchTermChange: (value: string) => void;
  statusFilter: StatusFilter;
  onStatusFilterChange: (value: StatusFilter) => void;
  categoryFilter: CategoryFilter;
  onCategoryFilterChange: (value: CategoryFilter) => void;
  sortBy: SortOption;
  onSortByChange: (value: SortOption) => void;
  selectedIdSet: Set<string>;
  selectedInventoryItems: Equipment[];
  selectedIntervals: number[];
  canBulkCheck: boolean;
  allFilteredSelected: boolean;
  someFilteredSelected: boolean;
  onToggleSelectItem: (id: string) => void;
  onToggleSelectAllFiltered: () => void;
  onClearSelection: () => void;
  onOpenBulkCheck: () => void;
  onExportCsv: () => void;
  onOpenQrLabels: () => void;
  onOpenAdd: () => void;
  onOpenDetail: (item: Equipment) => void;
  onOpenCheck: (item: Equipment) => void;
  onOpenEdit: (item: Equipment) => void;
  onOpenHistory: (item: Equipment) => void;
  onOpenQrModal: (item: Equipment) => void;
}

const InventoryView: React.FC<InventoryViewProps> = ({
  inventoryCount,
  filteredInventory,
  categories,
  categoryMap,
  modelMap,
  canEditEquipment,
  searchTerm,
  onSearchTermChange,
  statusFilter,
  onStatusFilterChange,
  categoryFilter,
  onCategoryFilterChange,
  sortBy,
  onSortByChange,
  selectedIdSet,
  selectedInventoryItems,
  selectedIntervals,
  canBulkCheck,
  allFilteredSelected,
  someFilteredSelected,
  onToggleSelectItem,
  onToggleSelectAllFiltered,
  onClearSelection,
  onOpenBulkCheck,
  onExportCsv,
  onOpenQrLabels,
  onOpenAdd,
  onOpenDetail,
  onOpenCheck,
  onOpenEdit,
  onOpenHistory,
  onOpenQrModal,
}) => {
  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Inventář vybavení</h1>
          <p className="mt-1 text-sm text-slate-500 tabular-nums">
            Zobrazeno {filteredInventory.length} z {inventoryCount} evidovaných položek
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExportCsv}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={onOpenQrLabels}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <QrCode className="h-3.5 w-3.5" />
            <span>Tisk QR štítků</span>
          </button>
          {canEditEquipment && (
            <button
              type="button"
              onClick={onOpenAdd}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 sm:hidden"
            >
              <Plus className="h-4 w-4" />
              <span>Přidat</span>
            </button>
          )}
        </div>
      </div>

      {/* Search, Category & Sort Bar */}
      <div className="space-y-3">
        <div className="flex flex-col gap-2.5 md:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => onSearchTermChange(e.target.value)}
              placeholder="Hledat podle názvu, modelu, ID, ev.č., výr. č., umístění..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 md:flex">
            <select
              aria-label="Filtrovat podle kategorie"
              value={categoryFilter}
              onChange={(e) => onCategoryFilterChange(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-700 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            >
              <option value="All">Všechny kategorie</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Řazení inventáře"
              value={sortBy}
              onChange={(e) => onSortByChange(e.target.value as SortOption)}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-700 focus:border-red-600 focus:ring-2 focus:ring-red-600/15 focus:outline-none"
            >
              <option value="priority">Řadit: Naléhavost</option>
              <option value="nextCheck">Řadit: Termín kontroly</option>
              <option value="name">Řadit: Název A–Z</option>
              <option value="id">Řadit: ID</option>
            </select>
          </div>
        </div>

        {/* Segmented status filter bar */}
        <div className="flex items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1">
          {STATUS_TABS.map((tab) => {
            const active = statusFilter === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => onStatusFilterChange(tab.value)}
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

      {/* Contextual Bulk Action Bar (Specialist / Manager / Admin only) */}
      {canEditEquipment && selectedInventoryItems.length > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-xs sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-slate-900">
              <span className="tabular-nums">
                Vybráno {selectedInventoryItems.length}{' '}
                {selectedInventoryItems.length === 1
                  ? 'položka'
                  : selectedInventoryItems.length <= 4
                    ? 'položky'
                    : 'položek'}
              </span>
              {canBulkCheck && (
                <>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs font-medium text-emerald-700 tabular-nums">
                    Společný interval {formatIntervalDays(selectedIntervals[0])}
                  </span>
                </>
              )}
            </div>
            {!canBulkCheck && (
              <div className="mt-1 flex items-start gap-1.5 text-xs text-amber-700">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Vybrané položky mají různé intervaly (
                  {selectedIntervals.map((d) => formatIntervalDays(d)).join(', ')}) — pro hromadnou
                  kontrolu vyberte kusy se stejným intervalem.
                </span>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClearSelection}
              className="inline-flex min-h-[38px] items-center gap-1 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <X className="h-3.5 w-3.5" />
              <span>Zrušit výběr</span>
            </button>
            <button
              type="button"
              disabled={!canBulkCheck}
              onClick={onOpenBulkCheck}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-red-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
            >
              <ClipboardCheck className="h-4 w-4" />
              <span>Zaznamenat kontrolu</span>
            </button>
          </div>
        </div>
      )}

      {/* Empty state */}
      {filteredInventory.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center">
          <Boxes className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Nebylo nalezeno žádné vybavení
          </p>
          <p className="mt-1 text-sm text-slate-500">
            {inventoryCount === 0
              ? canEditEquipment
                ? 'Začněte přidáním první položky do evidence jednotky.'
                : 'Jednotka zatím nemá evidované žádné vybavení. Přidat jej může Správce, Technik nebo Admin.'
              : 'Zkuste zrušit aktivní filtry nebo upravit vyhledávací dotaz.'}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2.5">
            {(searchTerm || statusFilter !== 'All' || categoryFilter !== 'All') && (
              <button
                type="button"
                onClick={() => {
                  onSearchTermChange('');
                  onStatusFilterChange('All');
                  onCategoryFilterChange('All');
                }}
                className="min-h-[40px] whitespace-nowrap rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Zrušit filtry
              </button>
            )}
            {canEditEquipment && (
              <button
                type="button"
                onClick={onOpenAdd}
                className="min-h-[40px] whitespace-nowrap rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Přidat vybavení
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Desktop High-Density Table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    {canEditEquipment && (
                      <th className="w-11 py-3 pr-2 pl-5">
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = someFilteredSelected;
                          }}
                          onChange={onToggleSelectAllFiltered}
                          aria-label="Vybrat všechny zobrazené položky"
                          className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-red-600"
                        />
                      </th>
                    )}
                    <th className={`px-3 py-3 ${!canEditEquipment ? 'pl-5' : ''}`}>ID / ev.č.</th>
                    <th className="px-3 py-3">Vybavení a globální model</th>
                    <th className="px-3 py-3">Umístění</th>
                    <th className="px-3 py-3">Příští kontrola</th>
                    <th className="px-3 py-3">Stav</th>
                    <th className="py-3 pr-5 pl-3 text-right">Akce</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredInventory.map((item) => {
                    const cat = categoryMap[item.categoryId];
                    const model = modelMap[item.modelId];
                    const isSelected = canEditEquipment && selectedIdSet.has(item.id);
                    return (
                      <tr
                        key={item.id}
                        onClick={() => onOpenDetail(item)}
                        className={`group cursor-pointer transition-colors ${
                          isSelected ? 'bg-red-50/40' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        {canEditEquipment && (
                          <td
                            className="py-3.5 pr-2 pl-5 align-middle"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => onToggleSelectItem(item.id)}
                              aria-label={`Vybrat ${item.name}`}
                              className="h-4 w-4 cursor-pointer rounded border-slate-300 accent-red-600"
                            />
                          </td>
                        )}
                        <td
                          className={`px-3 py-3.5 align-middle whitespace-nowrap ${
                            !canEditEquipment ? 'pl-5' : ''
                          }`}
                        >
                          <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums transition-colors group-hover:text-red-600">
                            {item.id}
                          </div>
                          {item.inventoryNumber && (
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              ev.č. {item.inventoryNumber}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3.5 align-middle">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenDetail(item);
                            }}
                            className="text-left font-semibold text-slate-900 transition-colors group-hover:text-red-600 hover:text-red-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
                          >
                            {item.name}
                          </button>
                          <div className="mt-0.5 text-xs text-slate-500">
                            {cat?.name ?? 'Ostatní'}
                            {model ? ` · ${model.name}` : ''}
                            {item.serialNumber ? ` · Výr. č.: ${item.serialNumber}` : ''}
                          </div>
                        </td>
                        <td className="px-3 py-3.5 align-middle text-xs text-slate-600">
                          {item.location || '—'}
                        </td>
                        <td className="px-3 py-3.5 align-middle whitespace-nowrap">
                          <div className="font-mono text-xs font-medium text-slate-900 tabular-nums">
                            {formatCzechDate(item.nextCheckDate)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                            {formatRelativeDue(item.nextCheckDate)} ·{' '}
                            {formatIntervalDays(item.maintenanceFrequency)}
                          </div>
                        </td>
                        <td className="px-3 py-3.5 align-middle whitespace-nowrap">
                          <span className={`text-xs font-semibold ${getStatusTextClass(item.status)}`}>
                            {getStatusLabel(item.status)}
                          </span>
                        </td>
                        <td
                          className="py-3.5 pr-5 pl-3 align-middle text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onOpenCheck(item)}
                              className="min-h-[34px] rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
                            >
                              Kontrola
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenQrModal(item)}
                              title="QR štítek"
                              aria-label={`QR štítek pro ${item.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                            >
                              <QrCode className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenHistory(item)}
                              title="Historie kontrol"
                              aria-label={`Historie kontrol pro ${item.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                            >
                              <History className="h-3.5 w-3.5" />
                            </button>
                            {canEditEquipment && (
                              <button
                                type="button"
                                onClick={() => onOpenEdit(item)}
                                title="Upravit položku"
                                aria-label={`Upravit ${item.name}`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card List */}
          <div className="space-y-3 md:hidden">
            {canEditEquipment && (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
                <label className="flex cursor-pointer items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someFilteredSelected;
                    }}
                    onChange={onToggleSelectAllFiltered}
                    className="h-4 w-4 rounded border-slate-300 accent-red-600"
                  />
                  <span>Vybrat vše ({filteredInventory.length})</span>
                </label>
              </div>
            )}
            {filteredInventory.map((item) => (
              <EquipmentCard
                key={item.id}
                item={item}
                categoryName={categoryMap[item.categoryId]?.name ?? 'Ostatní'}
                modelName={modelMap[item.modelId]?.name}
                selected={canEditEquipment && selectedIdSet.has(item.id)}
                onToggleSelect={canEditEquipment ? onToggleSelectItem : undefined}
                onOpenDetail={onOpenDetail}
                onEdit={canEditEquipment ? onOpenEdit : undefined}
                onCheck={onOpenCheck}
                onHistory={onOpenHistory}
                onShowQr={onOpenQrModal}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
};

export default InventoryView;
