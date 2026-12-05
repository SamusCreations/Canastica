import React from 'react';
import { FileText } from 'lucide-react';
import { InboundFile } from '../services/inboundInvoicesService';
import { tr } from '../lib/i18n';

interface InvoiceFilesListProps {
  files: InboundFile[];
  onOpen: (file: InboundFile, download: boolean) => void;
  compact?: boolean;
}

/** Original files of an email invoice (XML, Hacienda response, PDF) as chips; tap opens the viewer. */
export const InvoiceFilesList: React.FC<InvoiceFilesListProps> = ({ files, onOpen, compact }) => {
  if (files.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-1.5 ${compact ? 'mt-1' : 'mt-2'}`}>
      {files.map((f) => (
        <button
          key={f.part}
          onClick={() => onOpen(f, false)}
          title={f.name}
          aria-label={`${tr('Abrir', 'Open')} ${f.label}`}
          className="min-h-[32px] px-2.5 rounded-lg liquid-glass liquid-glass-interactive text-[11px] font-semibold flex items-center gap-1"
        >
          <FileText className="w-3.5 h-3.5 shrink-0" /> {f.label}
        </button>
      ))}
    </div>
  );
};
