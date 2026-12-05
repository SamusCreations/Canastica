import React, { useState } from 'react';
import { getAppLanguage, tr } from '../lib/i18n';
import { receiptFileKind } from '../utils/receiptFile';
import { openFileViewer } from '../lib/fileViewer';
import { Download, FileCode2, FileText, Loader2, Pencil, Store, Trash2 } from 'lucide-react';
import { CurrencyCode, HouseholdMember, Purchase, purchaseTypeLabel } from '../types/grocery';
import { formatCurrency } from '../utils/formatters';
import { InboundFile } from '../services/inboundInvoicesService';
import { FileThumb } from './FileThumb';
import { Sheet } from './ui/Sheet';
import { Button } from './ui/Form';

interface ReceiptDetailModalProps {
  purchase: Purchase | null;
  members: HouseholdMember[];
  currency: CurrencyCode;
  onClose: () => void;
  onEdit?: (purchase: Purchase) => void;
  onDelete?: (purchase: Purchase) => void;
  /** Original files of the email invoice the purchase was imported from */
  invoiceFiles?: InboundFile[];
  /** Signed link to one of the email invoice files */
  getInvoiceFileUrl?: (file: InboundFile) => Promise<string | null>;
}

/** Read-only purchase detail with edit / delete. One scroll area; photo collapses on phones. */
export const ReceiptDetailModal: React.FC<ReceiptDetailModalProps> = ({
  purchase,
  members,
  currency,
  onClose,
  onEdit,
  onDelete,
  invoiceFiles,
  getInvoiceFileUrl,
}) => {
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);
  if (!purchase) return null;
  const confirmingDelete = confirmingDeleteId === purchase.id;

  const buyer = members.find((m) => m.id === purchase.createdBy);
  // Costa Rican receipts usually print prices with IVA already included
  const taxesIncluded =
    purchase.taxes > 0 &&
    (purchase.notes?.includes('IVA incluido') || Math.abs(purchase.subtotal - purchase.discounts - purchase.totalAmount) <= 2);
  const kind = purchase.receiptImageUrl ? receiptFileKind(purchase.receiptImageUrl) : null;
  const receiptName = `${tr('Factura', 'Receipt')} ${purchase.supermarket} ${purchase.purchaseDate}.${kind === 'xml' ? 'xml' : kind === 'pdf' ? 'pdf' : 'jpg'}`;

  const fileUrl = (f: InboundFile) => () => (getInvoiceFileUrl ? getInvoiceFileUrl(f) : Promise.resolve(null));
  const files = invoiceFiles ?? [];
  // The PDF of an emailed invoice is the most readable preview; otherwise the stored photo/PDF/XML
  const pdfFile = files.find((f) => f.part === 'pdf');
  const extraFiles = files.filter((f) => f !== pdfFile);

  const downloadAll = async () => {
    setZipping(true);
    try {
      const entries: { name: string; get: () => Promise<string | null> }[] = [];
      for (const f of files) entries.push({ name: f.name, get: fileUrl(f) });
      const { zipSync } = await import('fflate');
      const out: Record<string, Uint8Array> = {};
      for (const e of entries) {
        const url = await e.get();
        if (!url) continue;
        const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
        let name = e.name;
        for (let n = 2; out[name]; n++) name = e.name.replace(/(\.[^.]+)?$/, `-${n}$1`);
        out[name] = bytes;
      }
      const blob = new Blob([zipSync(out, { level: 6 })], { type: 'application/zip' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${receiptName.replace(/\.[^.]+$/, '')}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } finally {
      setZipping(false);
    }
  };

  const hasFiles = Boolean(purchase.receiptImageUrl) || files.length > 0;
  // Only emailed invoices (several files) get the zip; a single photo or PDF is downloaded from the viewer
  const canZip = files.length > 0;
  const openFile = (f: InboundFile) => {
    const mime = f.part === 'pdf' ? 'application/pdf' : 'application/xml';
    void fileUrl(f)().then((url) => url && openFileViewer({ url, name: f.name, mime }));
  };
  const mainName = pdfFile ? pdfFile.name : receiptName;

  // Like a document card: big preview, its file name, the other files as a list; "download all" below the card
  const photo = (
    <div className="space-y-2">
      <div className="rounded-2xl bg-[var(--glass-bg-subtle)] border border-[var(--glass-border)] p-3 space-y-2">
        {pdfFile ? (
          <FileThumb
            source={fileUrl(pdfFile)}
            name={pdfFile.name}
            mime="application/pdf"
            onOpen={(url) => openFileViewer({ url, name: pdfFile.name, mime: 'application/pdf' })}
          />
        ) : purchase.receiptImageUrl ? (
          <FileThumb
            source={purchase.receiptImageUrl}
            name={receiptName}
            onOpen={(url) => openFileViewer({ url, name: receiptName })}
          />
        ) : (
          <p className="py-8 text-center text-sm text-[var(--text-muted)]">{tr('Sin imagen de la factura', 'No receipt image')}</p>
        )}
        {hasFiles && <p className="px-1 text-xs text-[var(--text-muted)] truncate" title={mainName}>{mainName}</p>}
        {extraFiles.length > 0 && (
          <ul className="pt-1 space-y-1">
            {extraFiles.map((f) => (
              <li key={f.part}>
                <button
                  type="button"
                  onClick={() => openFile(f)}
                  title={f.label}
                  className="w-full min-h-11 flex items-center gap-3 px-1.5 rounded-lg text-left hover:bg-[var(--glass-bg-hover)] transition"
                >
                  <span className="w-8 h-8 rounded-lg border border-[var(--glass-border-strong)] bg-[var(--bg-primary)] flex items-center justify-center shrink-0 text-avocado-700 dark:text-avocado-300">
                    {f.part === 'pdf' ? <FileText className="w-4 h-4" /> : <FileCode2 className="w-4 h-4" />}
                  </span>
                  <span className="text-sm font-medium truncate">{f.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {canZip && (
        <Button variant="secondary" block onClick={() => void downloadAll()} disabled={zipping}>
          {zipping ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          {tr('Descargar ZIP', 'Download ZIP')}
        </Button>
      )}
    </div>
  );

  return (
    <Sheet
      onClose={onClose}
      title={purchase.supermarket}
      subtitle={`${purchaseTypeLabel(purchase.purchaseType, getAppLanguage())} · ${purchase.purchaseDate} · ${tr('pagó', 'paid by')} ${buyer?.name.split(' ')[0] || tr('un miembro', 'a member')}`}
      icon={<Store className="w-5 h-5" />}
      size="lg"
      footer={
        confirmingDelete && onDelete ? (
          <div className="space-y-3">
            <p className="text-sm">
              {tr('¿Eliminar esta compra de', 'Delete this purchase of')} <strong>{formatCurrency(purchase.totalAmount, currency)}</strong>? {tr('No se puede deshacer.', 'It cannot be undone.')}
            </p>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <Button variant="secondary" size="lg" onClick={() => setConfirmingDeleteId(null)}>
                {tr('Cancelar', 'Cancel')}
              </Button>
              <Button
                size="lg"
                className="!bg-coral-500 hover:!bg-coral-400"
                onClick={() => {
                  setConfirmingDeleteId(null);
                  onDelete(purchase);
                }}
              >
                <Trash2 className="w-4 h-4" /> {tr('Sí, eliminar', 'Yes, delete')}
              </Button>
            </div>
          </div>
        ) : onEdit || onDelete ? (
          <div className="flex gap-2">
            {onDelete && (
              <Button variant="danger" size="lg" onClick={() => setConfirmingDeleteId(purchase.id)} aria-label={tr('Eliminar compra', 'Delete purchase')}>
                <Trash2 className="w-5 h-5" />
                <span className="hidden sm:inline">{tr('Eliminar', 'Delete')}</span>
              </Button>
            )}
            {onEdit && (
              <Button size="lg" className="flex-1 sm:flex-none sm:ml-auto" onClick={() => onEdit(purchase)}>
                <Pencil className="w-4 h-4" /> {tr('Editar compra', 'Edit purchase')}
              </Button>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="md:grid md:grid-cols-[minmax(0,260px)_minmax(0,1fr)] md:gap-6 md:items-start space-y-4 md:space-y-0">
        <aside className="hidden md:block md:sticky md:top-0">{photo}</aside>

        <div className="space-y-4 min-w-0">
          {hasFiles && (
            <div className="md:hidden">{photo}</div>
          )}

          <section>
            <h3 className="text-sm font-bold mb-1">{tr('Productos', 'Items')} ({purchase.items.length})</h3>
            <ul className="divide-y divide-[var(--glass-border)]">
              {purchase.items.map((item) => {
                const owner = item.isShared ? null : members.find((m) => m.id === (item.assignedTo ?? purchase.createdBy));
                return (
                  <li key={item.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[15px] font-medium truncate">{item.normalizedName}</p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {item.quantity} {item.unit} · {formatCurrency(item.unitPrice, currency)} {tr('c/u', 'each')}
                        {owner ? ` · ${tr('de', 'for')} ${owner.name.split(' ')[0]}` : ''}
                      </p>
                    </div>
                    <span className="text-[15px] font-semibold tabular-nums shrink-0">{formatCurrency(item.totalPrice, currency)}</span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="rounded-2xl bg-[var(--glass-bg-subtle)] p-4 space-y-2 text-sm">
            <div className="flex justify-between text-[var(--text-secondary)]">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatCurrency(purchase.subtotal, currency)}</span>
            </div>
            {purchase.discounts > 0 && (
              <div className="flex justify-between text-avocado-700 dark:text-avocado-300">
                <span>{tr('Descuentos', 'Discounts')}</span>
                <span className="tabular-nums">−{formatCurrency(purchase.discounts, currency)}</span>
              </div>
            )}
            <div className="flex justify-between text-[var(--text-secondary)]">
              <span>{taxesIncluded ? tr('IVA (incluido)', 'VAT (included)') : tr('IVA', 'VAT')}</span>
              <span className="tabular-nums">
                {taxesIncluded ? '' : '+'}
                {formatCurrency(purchase.taxes, currency)}
              </span>
            </div>
            <div className="flex justify-between text-base font-bold pt-2 border-t border-[var(--glass-border)]">
              <span>Total</span>
              <span className="tabular-nums">{formatCurrency(purchase.totalAmount, currency)}</span>
            </div>
          </section>
        </div>
      </div>
    </Sheet>
  );
};
