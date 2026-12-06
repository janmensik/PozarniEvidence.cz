import React from 'react';
import { ClipboardCheck, History, Pencil, QrCode } from 'lucide-react';
import { Equipment } from '../types';
import {
  formatCzechDate,
  formatIntervalDays,
  formatRelativeDue,
  getStatusLabel,
  getStatusTextClass,
} from '../utils';

interface EquipmentCardProps {
  item: Equipment;
  categoryName: string;
  modelName?: string;
  selected?: boolean;
  onToggleSelect?: (id: string) => void;
  onOpenDetail: (item: Equipment) => void;
  onEdit?: (item: Equipment) => void;
  onCheck: (item: Equipment) => void;
  onHistory: (item: Equipment) => void;
  onShowQr: (item: Equipment) => void;
}

const EquipmentCard: React.FC<EquipmentCardProps> = ({
  item,
  categoryName,
  modelName,
  selected = false,
  onToggleSelect,
  onOpenDetail,
  onEdit,
  onCheck,
  onHistory,
  onShowQr,
}) => {
  return (
    <article
      className={`rounded-xl border p-4 transition-colors ${
        selected
          ? 'border-red-300 bg-red-50/25'
          : 'border-slate-200 bg-white hover:border-slate-300'
      }`}
    >
      <div className="flex items-start gap-3">
        {onToggleSelect && (
          <label className="mt-0.5 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center">
            <input
              type="checkbox"
              checked={selected}
              onChange={() => onToggleSelect(item.id)}
              aria-label={`Vybrat ${item.name}`}
              className="h-4 w-4 rounded border-slate-300 accent-red-600"
            />
          </label>
        )}

        <button
          type="button"
          onClick={() => onOpenDetail(item)}
          className="group min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                <span className="font-mono font-semibold text-slate-800 tabular-nums">
                  {item.id}
                </span>
                {item.inventoryNumber && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-600">ev.č. {item.inventoryNumber}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="truncate">{categoryName}</span>
                {modelName && modelName !== item.name && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="truncate text-slate-700">{modelName}</span>
                  </>
                )}
              </div>
              <h3 className="mt-1 truncate text-base font-semibold text-slate-900 transition-colors group-hover:text-red-600">
                {item.name}
              </h3>
              {item.serialNumber && (
                <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                  Výr. č.: {item.serialNumber}
                </p>
              )}
            </div>
            <span
              className={`shrink-0 whitespace-nowrap text-xs font-semibold ${getStatusTextClass(item.status)}`}
            >
              {getStatusLabel(item.status)}
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span>{item.location}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              Interval {formatIntervalDays(item.maintenanceFrequency)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              Další kontrola: {formatCzechDate(item.nextCheckDate, 'd. M. yyyy')} (
              {formatRelativeDue(item.nextCheckDate)})
            </span>
          </div>

          {item.notes && (
            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-500">{item.notes}</p>
          )}
        </button>
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <button
          type="button"
          onClick={() => onCheck(item)}
          className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
        >
          <ClipboardCheck className="h-4 w-4" />
          <span>Provést kontrolu</span>
        </button>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onShowQr(item)}
            title="Zobrazit QR štítek"
            aria-label={`QR štítek pro ${item.name}`}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <QrCode className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onHistory(item)}
            title="Historie kontrol"
            aria-label={`Historie kontrol pro ${item.name}`}
            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <History className="h-4 w-4" />
          </button>
          {onEdit && (
            <button
              type="button"
              onClick={() => onEdit(item)}
              title="Upravit vybavení"
              aria-label={`Upravit ${item.name}`}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <Pencil className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    </article>
  );
};

export default EquipmentCard;
