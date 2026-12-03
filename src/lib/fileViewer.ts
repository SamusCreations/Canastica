// ============================================================================
// In-app file viewer: any screen can open a PDF, image or XML without leaving
// the app. The viewer itself is mounted once (FileViewerRoot).
// ============================================================================

export interface ViewerFile {
  /** Signed URL, blob URL or data URL */
  url?: string;
  /** Raw content, when it's already in memory */
  blob?: Blob;
  /** File name shown in the header and used when downloading */
  name: string;
  /** MIME type, if known (otherwise guessed from the name or URL) */
  mime?: string;
  /** URL that forces a download (e.g. a signed URL with download=name) */
  downloadUrl?: string;
}

export type ViewerKind = 'pdf' | 'image' | 'xml' | 'text' | 'other';

let current: ViewerFile | null = null;
const listeners = new Set<() => void>();

export function openFileViewer(file: ViewerFile): void {
  current = file;
  listeners.forEach((l) => l());
}

export function closeFileViewer(): void {
  current = null;
  listeners.forEach((l) => l());
}

export function subscribeFileViewer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getViewerFile = () => current;

const EXT_KIND: Record<string, ViewerKind> = {
  pdf: 'pdf',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  gif: 'image',
  webp: 'image',
  avif: 'image',
  bmp: 'image',
  svg: 'image',
  heic: 'image',
  xml: 'xml',
  txt: 'text',
  csv: 'text',
  json: 'text',
  md: 'text',
  log: 'text',
};

/** Guesses how to show a file from its MIME type, name or URL. */
export function viewerKind(file: Pick<ViewerFile, 'mime' | 'name' | 'url'>): ViewerKind {
  const mime = (file.mime ?? '').toLowerCase();
  const fromData = file.url?.startsWith('data:') ? file.url.slice(5).split(/[;,]/)[0] : '';
  const type = mime || fromData;
  if (type === 'application/pdf') return 'pdf';
  if (type.startsWith('image/')) return 'image';
  if (/xml/.test(type)) return 'xml';
  if (type.startsWith('text/') || type === 'application/json') return 'text';
  const ext = (/\.([a-z0-9]+)(?:$|\?)/i.exec(file.name)?.[1] ?? /\.([a-z0-9]+)(?:$|\?)/i.exec(file.url?.split('?')[0] ?? '')?.[1] ?? '').toLowerCase();
  return EXT_KIND[ext] ?? (file.url?.startsWith('data:image') ? 'image' : 'other');
}
