import React from 'react';
import { Select } from './ui/Select';
import { useLang } from '../lib/i18n';
import { User, Users } from 'lucide-react';
import type { HouseholdMember } from '../types/grocery';

interface AssigneeSelectProps {
  members: HouseholdMember[];
  isShared: boolean;
  /** Owner of a personal item */
  assignedTo?: string;
  /** 'shared' or a member id */
  onChange: (value: string) => void;
  className?: string;
}

/** Who pays for a receipt line: the whole household, or one specific member. */
export const AssigneeSelect: React.FC<AssigneeSelectProps> = ({
  members,
  isShared,
  assignedTo,
  onChange,
  className = '',
}) => {
  const en = useLang() === 'en';
  const value = isShared ? 'shared' : assignedTo ?? '';
  return (
    <label
      className={`relative px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1 shrink-0 ${
        isShared
          ? 'bg-avocado-500/15 text-avocado-600 dark:text-avocado-400'
          : 'bg-purple-500/15 text-purple-600 dark:text-purple-400'
      } ${className}`}
    >
      {isShared ? <Users className="w-3 h-3" /> : <User className="w-3 h-3" />}
      <Select
        variant="inline"
        value={value}
        onValueChange={onChange}
        className="max-w-[8.5rem] text-[10px]"
        aria-label={en ? 'Assign item' : 'Asignar producto'}
        options={[
          { value: 'shared', label: en ? 'Shared (household)' : 'Compartido (hogar)' },
          ...members.map((m) => ({ value: m.id, label: `Personal: ${m.name.split(' ')[0]}` })),
        ]}
      />
    </label>
  );
};
