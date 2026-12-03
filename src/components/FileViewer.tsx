import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getAppLanguage, tr } from '../lib/i18n';
import {
  AlertTriangle,
  Code2,
  Download,
  ExternalLink,
  FileQuestion,
  FileText,
  Image as ImageIcon,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { closeFileViewer, getViewerFile, subscribeFileViewer, viewerKind, type ViewerFile } from '../lib/fileViewer';
import { parseHaciendaAnswer, parseInvoiceHeader, parseInvoiceLines } from '../lib/invoiceHeader';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Sheet } from './ui/Sheet';
import { Button } from './ui/Form';

const MAX_PDF_PAGES = 60;

const DOC_TYPES_EN: Record<string, string> = {
  'Factura electrónica': 'Electronic invoice',
  'Tiquete electrónico': 'Electronic ticket',
  'Nota de crédito electrónica': 'Electronic credit note',
  'Nota de débito electrónica': 'Electronic debit note',
  'Factura electrónica de compra': 'Electronic purchase invoice',
  'Factura electrónica de exportación': 'Electronic export invoice',
  'Recibo electrónico de pago': 'Electronic payment receipt',
};
const translateDocType = (t: string) => (getAppLanguage() === 'en' ? DOC_TYPES_EN[t] ?? t : t);
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

const crc = (v: number, currency = 'CRC') =>
  new Intl.NumberFormat(getAppLanguage() === 'en' ? 'en-US' : 'es-CR', { style: 'currency', currency: currency === 'USD' ? 'USD' : 'CRC', maximumFractionDigits: 2 }).format(v);

/** Indents an XML document for reading. */
function prettyXml(xml: string): string {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) return xml;
    const out: string[] = [];
    const walk = (node: Element, depth: number) => {
      const pad = '  '.repeat(depth);
      const attrs = Array.from(node.attributes)
        .map((a) => ` ${a.name}="${a.value}"`)
        .join('');
      const elements = Array.from(node.children);
      const textContent = elements.length === 0 ? node.textContent?.trim() ?? '' : '';
      if (elements.length === 0) {
        out.push(textContent ? `${pad}<${node.tagName}${attrs}>${textContent}</${node.tagName}>` : `${pad}<${node.tagName}${attrs}/>`);
        return;
      }
      out.push(`${pad}<${node.tagName}${attrs}>`);
      elements.forEach((el) => walk(el, depth + 1));
      out.push(`${pad}</${node.tagName}>`);
    };
    walk(doc.documentElement, 0);
    return out.join('\n');
  } catch {
    return xml;
  }
}

async function loadBlob(file: ViewerFile): Promise<Blob> {
  if (file.blob) return file.blob;
  if (!file.url) throw new Error('no-source');
  const res = await fetch(file.url);
  if (!res.ok) throw new Error(`http-${res.status}`);
  return res.blob();
}

/* -------------------------------------------------------------------------- */
/* PDF: rendered page by page with pdf.js (works on phones, no plugin needed) */
/* -------------------------------------------------------------------------- */

