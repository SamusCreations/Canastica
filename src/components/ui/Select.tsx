import React from 'react';
import * as RSelect from '@radix-ui/react-select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';

/* ---------------------------------------------------------------------------
   Themed dropdown (Radix Select): same look in every browser, keyboard and
   screen-reader friendly, opens above sheets. Replaces native <select>.
   --------------------------------------------------------------------------- */

export interface SelectOption {
  value: string;
  label: React.ReactNode;
  /** Plain text used for typeahead when the label is not a string */
  textValue?: string;
  disabled?: boolean;
}

export interface SelectGroup {
  label?: string;
  options: SelectOption[];
}

// Radix does not allow "" as an item value
const EMPTY = '__empty__';
const enc = (v: string) => (v === '' ? EMPTY : v);
const dec = (v: string) => (v === EMPTY ? '' : v);

interface SelectProps {
  value: string;
  onValueChange: (value: string) => void;
  options?: SelectOption[];
  groups?: SelectGroup[];
  id?: string;
  disabled?: boolean;
  placeholder?: React.ReactNode;
  /** Smaller trigger for dense rows */
  size?: 'md' | 'sm';
  /** inline: no box, for chips and sentences ("Avisar desde +10 %") */
  variant?: 'field' | 'inline';
  className?: string;
  'aria-label'?: string;
}

const TRIGGER: Record<'md' | 'sm', string> = {
  md: 'min-h-12 rounded-xl pl-3.5 pr-3 text-[15px]',
  sm: 'min-h-9 rounded-lg pl-2.5 pr-2 text-sm',
};

export function Select({
  value,
  onValueChange,
  options,
  groups,
  id,
  disabled,
  placeholder,
  size = 'md',
  variant = 'field',
  className = '',
  ...rest
}: SelectProps) {
  const trigger =
    variant === 'inline'
      ? 'inline-flex items-center gap-1 bg-transparent font-semibold rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-avocado-500/40 disabled:opacity-60'
      : `w-full inline-flex items-center justify-between gap-2 bg-[var(--input-glass-bg)] border border-[var(--input-border)] text-[var(--text-primary)] text-left transition focus:outline-none focus:border-avocado-500 focus:ring-4 focus:ring-avocado-500/15 data-[state=open]:border-avocado-500 data-[state=open]:ring-4 data-[state=open]:ring-avocado-500/15 disabled:opacity-60 ${TRIGGER[size]}`;
  const allGroups: SelectGroup[] = groups ?? [{ options: options ?? [] }];
  return (
    <RSelect.Root value={enc(value)} onValueChange={(v) => onValueChange(dec(v))} disabled={disabled}>
      <RSelect.Trigger
        id={id}
        aria-label={rest['aria-label']}
        className={`${trigger} ${className}`}
      >
        <span className="truncate min-w-0">
          <RSelect.Value placeholder={placeholder} />
        </span>
        <RSelect.Icon className="shrink-0 opacity-70">
          <ChevronDown className={variant === 'inline' ? 'w-3 h-3' : 'w-4 h-4'} />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content
          position="popper"
          sideOffset={6}
          collisionPadding={12}
          className="z-[120] min-w-[var(--radix-select-trigger-width)] max-h-[min(var(--radix-select-content-available-height),360px)] overflow-hidden rounded-2xl bg-[var(--bg-primary)] text-[var(--text-primary)] border border-[var(--glass-border-strong)] shadow-[var(--glass-shadow-elevated)] animate-pop-menu"
        >
          <RSelect.ScrollUpButton className="flex items-center justify-center h-7 text-[var(--text-muted)]">
            <ChevronUp className="w-4 h-4" />
          </RSelect.ScrollUpButton>
          <RSelect.Viewport className="p-1.5">
            {allGroups.map((g, gi) => (
              <RSelect.Group key={g.label ?? gi}>
                {g.label && (
                  <RSelect.Label className="px-3 pt-2 pb-1 text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                    {g.label}
                  </RSelect.Label>
                )}
                {g.options.map((o) => (
                  <RSelect.Item
                    key={o.value}
                    value={enc(o.value)}
                    disabled={o.disabled}
                    textValue={o.textValue ?? (typeof o.label === 'string' ? o.label : o.value)}
                    className="relative flex items-center gap-2 min-h-10 pl-3 pr-9 rounded-xl text-[15px] cursor-pointer select-none outline-none data-[highlighted]:bg-avocado-50 data-[highlighted]:text-avocado-800 dark:data-[highlighted]:bg-avocado-500/15 dark:data-[highlighted]:text-avocado-100 data-[state=checked]:font-semibold data-[disabled]:opacity-40"
                  >
                    <RSelect.ItemText>{o.label}</RSelect.ItemText>
                    <RSelect.ItemIndicator className="absolute right-3 text-avocado-600 dark:text-avocado-300">
                      <Check className="w-4 h-4" />
                    </RSelect.ItemIndicator>
                  </RSelect.Item>
                ))}
              </RSelect.Group>
            ))}
          </RSelect.Viewport>
          <RSelect.ScrollDownButton className="flex items-center justify-center h-7 text-[var(--text-muted)]">
            <ChevronDown className="w-4 h-4" />
          </RSelect.ScrollDownButton>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  );
}

