import React, { useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { DayPicker } from 'react-day-picker';
import { enUS, es } from 'react-day-picker/locale';
import 'react-day-picker/style.css';
import { CalendarDays } from 'lucide-react';
import type { LanguageCode } from '../../types/grocery';
import { getAppLanguage } from '../../lib/i18n';

/* ---------------------------------------------------------------------------
   Themed date field: a button that opens a calendar (react-day-picker) in a
   popover. Value in and out is "YYYY-MM-DD", like <input type="date">.
   --------------------------------------------------------------------------- */

const toDate = (iso: string | undefined) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : undefined);
const toIso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

interface DateInputProps {
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  max?: string;
  id?: string;
  disabled?: boolean;
  lang?: LanguageCode;
  /** Smaller trigger for dense toolbars */
  size?: 'md' | 'sm';
  className?: string;
  'aria-label'?: string;
}

export const DateInput: React.FC<DateInputProps> = ({
  value,
  onChange,
  min,
  max,
  id,
  disabled,
  lang = getAppLanguage(),
  size = 'md',
  className = '',
  ...rest
}) => {
  const [open, setOpen] = useState(false);
  const selected = toDate(value);
  const minDate = toDate(min);
  const maxDate = toDate(max);
  const en = lang === 'en';
  const label = selected
    ? selected.toLocaleDateString(en ? 'en-US' : 'es-CR', { day: 'numeric', month: 'short', year: 'numeric' })
    : en
      ? 'Pick a date'
      : 'Elegir fecha';
  const [today] = useState(() => new Date());
  const todayAllowed = (!minDate || toIso(today) >= toIso(minDate)) && (!maxDate || toIso(today) <= toIso(maxDate));

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        id={id}
        disabled={disabled}
        aria-label={rest['aria-label']}
        className={`w-full inline-flex items-center gap-2 bg-[var(--input-glass-bg)] border border-[var(--input-border)] text-[var(--text-primary)] text-left transition focus:outline-none focus:border-avocado-500 focus:ring-4 focus:ring-avocado-500/15 data-[state=open]:border-avocado-500 data-[state=open]:ring-4 data-[state=open]:ring-avocado-500/15 disabled:opacity-60 ${
          size === 'sm' ? 'min-h-9 rounded-lg px-2.5 text-sm' : 'min-h-12 rounded-xl px-3.5 text-[15px]'
        } ${className}`}
      >
        <CalendarDays className="w-4 h-4 shrink-0 text-avocado-600 dark:text-avocado-400" />
        <span className={`truncate ${selected ? '' : 'text-[var(--text-muted)]'}`}>{label}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={6}
          collisionPadding={12}
          align="start"
          className="canastica-calendar z-[120] rounded-2xl bg-[var(--bg-primary)] text-[var(--text-primary)] border border-[var(--glass-border-strong)] shadow-[var(--glass-shadow-elevated)] p-3 animate-pop-menu"
        >
          <DayPicker
            mode="single"
            locale={en ? enUS : es}
            selected={selected}
            defaultMonth={selected ?? maxDate ?? today}
            onSelect={(d) => {
              if (!d) return;
              onChange(toIso(d));
              setOpen(false);
            }}
            disabled={[...(minDate ? [{ before: minDate }] : []), ...(maxDate ? [{ after: maxDate }] : [])]}
            startMonth={minDate}
            endMonth={maxDate ?? new Date(today.getFullYear() + 1, 11)}
            captionLayout="dropdown"
            showOutsideDays
          />
          <div className="flex justify-end gap-2 pt-2 mt-1 border-t border-[var(--glass-border)]">
            <button
              type="button"
              disabled={!todayAllowed}
              onClick={() => {
                onChange(toIso(today));
                setOpen(false);
              }}
              className="min-h-9 px-3 rounded-lg text-sm font-semibold text-avocado-700 dark:text-avocado-300 hover:bg-[var(--glass-bg-hover)] disabled:opacity-40"
            >
              {en ? 'Today' : 'Hoy'}
            </button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};
