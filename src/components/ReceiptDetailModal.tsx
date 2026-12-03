import React, { useState } from 'react';
import { getAppLanguage, tr } from '../lib/i18n';
import { receiptFileKind } from '../utils/receiptFile';
import { openFileViewer } from '../lib/fileViewer';
import { ChevronDown, FileText, Pencil, Store, Trash2 } from 'lucide-react';
import { CurrencyCode, HouseholdMember, Purchase, purchaseTypeLabel } from '../types/grocery';
import { formatCurrency } from '../utils/formatters';
import { InboundFile } from '../services/inboundInvoicesService';
import { InvoiceFilesList } from './InvoiceFilesList';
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
  onOpenInvoiceFile?: (file: InboundFile, download: boolean) => void;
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
  onOpenInvoiceFile,
}) => {
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  if (!purchase) return null;
  const confirmingDelete = confirmingDeleteId === purchase.id;

  const buyer = members.find((m) => m.id === purchase.createdBy);
  // Costa Rican receipts usually print prices with IVA already included
  const taxesIncluded =
    purchase.taxes > 0 &&
    (purchase.notes?.includes('IVA incluido') || Math.abs(purchase.subtotal - purchase.discounts - purchase.totalAmount) <= 2);
  const kind = purchase.receiptImageUrl ? receiptFileKind(purchase.receiptImageUrl) : null;
  const receiptName = `${tr('Factura', 'Receipt')} ${purchase.supermarket} ${purchase.purchaseDate}.${kind === 'xml' ? 'xml' : kind === 'pdf' ? 'pdf' : 'jpg'}`;

  const photo = (
    <div className="rounded-2xl bg-[var(--glass-bg-subtle)] border border-[var(--glass-border)] p-2 flex flex-col items-center gap-2">
      {purchase.receiptImageUrl && kind !== 'image' ? (
        <button
          type="button"
          onClick={() => openFileViewer({ url: purchase.receiptImageUrl, name: receiptName })}
          className="py-8 flex flex-col items-center gap-2 text-sm font-semibold text-avocado-700 dark:text-avocado-300"
        >
          <FileText className="w-10 h-10" />
          {kind === 'xml' ? tr('Ver factura electrónica', 'View e-invoice') : tr('Ver PDF', 'View PDF')}
        </button>
      ) : purchase.receiptImageUrl ? (
        <button
          type="button"
          onClick={() => openFileViewer({ url: purchase.receiptImageUrl, name: receiptName })}
          title={tr('Ver la foto completa', 'View full photo')}
        >
          <img
            src={purchase.receiptImageUrl}
            alt={`${tr('Factura', 'Receipt')} ${purchase.supermarket}`}
            className="max-w-full max-h-[60vh] object-contain rounded-xl"
          />
        </button>
      ) : (
        <p className="py-8 text-sm text-[var(--text-muted)]">{tr('Sin imagen de la factura', 'No receipt image')}</p>
      )}
      {invoiceFiles && invoiceFiles.length > 0 && onOpenInvoiceFile && (
        <div className="w-full px-1 pb-1">
          <p className="text-xs font-semibold text-[var(--text-secondary)]">{tr('Archivos originales del correo', 'Original email files')}</p>
          <InvoiceFilesList files={invoiceFiles} onOpen={onOpenInvoiceFile} />
        </div>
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
          {(purchase.receiptImageUrl || (invoiceFiles && invoiceFiles.length > 0)) && (
            <details className="md:hidden group rounded-2xl border border-[var(--glass-border)]">
              <summary className="list-none cursor-pointer min-h-12 px-4 flex items-center justify-between text-sm font-semibold">
                <span className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-avocado-600" /> {tr('Ver la factura original', 'View the original receipt')}
                </span>
                <ChevronDown className="w-4 h-4 text-[var(--text-muted)] transition group-open:rotate-180" />
              </summary>
              <div className="px-2 pb-2">{photo}</div>
            </details>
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