const PdfView: React.FC<{ blob: Blob; zoom: number; onPages: (n: number) => void }> = ({ blob, zoom, onPages }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [error, setError] = useState(false);
  const [rendering, setRendering] = useState(true);
  const [docRef, setDocRef] = useState<PDFDocumentProxy | null>(null);

  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        const data = new Uint8Array(await blob.arrayBuffer());
        const loadingTask = pdfjs.getDocument({ data });
        task = loadingTask;
        const loaded = await loadingTask.promise;
        if (cancelled) return;
        onPages(loaded.numPages);
        setDocRef(loaded);
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [blob, onPages]);

  useEffect(() => {
    const container = containerRef.current;
    if (!docRef || !container) return;
    let cancelled = false;
    setRendering(true);
    void (async () => {
      // Fit the width, but keep pages readable (not giant) on wide screens
      const width = Math.min(860, Math.max(280, container.clientWidth - 2));
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const pages = Math.min(docRef.numPages, MAX_PDF_PAGES);
      for (let n = 1; n <= pages; n++) {
        if (cancelled) return;
        const page = await docRef.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const scale = (width / base.width) * zoom;
        const viewport = page.getViewport({ scale: scale * dpr });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
        canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
        canvas.className = 'block mx-auto bg-white rounded-lg shadow-md ring-1 ring-black/5 animate-rise-in';
        canvas.setAttribute('aria-label', `${tr('Página', 'Page')} ${n}`);
        await page.render({ canvas, viewport }).promise;
        if (n === 1 && !cancelled) {
          container.replaceChildren(canvas);
          setRendering(false);
        } else if (!cancelled) container.appendChild(canvas);
      }
    })().catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [docRef, zoom]);

  if (error) return <ViewerError text={tr('No pudimos mostrar este PDF. Descárgalo para abrirlo.', 'This PDF could not be shown. Download it to open it.')} />;
  return (
    <div className="relative">
      {rendering && <ViewerLoading />}
      <div ref={containerRef} className="space-y-4 overflow-x-auto pb-2" />
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* XML: Hacienda invoices get a readable summary; anything else, indented text */
/* -------------------------------------------------------------------------- */

const XmlView: React.FC<{ xml: string }> = ({ xml }) => {
  const header = useMemo(() => parseInvoiceHeader(xml), [xml]);
  const lines = useMemo(() => (header ? parseInvoiceLines(xml) : []), [xml, header]);
  const answer = useMemo(() => (header ? null : parseHaciendaAnswer(xml)), [xml, header]);
  const [raw, setRaw] = useState(!header && !answer);
  const pretty = useMemo(() => (raw ? prettyXml(xml) : ''), [raw, xml]);

  return (
    <div className="space-y-4">
      {header && !raw && (
        <>
          <section className="card p-4 space-y-3 animate-rise-in">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-avocado-700 dark:text-avocado-300">{translateDocType(header.docType)}</p>
                <p className="text-lg font-bold leading-tight break-words">{header.issuerTradeName || header.issuerName}</p>
                {header.issuerTradeName && header.issuerName !== header.issuerTradeName && (
                  <p className="text-sm text-[var(--text-muted)]">{header.issuerName}</p>
                )}
              </div>
              <p className="text-xl font-bold tabular-nums">{crc(header.total, header.currency)}</p>
            </div>
            <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
              {[
                [tr('Fecha', 'Date'), `${header.issuedDate} ${header.issuedTime}`.trim()],
                [tr('Cédula', 'ID'), header.issuerId],
                [tr('Consecutivo', 'Number'), header.consecutive],
                [tr('Sucursal', 'Branch'), header.branch],
                [tr('Actividad', 'Activity'), header.activityCode],
                [tr('Pago', 'Payment'), [header.saleCondition, header.paymentMethods].filter(Boolean).join(' · ')],
                [tr('Teléfono', 'Phone'), header.issuerPhone],
                [tr('Correo', 'Email'), header.issuerEmail],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-xs text-[var(--text-muted)]">{k}</dt>
                    <dd className="font-medium break-words">{v}</dd>
                  </div>
                ))}
            </dl>
            <p className="text-[11px] text-[var(--text-muted)] break-all font-mono">{tr('Clave', 'Key')} {header.clave}</p>
          </section>

          {lines.length > 0 && (
            <section className="card overflow-hidden animate-rise-in">
              <h3 className="px-4 pt-3 pb-1 text-sm font-bold">{tr('Productos', 'Items')} ({lines.length})</h3>
              <ul className="divide-y divide-[var(--glass-border)] list-enter">
                {lines.map((l, i) => (
                  <li key={i} className="px-4 py-2.5 flex items-start justify-between gap-3 text-sm">
                    <span className="min-w-0">
                      <span className="block font-medium break-words">{l.description}</span>
                      <span className="block text-xs text-[var(--text-muted)]">
                        {l.quantity} {l.unit}
                        {l.rate != null ? ` · ${tr('IVA', 'VAT')} ${l.rate}%` : ''}
                        {l.discount > 0 ? ` · ${tr('desc.', 'disc.')} ${crc(l.discount, header.currency)}` : ''}
                      </span>
                    </span>
                    <span className="font-semibold tabular-nums shrink-0">{crc(l.total, header.currency)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="card p-4 space-y-1.5 text-sm animate-rise-in">
            {[
              [tr('Descuentos', 'Discounts'), header.totalDiscounts],
              [tr('Gravado', 'Taxable'), header.totalTaxed],
              [tr('Exento', 'Exempt'), header.totalExempt],
              ...Object.entries(header.byRate).map(([rate, v]) => [`${tr('IVA', 'VAT')} ${rate}%`, v.iva] as [string, number]),
              [tr('Otros cargos', 'Other charges'), header.totalOtherCharges],
            ]
              .filter(([, v]) => Number(v) > 0)
              .map(([k, v]) => (
                <div key={String(k)} className="flex justify-between text-[var(--text-secondary)]">
                  <span>{k}</span>
                  <span className="tabular-nums">{crc(Number(v), header.currency)}</span>
                </div>
              ))}
            <div className="flex justify-between pt-2 border-t border-[var(--glass-border)] text-base font-bold">
              <span>Total</span>
              <span className="tabular-nums">{crc(header.total, header.currency)}</span>
            </div>
          </section>
        </>
      )}

      {answer && !raw && (
        <section className="card p-4 space-y-2 animate-rise-in">
          <p className="text-xs font-semibold text-[var(--text-muted)]">{tr('Respuesta de Hacienda', 'Hacienda response')}</p>
          <p
            className={`text-xl font-bold ${
              /rechaz/i.test(answer.status) ? 'text-coral-500' : 'text-avocado-700 dark:text-avocado-300'
            }`}
          >
            {answer.status}
          </p>
          {answer.detail && <p className="text-sm text-[var(--text-secondary)] whitespace-pre-wrap">{answer.detail}</p>}
        </section>
      )}

      {raw && (
        <pre className="text-xs leading-relaxed font-mono whitespace-pre-wrap break-all rounded-2xl bg-[var(--glass-bg-subtle)] border border-[var(--glass-border)] p-3 animate-rise-in">
          {pretty}
        </pre>
      )}

      {(header || answer) && (
        <Button variant="ghost" size="sm" onClick={() => setRaw((r) => !r)}>
          <Code2 className="w-4 h-4" /> {raw ? tr('Ver resumen', 'View summary') : tr('Ver XML', 'View XML')}
        </Button>
      )}
    </div>
  );
};

const ViewerLoading: React.FC = () => (
  <div className="py-16 flex flex-col items-center gap-2 text-sm text-[var(--text-muted)]">
    <Loader2 className="w-6 h-6 animate-spin text-avocado-600" /> {tr('Abriendo…', 'Opening…')}
  </div>
);

const ViewerError: React.FC<{ text: string }> = ({ text }) => (
  <div className="py-14 flex flex-col items-center gap-3 text-center text-sm text-[var(--text-muted)]">
    <AlertTriangle className="w-8 h-8 text-amber-500" />
    <p className="max-w-xs">{text}</p>
  </div>
);

/* -------------------------------------------------------------------------- */

const FileViewerSheet: React.FC<{ file: ViewerFile }> = ({ file }) => {
  const kind = viewerKind(file);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [textBody, setTextBody] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [zoomIdx, setZoomIdx] = useState(2);
  const [pages, setPages] = useState(0);
  const objectUrl = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);

  useEffect(() => () => {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }, [objectUrl]);

  useEffect(() => {
    let active = true;
    loadBlob(file)
      .then(async (b) => {
        if (!active) return;
        setBlob(b);
        if (kind === 'xml' || kind === 'text') setTextBody(await b.text());
      })
      .catch(() => active && setError(true));
    return () => {
      active = false;
    };
  }, [file, kind]);

  const download = () => {
    const href = file.downloadUrl ?? objectUrl ?? file.url;
    if (!href) return;
    const a = document.createElement('a');
    a.href = href;
    a.download = file.name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const openNewTab = () => {
    const href = objectUrl ?? file.url;
    if (href) window.open(href, '_blank', 'noopener');
  };

  const zoomable = kind === 'pdf' || kind === 'image';
  const zoom = ZOOMS[zoomIdx];
  const Icon = kind === 'image' ? ImageIcon : kind === 'other' ? FileQuestion : FileText;

  return (
    <Sheet
      onClose={closeFileViewer}
      title={file.name}
      subtitle={kind === 'pdf' && pages ? `${pages} ${pages === 1 ? tr('página', 'page') : tr('páginas', 'pages')}` : undefined}
      icon={<Icon className="w-5 h-5" />}
      size="xl"
      tall
      zIndex="z-[80]"
      headerAction={
        zoomable ? (
          <div className="hidden sm:flex items-center gap-1">
            <button
              onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
              disabled={zoomIdx === 0}
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--glass-bg-hover)] disabled:opacity-30"
              aria-label={tr('Alejar', 'Zoom out')}
            >
              <ZoomOut className="w-5 h-5" />
            </button>
            <span className="w-12 text-center text-xs font-semibold tabular-nums">{Math.round(zoom * 100)}%</span>
            <button
              onClick={() => setZoomIdx((i) => Math.min(ZOOMS.length - 1, i + 1))}
              disabled={zoomIdx === ZOOMS.length - 1}
              className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-[var(--glass-bg-hover)] disabled:opacity-30"
              aria-label={tr('Acercar', 'Zoom in')}
            >
              <ZoomIn className="w-5 h-5" />
            </button>
          </div>
        ) : undefined
      }
      footer={
        <div className="flex gap-2">
          {zoomable && (
            <div className="sm:hidden flex gap-2">
              <Button variant="secondary" onClick={() => setZoomIdx((i) => Math.max(0, i - 1))} aria-label={tr('Alejar', 'Zoom out')}>
                <ZoomOut className="w-4 h-4" />
              </Button>
              <Button variant="secondary" onClick={() => setZoomIdx((i) => Math.min(ZOOMS.length - 1, i + 1))} aria-label={tr('Acercar', 'Zoom in')}>
                <ZoomIn className="w-4 h-4" />
              </Button>
            </div>
          )}
          <Button variant="secondary" className="hidden sm:inline-flex" onClick={openNewTab} disabled={!objectUrl && !file.url}>
            <ExternalLink className="w-4 h-4" /> {tr('Abrir aparte', 'Open in new tab')}
          </Button>
          <Button className="flex-1 sm:flex-none sm:ml-auto" onClick={download} disabled={!objectUrl && !file.url}>
            <Download className="w-4 h-4" /> {tr('Descargar', 'Download')}
          </Button>
        </div>
      }
    >
      {error ? (
        <ViewerError text={tr('No pudimos abrir el archivo. Intenta descargarlo.', 'The file could not be opened. Try downloading it.')} />
      ) : !blob ? (
        <ViewerLoading />
      ) : kind === 'pdf' ? (
        <PdfView blob={blob} zoom={zoom} onPages={setPages} />
      ) : kind === 'image' && objectUrl ? (
        <div className="overflow-auto">
          <img
            src={objectUrl}
            alt={file.name}
            style={{ width: `${zoom * 100}%`, maxWidth: zoom <= 1 ? 'min(100%, 760px)' : 'none' }}
            className="mx-auto rounded-xl animate-rise-in"
          />
        </div>
      ) : kind === 'xml' && textBody != null ? (
        <XmlView xml={textBody} />
      ) : kind === 'text' && textBody != null ? (
        <pre className="text-sm leading-relaxed font-mono whitespace-pre-wrap break-words rounded-2xl bg-[var(--glass-bg-subtle)] p-3">
          {textBody}
        </pre>
      ) : (
        <div className="py-14 flex flex-col items-center gap-3 text-center text-sm text-[var(--text-muted)]">
          <FileQuestion className="w-10 h-10" />
          <p className="max-w-xs">{tr('Este tipo de archivo no se puede ver aquí. Descárgalo para abrirlo.', 'This file type cannot be shown here. Download it to open it.')}</p>
        </div>
      )}
    </Sheet>
  );
};

/** Mount once: shows whatever openFileViewer() asked for. */
export const FileViewerRoot: React.FC = () => {
  const file = useSyncExternalStore(subscribeFileViewer, getViewerFile, getViewerFile);
  if (!file) return null;
  return <FileViewerSheet key={`${file.name}-${file.url ?? ''}`} file={file} />;
};
