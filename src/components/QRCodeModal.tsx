import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, Download, ExternalLink, Link2, Printer, X } from 'lucide-react';
import { Equipment, EquipmentCategory, GlobalEquipmentModel } from '../types';
import { buildEquipmentCheckUrl, formatIntervalDays } from '../utils';

export interface QRCodePanelProps {
  equipment: Equipment;
  categoryName?: string;
  modelName?: string;
  stationName?: string;
  compact?: boolean;
}

export const QRCodePanel: React.FC<QRCodePanelProps> = ({
  equipment,
  categoryName,
  modelName,
  stationName,
  compact = false,
}) => {
  const [copiedMode, setCopiedMode] = useState<'link' | 'id' | null>(null);
  const qrContainerRef = useRef<HTMLDivElement>(null);

  const qrUrl = buildEquipmentCheckUrl(equipment.id);

  const handleCopy = async (text: string, mode: 'link' | 'id') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMode(mode);
      setTimeout(() => setCopiedMode((prev) => (prev === mode ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  const handleDownloadSvg = () => {
    const svgEl = qrContainerRef.current?.querySelector('svg');
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgEl);
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `pozarni-evidence-qr-${equipment.id}.svg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      {/* Printable label preview */}
      <div
        className={`print-label-card flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50/70 text-center ${
          compact ? 'mt-5 p-6' : 'p-6 sm:p-8'
        }`}
      >
        <div ref={qrContainerRef} className="rounded-xl border border-slate-200 bg-white p-4">
          <QRCodeSVG
            value={qrUrl}
            size={compact ? 180 : 200}
            level="M"
            includeMargin={false}
            bgColor="#ffffff"
            fgColor="#0f172a"
          />
        </div>

        <div className="mt-4 font-mono text-xl font-semibold tracking-[0.2em] text-slate-900 tabular-nums">
          {equipment.id}
        </div>
        <div className="mt-1 text-sm font-semibold text-slate-900">{equipment.name}</div>
        {(equipment.inventoryNumber || equipment.serialNumber) && (
          <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-600">
            {equipment.inventoryNumber && <span>ev.č. {equipment.inventoryNumber}</span>}
            {equipment.inventoryNumber && equipment.serialNumber && (
              <span aria-hidden="true">·</span>
            )}
            {equipment.serialNumber && <span>v.č. {equipment.serialNumber}</span>}
          </div>
        )}
        <div className="mt-1 text-xs text-slate-500">
          {categoryName || 'Vybavení'}
          {modelName && modelName !== equipment.name ? ` · ${modelName}` : ''}
        </div>
        <div className="mt-0.5 text-xs text-slate-500">{equipment.location}</div>
        {stationName && (
          <div className="mt-2 text-[11px] font-medium text-slate-400">
            PožárníEvidence · {stationName} · Interval{' '}
            {formatIntervalDays(equipment.maintenanceFrequency)}
          </div>
        )}
      </div>

      {/* Direct check deep-link preview */}
      <div className="no-print mt-3 flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5 text-slate-600">
          <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <a
            href={qrUrl}
            className="truncate font-mono text-[11px] text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-red-600"
            title="Otevřít odkaz na detail položky"
          >
            {qrUrl}
          </a>
        </div>
        <button
          type="button"
          onClick={() => handleCopy(qrUrl, 'link')}
          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100"
        >
          {copiedMode === 'link' ? (
            <Check className="h-3 w-3 text-emerald-600" />
          ) : (
            <ExternalLink className="h-3 w-3" />
          )}
          <span>{copiedMode === 'link' ? 'Zkopírováno' : 'Odkaz'}</span>
        </button>
      </div>

      <div className="no-print mt-4 grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={() => handleCopy(equipment.id, 'id')}
          className="flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          {copiedMode === 'id' ? (
            <Check className="h-3.5 w-3.5 text-emerald-600" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          <span>{copiedMode === 'id' ? 'Zkopírováno' : 'Kód ID'}</span>
        </button>
        <button
          type="button"
          onClick={handleDownloadSvg}
          className="flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          <span>SVG</span>
        </button>
        <button
          type="button"
          onClick={() => window.print()}
          className="flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800"
        >
          <Printer className="h-3.5 w-3.5" />
          <span>Tisknout</span>
        </button>
      </div>
    </div>
  );
};

interface QRCodeModalProps {
  equipment: Equipment | null;
  categoryName?: string;
  modelName?: string;
  stationName?: string;
  onClose: () => void;
}

export const QRCodeModal: React.FC<QRCodeModalProps> = ({
  equipment,
  categoryName,
  modelName,
  stationName,
  onClose,
}) => {
  useEffect(() => {
    if (!equipment) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [equipment, onClose]);

  if (!equipment) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="no-print flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 id="qr-modal-title" className="truncate text-base font-semibold text-slate-900">
              QR štítek vybavení
            </h3>
            <p className="mt-0.5 truncate text-xs text-slate-500">{equipment.name}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavřít"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <QRCodePanel
          equipment={equipment}
          categoryName={categoryName}
          modelName={modelName}
          stationName={stationName}
          compact
        />
      </div>
    </div>
  );
};

interface QRLabelsSheetProps {
  items: Equipment[];
  categoryMap: Record<string, EquipmentCategory>;
  modelMap: Record<string, GlobalEquipmentModel>;
  stationName?: string;
  onSelectEquipment: (item: Equipment) => void;
}

export const QRLabelsSheet: React.FC<QRLabelsSheetProps> = ({
  items,
  categoryMap,
  modelMap,
  stationName,
  onSelectEquipment,
}) => {
  return (
    <div className="space-y-6">
      <div className="no-print flex flex-col justify-between gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">QR štítky k tisku</h1>
          <p className="mt-1 text-sm text-slate-500">
            Připravený arch identifikačních štítků pro nalepení na techniku a výstroj ({items.length}{' '}
            {items.length === 1 ? 'položka' : items.length >= 2 && items.length <= 4 ? 'položky' : 'položek'}).
          </p>
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          disabled={items.length === 0}
          className="flex min-h-[42px] items-center justify-center gap-2 self-start whitespace-nowrap rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50 sm:self-auto"
        >
          <Printer className="h-4 w-4" />
          <span>Vytisknout všechny štítky</span>
        </button>
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-900">Zatím nejsou evidovány žádné položky.</p>
          <p className="mt-1 text-sm text-slate-500">
            Přidejte vybavení do inventáře a automaticky se zde vygenerují QR štítky.
          </p>
        </div>
      ) : (
        <div className="print-only-grid grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const cat = categoryMap[item.categoryId];
            const model = modelMap[item.modelId];
            return (
              <div
                key={item.id}
                className="print-label-card flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300"
              >
                <div className="shrink-0 rounded-lg border border-slate-200 bg-white p-2">
                  <QRCodeSVG
                    value={buildEquipmentCheckUrl(item.id)}
                    size={84}
                    level="M"
                    includeMargin={false}
                    bgColor="#ffffff"
                    fgColor="#0f172a"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-mono text-sm font-semibold tracking-wider text-slate-900 tabular-nums">
                      {item.id}
                    </span>
                    {item.inventoryNumber && (
                      <span className="truncate font-mono text-[11px] text-slate-600">
                        ev.č. {item.inventoryNumber}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                    {item.name}
                  </div>
                  {item.serialNumber && (
                    <div className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                      v.č. {item.serialNumber}
                    </div>
                  )}
                  <div className="mt-0.5 truncate text-xs text-slate-500">
                    {cat?.name ?? 'Vybavení'}
                    {model && model.name !== item.name ? ` · ${model.name}` : ''}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-400">
                    {item.location} · {formatIntervalDays(item.maintenanceFrequency)}
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectEquipment(item)}
                    className="no-print mt-2 text-xs font-medium text-red-600 hover:text-red-700"
                  >
                    Detail štítku
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
