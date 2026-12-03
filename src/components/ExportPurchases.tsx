import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Download, FileSpreadsheet, FileText, Loader2, Sheet as SheetIcon } from 'lucide-react';
import { CurrencyCode, HouseholdMember, LanguageCode, Purchase } from '../types/grocery';
import { exportPurchases, type ExportFormat } from '../utils/exportPurchases';
import { getTodayIso } from '../utils/dates';
import { Sheet } from './ui/Sheet';
import { Button, Field, Segmented } from './ui/Form';
import { DateInput } from './ui/DateInput';

interface ExportPurchasesProps {
  purchases: Purchase[];
  members: HouseholdMember[];
  householdName: string;
  lang: LanguageCode;
  currency: CurrencyCode;
  sb?: SupabaseClient | null;
  onToast: (text: string, kind?: 'error' | 'success') => void;
  initialFrom?: string;
  initialTo?: string;
}

const FORMATS: { value: ExportFormat; label: React.ReactNode }[] = [
  { value: 'xlsx', label: <><FileSpreadsheet className="w-4 h-4" /> Excel</> },
  { value: 'pdf', label: <><FileText className="w-4 h-4" /> PDF</> },
  { value: 'csv', label: <><SheetIcon className="w-4 h-4" /> CSV</> },
];

/** Date range + format + download. Columns follow Hacienda's electronic invoice fields. */
export const ExportPurchasesForm: React.FC<ExportPurchasesProps & { onDone?: () => void }> = ({
  purchases,
  members,
  householdName,
  lang,
  currency,
  sb,
  onToast,
  initialFrom,
  initialTo,
  onDone,
}) => {
  const en = lang === 'en';
  const today = getTodayIso();
  const [from, setFrom] = useState(initialFrom ?? `${today.slice(0, 4)}-01-01`);
  const [to, setTo] = useState(initialTo ?? today);
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [busy, setBusy] = useState(false);
  const count = purchases.filter((p) => p.purchaseDate >= from && p.purchaseDate <= to).length;
  const noun = (n: number) => (en ? (n === 1 ? 'purchase' : 'purchases') : n === 1 ? 'compra' : 'compras');

  const run = async () => {
    setBusy(true);
    try {
      const n = await exportPurchases({ format, purchases, members, from, to, householdName, sb, lang, currency });
      if (n === 0) onToast(en ? 'No purchases in those dates.' : 'No hay compras en esas fechas.');
      else {
        onToast(en ? `Done: ${n} ${noun(n)} exported` : `Listo: ${n} ${noun(n)} exportadas`, 'success');
        onDone?.();
      }
    } catch {
      onToast(en ? 'The file could not be created. Try again.' : 'No se pudo crear el archivo. Intenta de nuevo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label={en ? 'From' : 'Desde'}>
          {(id) => <DateInput id={id} lang={lang} value={from} max={to} onChange={setFrom} />}
        </Field>
        <Field label={en ? 'To' : 'Hasta'}>
          {(id) => <DateInput id={id} lang={lang} value={to} min={from} max={today} onChange={setTo} />}
        </Field>
      </div>
      <Field label={en ? 'Format' : 'Formato'}>
        {() => <Segmented aria-label={en ? 'Format' : 'Formato'} value={format} onChange={setFormat} options={FORMATS} />}
      </Field>
      <p className="text-xs text-[var(--text-muted)] leading-snug">
        {en
          ? 'Hacienda e-invoice columns (key, issuer, VAT…). Complete when the invoice came by email or as XML.'
          : 'Columnas de Hacienda (clave, emisor, IVA…). Completas si la factura llegó por correo o en XML.'}
        {format === 'xlsx' && (en ? ' Includes items and summary sheets.' : ' Con hojas de productos y resumen.')}
      </p>
      <Button block size="lg" onClick={() => void run()} disabled={busy || count === 0}>
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
        {busy
          ? en
            ? 'Preparing…'
            : 'Preparando…'
          : count === 0
            ? en
              ? 'No purchases in those dates'
              : 'Sin compras en esas fechas'
            : `${en ? 'Export' : 'Exportar'} ${count} ${noun(count)}`}
      </Button>
    </div>
  );
};

export const ExportPurchasesSheet: React.FC<ExportPurchasesProps & { onClose: () => void }> = ({ onClose, ...rest }) => (
  <Sheet onClose={onClose} title={rest.lang === 'en' ? 'Export purchases' : 'Exportar compras'} icon={<Download className="w-5 h-5" />} size="sm">
    <ExportPurchasesForm {...rest} onDone={onClose} />
  </Sheet>
);
