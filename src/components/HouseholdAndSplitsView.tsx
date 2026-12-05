import React, { useState } from 'react';
import { tr } from '../lib/i18n';
import { Select } from './ui/Select';
import {
  ArrowRight,
  History,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crown,
  Plus,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { Button, Field, TextInput } from './ui/Form';
import {
  ExpenseSettlement,
  Household,
  Purchase,
  SupermarketStore,
  UserRole,
} from '../types/grocery';
import { formatCurrency } from '../utils/formatters';
import { getCurrentMonthPrefix } from '../utils/dates';
import { Avatar } from './Avatar';
import { HouseholdActivityView } from './HouseholdActivityView';
import type { HouseholdActivityEntry } from '../services/householdRepository';
import { SettleSheet, type SettleDetails } from './SettleSheet';
import { AssigneeSelect } from './AssigneeSelect';

interface HouseholdAndSplitsViewProps {
  mode?: 'demo' | 'cloud';
  household: Household;
  currentMemberId: string;
  purchases: Purchase[];
  settlements: ExpenseSettlement[];
  onSwitchCurrentMember: (memberId: string) => void;
  onUpdateMemberRole: (memberId: string, role: UserRole) => void;
  onAddMember: (name: string, email: string) => void;
  onJoinHousehold?: (inviteCode: string) => Promise<string | null>;
  onCreateSupermarket: (store: Omit<SupermarketStore, 'id'>) => void;
  onOpenSettings?: () => void;
  /** 'shared' or the id of the member the item belongs to */
  onAssignItem: (purchaseId: string, itemId: string, assignee: string) => void;
  onRecordSettlement: (fromMemberId: string, toMemberId: string, amount: number, details: SettleDetails) => void;
  loadActivity?: (() => Promise<HouseholdActivityEntry[]>) | null;
}

export const HouseholdAndSplitsView: React.FC<HouseholdAndSplitsViewProps> = ({
  mode = 'demo',
  household,
  currentMemberId,
  purchases,
  settlements,
  onSwitchCurrentMember,
  onUpdateMemberRole,
  onAddMember,
  onJoinHousehold,
  onOpenSettings,
  onAssignItem,
  onRecordSettlement,
  loadActivity = null,
}) => {
  const [subTab, setSubTab] = useState<'splits' | 'settings' | 'activity'>('splits');
  const [itemPage, setItemPage] = useState(0);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [newMemberName, setNewMemberName] = useState('');
  const [newMemberEmail, setNewMemberEmail] = useState('');
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joinStatusMsg, setJoinStatusMsg] = useState<string | null>(null);

  // Quick custom supermarket creator

  const cur = household.currency;
  const currentMember =
    household.members.find((m) => m.id === currentMemberId) || household.members[0];
  const isAdmin = currentMember.role === 'admin';

  const octPurchases = purchases.filter((p) => p.purchaseDate.startsWith(getCurrentMonthPrefix()));
  const memberCount = Math.max(1, household.members.length);

  let totalSharedPool = 0;
  const paidByMember = new Map<string, number>();
  const personalByMember = new Map<string, number>();

  for (const m of household.members) {
    paidByMember.set(m.id, 0);
    personalByMember.set(m.id, 0);
  }

  for (const purchase of octPurchases) {
    paidByMember.set(
      purchase.createdBy,
      (paidByMember.get(purchase.createdBy) || 0) + purchase.totalAmount
    );

    const itemsSum = purchase.items.reduce((s, i) => s + i.totalPrice, 0);
    const scaleFactor = itemsSum > 0 ? purchase.totalAmount / itemsSum : 1;

    for (const item of purchase.items) {
      const effectiveCost = item.totalPrice * scaleFactor;
      if (item.isShared) {
        totalSharedPool += effectiveCost;
      } else {
        const owner =
          item.assignedTo && personalByMember.has(item.assignedTo) ? item.assignedTo : purchase.createdBy;
        personalByMember.set(owner, (personalByMember.get(owner) || 0) + effectiveCost);
      }
    }
  }

  const equalSharedSharePerMember = totalSharedPool / memberCount;

  const netBalanceByMember = new Map<string, number>();
  for (const m of household.members) {
    const totalPaid = paidByMember.get(m.id) || 0;
    const personalResponsibility = personalByMember.get(m.id) || 0;
    const totalResponsibility = equalSharedSharePerMember + personalResponsibility;
    let net = totalPaid - totalResponsibility;

    for (const s of settlements) {
      if (s.fromMemberId === m.id) net += s.amount;
      if (s.toMemberId === m.id) net -= s.amount;
    }
    netBalanceByMember.set(m.id, Math.round(net));
  }

  const debtors = household.members
    .map((m) => ({ member: m, balance: netBalanceByMember.get(m.id) || 0 }))
    .filter((x) => x.balance < -100)
    .sort((a, b) => a.balance - b.balance);

  const creditors = household.members
    .map((m) => ({ member: m, balance: netBalanceByMember.get(m.id) || 0 }))
    .filter((x) => x.balance > 100)
    .sort((a, b) => b.balance - a.balance);

  const suggestedTransfers: {
    fromId: string;
    fromName: string;
    toId: string;
    toName: string;
    amount: number;
  }[] = [];

  const [settling, setSettling] = useState<(typeof suggestedTransfers)[number] | null>(null);

  const dCopy = debtors.map((d) => ({ ...d, rem: Math.abs(d.balance) }));
  const cCopy = creditors.map((c) => ({ ...c, rem: c.balance }));

  let dIdx = 0;
  let cIdx = 0;
  while (dIdx < dCopy.length && cIdx < cCopy.length) {
    const payAmt = Math.min(dCopy[dIdx].rem, cCopy[cIdx].rem);
    if (payAmt > 100) {
      suggestedTransfers.push({
        fromId: dCopy[dIdx].member.id,
        fromName: dCopy[dIdx].member.name,
        toId: cCopy[cIdx].member.id,
        toName: cCopy[cIdx].member.name,
        amount: Math.round(payAmt),
      });
    }
    dCopy[dIdx].rem -= payAmt;
    cCopy[cIdx].rem -= payAmt;
    if (dCopy[dIdx].rem <= 100) dIdx++;
    if (cCopy[cIdx].rem <= 100) cIdx++;
  }

  // Flatten October items for paginated Shared vs Personal classification (no scrollbar!)
  const allOctItems = octPurchases.flatMap((p) =>
    p.items.map((item) => ({
      purchaseId: p.id,
      supermarket: p.supermarket,
      buyerId: p.createdBy,
      item,
    }))
  );
  const itemsPerPage = 5;
  const totalPages = Math.max(1, Math.ceil(allOctItems.length / itemsPerPage));
  const paginatedItems = allOctItems.slice(
    itemPage * itemsPerPage,
    (itemPage + 1) * itemsPerPage
  );

  const isCloud = mode === 'cloud';
  const inviteUrl = `${window.location.origin}${window.location.pathname}?join=${encodeURIComponent(
    household.inviteCode
  )}`;

  const handleCopyInvite = async () => {
    const text = tr(
      `Únete a nuestro hogar "${household.name}" en Canastica: ${inviteUrl} (código ${household.inviteCode})`,
      `Join our household "${household.name}" on Canastica: ${inviteUrl} (code ${household.inviteCode})`
    );
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Canastica', text, url: inviteUrl });
        return;
      } catch {
        // user cancelled the share sheet; fall back to copying
      }
    }
    try {
      await navigator.clipboard?.writeText(inviteUrl);
    } catch {
      // clipboard blocked; the code is still visible on screen
    }
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2000);
  };

  const [joinBusy, setJoinBusy] = useState(false);
  const handleJoin = async () => {
    const code = joinCodeInput.trim();
    if (!code) return;
    if (!onJoinHousehold || !isCloud) {
      setJoinStatusMsg(tr(`¡Conectado al hogar ${code}!`, `Joined household ${code}!`));
      setJoinCodeInput('');
      setTimeout(() => setJoinStatusMsg(null), 3000);
      return;
    }
    setJoinBusy(true);
    const err = await onJoinHousehold(code);
    setJoinBusy(false);
    setJoinStatusMsg(err ?? tr('¡Listo! Ya eres parte del hogar.', 'Done! You are now part of the household.'));
    if (!err) setJoinCodeInput('');
    setTimeout(() => setJoinStatusMsg(null), 4000);
  };

  return (
    <div className="stagger space-y-3.5">
      {/* Top Minimalist Segmented Navigation & Invite Code Bar */}
      <div className="liquid-glass rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="liquid-glass-subtle rounded-lg p-1 grid grid-cols-3 gap-1 w-full sm:w-auto">
          <button
            onClick={() => setSubTab('splits')}
            className={`min-h-[40px] px-3 py-1.5 rounded-md text-sm font-bold flex items-center justify-center gap-1.5 transition ${
              subTab === 'splits'
                ? 'liquid-lens-btn text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Wallet className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">{tr('Saldos', 'Balances')}</span>
            <span className="hidden sm:inline">{tr('Saldos', 'Balances')}</span>
          </button>
          <button
            onClick={() => setSubTab('settings')}
            className={`min-h-[40px] px-3 py-1.5 rounded-md text-sm font-bold flex items-center justify-center gap-1.5 transition ${
              subTab === 'settings'
                ? 'liquid-lens-btn text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span className="sm:hidden">{tr('Miembros', 'Members')} ({household.members.length})</span>
            <span className="hidden sm:inline">{tr('Miembros', 'Members')} ({household.members.length})</span>
          </button>
          <button
            onClick={() => setSubTab('activity')}
            className={`min-h-[40px] px-3 py-1.5 rounded-md text-sm font-bold flex items-center justify-center gap-1.5 transition ${
              subTab === 'activity'
                ? 'liquid-lens-btn text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <History className="w-3.5 h-3.5 shrink-0" />
            {tr('Historial', 'Activity')}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--text-muted)] hidden sm:inline">
            {tr('Cuota:', 'Share:')} <strong>{formatCurrency(equalSharedSharePerMember, cur)}</strong>/{tr('miembro', 'member')}
          </span>
          <button
            onClick={() => void handleCopyInvite()}
            className="liquid-glass-subtle liquid-glass-interactive px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 text-avocado-600 dark:text-avocado-400"
          >
            <span>{tr('Código:', 'Code:')} {household.inviteCode}</span>
            {copiedInvite ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* ====================================================================
          SUB-VIEW 1: División de Gastos y Saldos (Zero Scrollbars!)
          ==================================================================== */}
      {subTab === 'splits' && (
        <div className="space-y-3.5 animate-spring-in">
          {/* 4 Member Balance Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {household.members.map((member) => {
              const paid = paidByMember.get(member.id) || 0;
              const personal = personalByMember.get(member.id) || 0;
              const net = netBalanceByMember.get(member.id) || 0;

              return (
                <div
                  key={member.id}
                  className="liquid-glass rounded-xl p-3.5 flex flex-col justify-between gap-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar name={member.name} src={member.avatarUrl} color={member.accentColor} className="w-9 h-9" />
                      <div className="min-w-0">
                        <h3 className="text-xs font-bold truncate">{member.name}</h3>
                        <span className="text-[10px] font-semibold text-[var(--text-muted)] block">
                          {member.role === 'admin' ? tr('Administrador', 'Admin') : tr('Miembro', 'Member')}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1 text-[11px] pt-2 border-t border-[var(--glass-border)]">
                    <div className="flex justify-between text-[var(--text-secondary)]">
                      <span>{tr('Pagó:', 'Paid:')}</span>
                      <span className="font-mono font-bold">{formatCurrency(paid, cur)}</span>
                    </div>
                    <div className="flex justify-between text-[var(--text-muted)]">
                      <span>{tr('Cuota compartida:', 'Shared part:')}</span>
                      <span className="font-mono">
                        {formatCurrency(equalSharedSharePerMember, cur)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[var(--text-muted)]">
                      <span>{tr('Personales:', 'Personal items:')}</span>
                      <span className="font-mono text-purple-600 dark:text-purple-400">
                        {formatCurrency(personal, cur)}
                      </span>
                    </div>
                  </div>

                  <div
                    className={`rounded-lg py-1.5 px-2 text-center font-mono text-xs font-extrabold ${
                      net > 100
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : net < -100
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-500/10 text-[var(--text-muted)]'
                    }`}
                  >
                    {net > 100
                      ? `${tr('A favor', 'Owed')} +${formatCurrency(net, cur)}`
                      : net < -100
                      ? `${tr('Debe', 'Owes')} −${formatCurrency(Math.abs(net), cur)}`
                      : tr('Al día', 'Settled')}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Settlements + Paginated Item Classification (No Nested Scrollbar!) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
            <div className="lg:col-span-5 liquid-glass rounded-xl p-4 space-y-3">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-avocado-600 dark:text-avocado-400">
                  {tr('Quién le debe a quién', 'Who owes whom')}
                </h3>
                <p className="hidden sm:block text-[11px] text-[var(--text-muted)] mt-0.5">
                  {tr('Pagos para quedar a mano', 'Payments to settle up')}
                </p>
              </div>

              {suggestedTransfers.length === 0 ? (
                <div className="p-3 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2 font-semibold">
                  <CheckCircle2 className="w-4 h-4" /> {tr('¡Todos están al día!', 'Everyone is settled!')}
                </div>
              ) : (
                <div className="space-y-2">
                  {suggestedTransfers.map((transfer, i) => (
                    <div
                      key={i}
                      className="liquid-glass-subtle rounded-xl p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="text-xs flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-rose-600 dark:text-rose-400">
                          {transfer.fromName.split(' ')[0]}
                        </span>
                        <ArrowRight className="w-3 h-3 text-[var(--text-muted)]" />
                        <span className="font-bold text-emerald-600 dark:text-emerald-400">
                          {transfer.toName.split(' ')[0]}
                        </span>
                        <span className="font-mono font-extrabold text-xs ml-1">
                          {formatCurrency(transfer.amount, cur)}
                        </span>
                      </div>
                      <button
                        onClick={() => setSettling(transfer)}
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold transition shrink-0"
                      >
                        {tr('Liquidar', 'Settle')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {settling && (
                <SettleSheet
                  fromName={settling.fromName}
                  toName={settling.toName}
                  amount={settling.amount}
                  currency={cur}
                  onCancel={() => setSettling(null)}
                  onConfirm={(details) => {
                    onRecordSettlement(settling.fromId, settling.toId, settling.amount, details);
                    setSettling(null);
                  }}
                />
              )}
            </div>

            {/* Paginated Shared vs Personal Item Classifier */}
            <div className="lg:col-span-7 liquid-glass rounded-xl p-4 flex flex-col justify-between space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider">
                    {tr('Compartido o personal', 'Shared or personal')}
                  </h3>
                  <p className="hidden sm:block text-[11px] text-[var(--text-muted)]">
                    {tr('Toca un producto para cambiarlo', 'Tap an item to change it')}
                  </p>
                </div>

                {/* Clean Pagination Controls */}
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    onClick={() => setItemPage((p) => Math.max(0, p - 1))}
                    disabled={itemPage === 0}
                    className="p-1 rounded-md liquid-glass-subtle liquid-glass-interactive disabled:opacity-40"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[11px] font-mono text-[var(--text-muted)]">
                    {itemPage + 1}/{totalPages}
                  </span>
                  <button
                    onClick={() => setItemPage((p) => Math.min(totalPages - 1, p + 1))}
                    disabled={itemPage >= totalPages - 1}
                    className="p-1 rounded-md liquid-glass-subtle liquid-glass-interactive disabled:opacity-40"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {paginatedItems.map(({ purchaseId, buyerId, item }) => {
                  const buyer = household.members.find((m) => m.id === buyerId);
                  return (
                    <div
                      key={item.id}
                      className="liquid-glass-subtle rounded-lg px-3 py-1.5 flex items-center justify-between text-xs"
                    >
                      <div className="min-w-0 pr-2 flex items-center gap-2">
                        <span className="font-semibold truncate">{item.normalizedName}</span>
                        <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                          {formatCurrency(item.totalPrice, cur)} • {buyer?.name.split(' ')[0]}
                        </span>
                      </div>
                      <AssigneeSelect
                        members={household.members}
                        isShared={item.isShared}
                        assignedTo={item.assignedTo ?? buyer?.id}
                        onChange={(value) => onAssignItem(purchaseId, item.id, value)}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
          SUB-VIEW 2: Miembros, Presupuesto y Comercios (Zero Scrollbars!)
          ==================================================================== */}
      {subTab === 'activity' && (
        <HouseholdActivityView members={household.members} loadActivity={loadActivity} />
      )}

      {subTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 animate-spring-in">
          {/* Left: Members & Active User Switcher (7 cols) */}
          <div className="lg:col-span-7 liquid-glass rounded-xl p-4 flex flex-col justify-between space-y-3">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2">
                <Users className="w-4 h-4 text-avocado-600 dark:text-avocado-400" />
                {tr('Miembros y roles', 'Members and roles')}
              </h3>
              <p className="text-xs text-[var(--text-muted)]">
                {isCloud
                  ? tr('Los admins cambian presupuesto y roles', 'Admins change budget and roles')
                  : tr('Cambia de usuario o de rol', 'Switch user or role')}
              </p>
            </div>

            <div className="space-y-2">
              {household.members.map((m) => {
                const isCurrent = m.id === currentMemberId;
                return (
                  <div
                    key={m.id}
                    className={`liquid-glass-subtle rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2 border ${
                      isCurrent
                        ? 'border-avocado-500/50 bg-avocado-500/5'
                        : 'border-[var(--glass-border)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Avatar name={m.name} src={m.avatarUrl} color={m.accentColor} className="w-8 h-8" />
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold">{m.name}</span>
                          {isCurrent && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.2 rounded-full bg-avocado-500/15 text-avocado-600 dark:text-avocado-400">
                              Activo
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)]">{m.email}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {isAdmin ? (
                        <Select
                          size="sm"
                          className="w-36 text-xs font-bold"
                          value={m.role}
                          onValueChange={(v) => onUpdateMemberRole(m.id, v as UserRole)}
                          aria-label={`${tr('Rol de', 'Role of')} ${m.name}`}
                          options={[
                            { value: 'admin', label: household.language === 'en' ? 'Admin' : 'Administrador' },
                            { value: 'member', label: household.language === 'en' ? 'Member' : 'Miembro' },
                          ]}
                        />
                      ) : (
                        <span className="text-[11px] font-bold px-2 py-1 rounded-lg bg-slate-500/10 flex items-center gap-1">
                          {m.role === 'admin' && <Crown className="w-3 h-3 text-amber-500" />}
                          {m.role === 'admin' ? 'Admin' : 'Miembro'}
                        </span>
                      )}

                      {!isCurrent && !isCloud && (
                        <button
                          onClick={() => onSwitchCurrentMember(m.id)}
                          className="liquid-glass liquid-glass-interactive px-2.5 py-1 rounded-lg text-xs font-bold text-avocado-600 dark:text-avocado-400"
                        >
                          Usar perfil
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Invite / Add New Household Member */}
            {isCloud ? (
              <div className="pt-3 border-t border-[var(--glass-border)] space-y-2.5">
                <label className="text-sm font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                  <UserPlus className="w-4 h-4 text-avocado-600 dark:text-avocado-400" /> {tr('Invitar a alguien', 'Invite someone')}
                </label>
                <p className="text-xs text-[var(--text-muted)]">
                  {tr('Comparte el enlace o el código para que se una.', 'Share the link or the code so they can join.')}
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 min-h-[44px] px-3 rounded-xl liquid-glass-subtle flex items-center font-mono text-base font-bold tracking-wider">
                    {household.inviteCode}
                  </code>
                  <button
                    onClick={() => void handleCopyInvite()}
                    className="liquid-lens-btn min-h-[44px] px-4 rounded-xl text-sm font-bold flex items-center gap-1.5 shrink-0"
                  >
                    {copiedInvite ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    {copiedInvite ? tr('Copiado', 'Copied') : tr('Compartir', 'Share')}
                  </button>
                </div>
              </div>
            ) : (
            <div className="pt-2.5 border-t border-[var(--glass-border)] space-y-2">
              <label className="text-xs font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
                <UserPlus className="w-3.5 h-3.5 text-avocado-600 dark:text-avocado-400" /> {tr('Agregar miembro', 'Add member')}
              </label>
              <form
                className="grid sm:grid-cols-[1fr_1fr_auto] gap-2 sm:items-end"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!isAdmin || !newMemberName.trim()) return;
                  onAddMember(
                    newMemberName.trim(),
                    newMemberEmail.trim() || `${newMemberName.toLowerCase().replace(/\s+/g, '')}@canastica.cr`
                  );
                  setNewMemberName('');
                  setNewMemberEmail('');
                }}
              >
                <Field label={tr('Nombre', 'Name')}>
                  {(id) => (
                    <TextInput
                      id={id}
                      disabled={!isAdmin}
                      value={newMemberName}
                      onChange={(e) => setNewMemberName(e.target.value)}
                      placeholder={tr('Ej. Lucas Solís', 'E.g. Alex Smith')}
                      enterKeyHint="next"
                    />
                  )}
                </Field>
                <Field label={tr('Correo (opcional)', 'Email (optional)')}>
                  {(id) => (
                    <TextInput
                      id={id}
                      type="email"
                      inputMode="email"
                      disabled={!isAdmin}
                      value={newMemberEmail}
                      onChange={(e) => setNewMemberEmail(e.target.value)}
                      placeholder="lucas@hogar.cr"
                      enterKeyHint="done"
                    />
                  )}
                </Field>
                <Button type="submit" disabled={!isAdmin || !newMemberName.trim()} className="min-h-12">
                  <Plus className="w-4 h-4" /> {tr('Añadir', 'Add')}
                </Button>
              </form>
            </div>
            )}
          </div>

          {/* Right: join another household + shortcut to settings (5 cols) */}
          <div className="lg:col-span-5 space-y-4">
            <div className="card p-5 space-y-4">
              <div>
                <h3 className="font-bold">{tr('Unirse a otro hogar', 'Join another household')}</h3>
                <p className="text-sm text-[var(--text-muted)]">{tr('Pide el código a alguien de ese hogar.', 'Ask someone in that household for the code.')}</p>
              </div>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleJoin();
                }}
              >
                <Field label={tr('Código de invitación', 'Invite code')} hint={tr('Tiene la forma GLS-XXXXX.', 'It looks like GLS-XXXXX.')}>
                  {(id) => (
                    <TextInput
                      id={id}
                      value={joinCodeInput}
                      onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                      placeholder="GLS-XXXXX"
                      autoCapitalize="characters"
                      autoComplete="off"
                      enterKeyHint="go"
                      className="font-mono uppercase tracking-wider"
                    />
                  )}
                </Field>
                <Button type="submit" variant="soft" block disabled={joinBusy || !joinCodeInput.trim()}>
                  {tr('Unirme al hogar', 'Join household')}
                </Button>
                {joinStatusMsg && (
                  <p className="text-sm text-avocado-700 dark:text-avocado-300 font-semibold" role="status">
                    {joinStatusMsg}
                  </p>
                )}
              </form>
            </div>
            {onOpenSettings && (
              <button
                onClick={onOpenSettings}
                className="card w-full p-5 flex items-center gap-4 text-left hover:border-avocado-300 dark:hover:border-avocado-700 transition"
              >
                <span className="w-10 h-10 rounded-xl bg-avocado-50 dark:bg-avocado-500/10 text-avocado-700 dark:text-avocado-300 flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block font-semibold">{tr('Presupuesto, roles y tiendas', 'Budget, roles and stores')}</span>
                  <span className="block text-sm text-[var(--text-muted)]">{tr('Se cambian en Ajustes', 'Change them in Settings')}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
