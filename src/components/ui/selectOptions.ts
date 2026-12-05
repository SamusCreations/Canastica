import React from 'react';
import type { SelectGroup, SelectOption } from './Select';

/** Reads <option> / <optgroup> children (the old <select> markup) into groups. */
export function groupsFromChildren(children: React.ReactNode): SelectGroup[] {
  const loose: SelectOption[] = [];
  const groups: SelectGroup[] = [];
  const toOption = (el: React.ReactElement<{ value?: string | number; children?: React.ReactNode; disabled?: boolean }>): SelectOption => {
    const label = el.props.children;
    const text = React.Children.toArray(label)
      .filter((c) => typeof c === 'string' || typeof c === 'number')
      .join('');
    return { value: String(el.props.value ?? text), label, textValue: text || undefined, disabled: el.props.disabled };
  };
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === 'option') loose.push(toOption(child as React.ReactElement<{ value?: string; children?: React.ReactNode }>));
    else if (child.type === 'optgroup') {
      const el = child as React.ReactElement<{ label?: string; children?: React.ReactNode }>;
      const opts: SelectOption[] = [];
      React.Children.forEach(el.props.children, (c) => {
        if (React.isValidElement(c) && c.type === 'option') opts.push(toOption(c as React.ReactElement<{ value?: string; children?: React.ReactNode }>));
      });
      groups.push({ label: el.props.label, options: opts });
    } else if (child.type === React.Fragment) {
      groups.push(...groupsFromChildren((child as React.ReactElement<{ children?: React.ReactNode }>).props.children));
    }
  });
  return loose.length > 0 ? [{ options: loose }, ...groups] : groups;
}
