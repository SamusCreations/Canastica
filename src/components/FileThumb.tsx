import React, { useEffect, useRef, useState } from 'react';
import { FileCode2, FileText, Loader2, Maximize2 } from 'lucide-react';
import { tr } from '../lib/i18n';
import { viewerKind } from '../lib/fileViewer';
import { parseInvoiceHeader } from '../lib/invoiceHeader';

interface FileThumbProps {
  /** URL now, or a function that gets one (signed links are created on demand) */
  source: string | (() => Promise<string | null>);
  name: string;
  mime?: string;
  onOpen: (url: string) => void;
  /** Large tile (main receipt) or small tile (extra files) */
  size?: 'lg' | 'sm';
}

/** First page of a PDF as an image (data URL), drawn on its own canvas so two renders never collide. */
async function renderPdfFirstPage(url: string, width: number): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`http-${res.status}`);
  const data = new Uint8Array(await res.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale: (width / base.width) * dpr });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    void task.destroy();
  }
}

/** Preview tile of a receipt file (first PDF page, photo or e-invoice summary). Tap to open it full size. */
export const FileThumb: React.FC<FileThumbProps> = ({ source, name, mime, onOpen, size = 'lg' }) => {
  const kind = viewerKind({ name, mime, url: typeof source === 'string' ? source : undefined });
  const [url, setUrl] = useState<string | null>(typeof source === 'string' ? source : null);
  const [failed, setFailed] = useState(false);
  const [xmlInfo, setXmlInfo] = useState<{ issuer: string; total: string } | null>(null);
  const [pdfImage, setPdfImage] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);

  // Resolve the link once per file (the parent may pass a new function on every render)
  const sourceRef = useRef(source);
  useEffect(() => {
    sourceRef.current = source;
  });
  useEffect(() => {
    const src = sourceRef.current;
    if (typeof src === 'string') return;
    let active = true;
    src()
      .then((u) => active && (u ? setUrl(u) : setFailed(true)))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [name]);

  useEffect(() => {
    if (!url) return;
    let active = true;
    if (kind === 'pdf') {
      // Hidden or not yet laid out boxes measure 0: use a sensible width instead
      const measured = boxRef.current?.clientWidth ?? 0;
      const width = Math.min(560, measured >= 120 ? measured : 420);
      // One retry: the first load sometimes fails while the signed link or the worker warm up
      renderPdfFirstPage(url, width)
        .catch(() => new Promise<string>((r) => setTimeout(r, 800)).then(() => renderPdfFirstPage(url, width)))
        .then((img) => active && setPdfImage(img))
        .catch(() => active && setFailed(true));
    }
    if (kind === 'xml') {
      fetch(url)
        .then((r) => r.text())
        .then((xml) => {
          const h = parseInvoiceHeader(xml);
          if (active && h) setXmlInfo({ issuer: h.issuerTradeName || h.issuerName, total: `${h.currency} ${h.total.toLocaleString()}` });
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [url, kind]);

  const big = size === 'lg';
  const frame = `relative w-full overflow-hidden rounded-xl bg-white dark:bg-[var(--glass-bg-subtle)] border border-[var(--glass-border)] ${
    big ? 'min-h-40' : 'h-28'
  }`;

  return (
    <button
      type="button"
      disabled={!url}
      onClick={() => url && onOpen(url)}
      className="group block w-full text-left disabled:cursor-wait"
      title={tr('Toca para ampliar', 'Tap to expand')}
    >
      <div ref={boxRef} className={frame}>
        {(!url || (kind === 'pdf' && !pdfImage)) && !failed && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--text-muted)]" />
          </div>
        )}
        {url && kind === 'image' && (
          <img src={url} alt={name} className={`w-full object-contain ${big ? 'max-h-[60vh]' : 'h-full'}`} />
        )}
        {pdfImage && !failed && (
          <img src={pdfImage} alt={name} className={`w-full ${big ? '' : 'h-full object-cover object-top'}`} />
        )}
        {((url && kind === 'xml') || failed || (url && kind !== 'image' && kind !== 'pdf' && kind !== 'xml')) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 p-3 text-center text-avocado-700 dark:text-avocado-300">
            {kind === 'xml' ? <FileCode2 className="w-8 h-8" /> : <FileText className="w-8 h-8" />}
            <span className="text-sm font-semibold">{kind === 'xml' ? tr('Factura electrónica', 'E-invoice') : name}</span>
            {xmlInfo && (
              <span className="text-xs text-[var(--text-muted)]">
                {xmlInfo.issuer} · {xmlInfo.total}
              </span>
            )}
          </div>
        )}
        <span className="absolute right-2 top-2 w-8 h-8 rounded-full bg-black/55 text-white flex items-center justify-center opacity-80 group-hover:opacity-100 transition">
          <Maximize2 className="w-4 h-4" />
        </span>
      </div>
      {!big && <span className="block mt-1 text-xs font-medium truncate text-[var(--text-secondary)]">{name}</span>}
    </button>
  );
};
