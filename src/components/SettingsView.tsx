import React, { useMemo, useState } from 'react';
import { tr } from '../lib/i18n';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  Bell,
  Bug,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Home,
  Inbox,
  LifeBuoy,
  Lock,
  LogOut,
  MessageSquareWarning,
  Monitor,
  Moon,
  Newspaper,
  Palette,
  Pencil,
  RefreshCw,
  Repeat,
  Share2,
  ShieldCheck,
  Store,
  Sun,
  Tag,
  Trash2,
  User,
  UserX,
  Wallet,
} from 'lucide-react';
import { openReportProblem } from '../lib/reportProblem';
import { HouseholdMembership } from '../services/householdRepository';
import {
  CurrencyCode,
  Household,
  HouseholdMember,
  LanguageCode,
  Purchase,
  SupermarketStore,
  SupermarketType,
  SUPERMARKET_TYPES,
  UserRole,
} from '../types/grocery';
import { formatCurrency, translateStoreType } from '../utils/formatters';
import { Avatar } from './Avatar';
import { InstallAppSettings, NotificationSettings } from './DeviceSettings';
import { SummarySettings } from './SummarySettings';
import { DeleteAccountSheet } from './DeleteAccountSheet';
import { HelpFaq } from './HelpFaq';
import { openDevConsole } from '../lib/devConsolePanel';
import { isDeveloperMode } from '../lib/devConsole';
import { ExportPurchasesForm } from './ExportPurchases';
import { Button, Field, FormSection, MoneyInput, Segmented, SelectInput, Stepper, TextInput } from './ui/Form';
import type { ThemePref } from '../App';

export type SettingsSectionId =
  | 'cuenta'
  | 'hogar'
  | 'presupuesto'
  | 'apariencia'
  | 'notificaciones'
  | 'reposicion'
  | 'precios'
  | 'resumenes'
  | 'facturas'
  | 'datos'
  | 'ayuda';

type SettingsPatch = Partial<
  Pick<Household, 'name' | 'monthlyBudget' | 'restockLookbackMonths' | 'restockAlertDays' | 'minPurchasesForPrediction' | 'priceAlertThreshold'>
>;

interface SettingsViewProps {
  mode: 'demo' | 'cloud';
  household: Household;
  householdId: string;
  member: HouseholdMember;
  isAdmin: boolean;
  memberships: HouseholdMembership[];
  purchases: Purchase[];
  themePref: ThemePref;
  syncBadge: React.ReactNode;
  defaultPriceAlertThreshold: number;
  section: SettingsSectionId | null;
  onSectionChange: (s: SettingsSectionId | null) => void;
  onSetThemePref: (t: ThemePref) => void;
  onChangeCurrency: (c: CurrencyCode) => void;
  onChangeLanguage: (l: LanguageCode) => void;
  onUpdateSettings: (patch: SettingsPatch) => void;
  onUpdateMemberRole: (memberId: string, role: UserRole) => void;
  onCreateSupermarket: (store: Omit<SupermarketStore, 'id'>) => void;
  onDeleteSupermarket: (id: string) => void;
  onSwitchHousehold: (id: string) => void;
  onSwitchDemoMember?: () => void;
  onResetDemoData: () => void;
  onSignOut: () => void;
  onExitDemo: () => void;
  onOpenEmailInvoices?: () => void;
  onGoToHousehold: () => void;
  sb: SupabaseClient | null;
  userId?: string;
  onToast: (text: string, kind?: 'error' | 'success') => void;
}

const sections = (): { id: SettingsSectionId; label: string; desc: string; icon: typeof User }[] => [
  { id: 'cuenta', label: tr('Cuenta', 'Account'), desc: tr('Perfil y sesión', 'Profile and session'), icon: User },
  { id: 'hogar', label: tr('Hogar', 'Household'), desc: tr('Miembros y roles', 'Members and roles'), icon: Home },
  { id: 'presupuesto', label: tr('Presupuesto', 'Budget'), desc: tr('Monto mensual', 'Monthly amount'), icon: Wallet },
  { id: 'apariencia', label: tr('Apariencia', 'Appearance'), desc: tr('Tema, idioma y moneda', 'Theme, language and currency'), icon: Palette },
  { id: 'notificaciones', label: tr('Notificaciones', 'Notifications'), desc: tr('Avisos', 'Alerts'), icon: Bell },
  { id: 'reposicion', label: tr('Reposición', 'Restock'), desc: tr('Cuándo avisar', 'When to warn'), icon: RefreshCw },
  { id: 'precios', label: tr('Precios y tiendas', 'Prices and stores'), desc: tr('Alertas y comercios', 'Alerts and stores'), icon: Tag },
  { id: 'resumenes', label: tr('Resúmenes', 'Summaries'), desc: tr('Semanal o mensual', 'Weekly or monthly'), icon: Newspaper },
  { id: 'facturas', label: tr('Facturas por correo', 'Invoices by email'), desc: tr('Tu correo de facturas', 'Your invoice address'), icon: Inbox },
  { id: 'datos', label: tr('Datos', 'Data'), desc: tr('Exportar e instalar', 'Export and install'), icon: ShieldCheck },
  { id: 'ayuda', label: tr('Ayuda', 'Help'), desc: tr('Preguntas y reportes', 'Questions and reports'), icon: LifeBuoy },
]

const STORE_TYPES = SUPERMARKET_TYPES;

/** Card that groups rows/fields inside a section. */
const Panel: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <div className={`card p-4 sm:p-5 ${className}`}>{children}</div>
);

const AdminNote: React.FC = () => (
  <p className="flex items-center gap-2 text-sm text-[var(--text-muted)] rounded-xl bg-[var(--glass-bg-subtle)] px-3 py-2.5">
    <Lock className="w-4 h-4 shrink-0" /> {tr('Solo un admin puede cambiar esto.', 'Only an admin can change this.')}
  </p>
);

/** Settings, organized by section: list → detail on phones, two columns on desktop. */
export const SettingsView: React.FC<SettingsViewProps> = (props) => {
  const { section, onSectionChange, mode, household } = props;
  const isCloud = mode === 'cloud';
  const visible = sections();
  const active = section ?? null;
  // Desktop always shows a section; phones show the list until one is chosen
  const desktopActive = active ?? 'cuenta';

  return (
    <div className="lg:grid lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[300px_minmax(0,1fr)] lg:gap-8 lg:items-start">
      <nav aria-label={tr('Secciones de ajustes', 'Settings sections')} className={`${active ? 'hidden lg:block' : ''} lg:sticky lg:top-0`}>
        <div className="card p-4 mb-3 flex items-center gap-3 lg:hidden">
          <Avatar
            name={props.member.name}
            src={props.member.avatarUrl}
            color={props.member.accentColor}
            className="w-12 h-12"
          />
          <div className="min-w-0 flex-1">
            <p className="font-bold truncate">{props.member.name}</p>
            <p className="text-sm text-[var(--text-muted)] truncate">
              {household.name} · {props.member.role === 'admin' ? 'Admin' : tr('Miembro', 'Member')}
            </p>
          </div>
        </div>
        <ul className="card p-1.5 space-y-0.5">
          {visible.map((s) => {
            const Icon = s.icon;
            const isActive = desktopActive === s.id;
            return (
              <li key={s.id}>
                <button
                  onClick={() => onSectionChange(s.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 px-3 py-3 lg:py-2.5 rounded-xl text-left transition ${
                    isActive
                      ? 'lg:bg-avocado-100 lg:dark:bg-avocado-500/15'
                      : 'hover:bg-[var(--glass-bg-hover)]'
                  }`}
                >
                  <span className="w-9 h-9 lg:w-8 lg:h-8 rounded-xl bg-avocado-50 dark:bg-avocado-500/10 text-avocado-700 dark:text-avocado-300 flex items-center justify-center shrink-0">
                    <Icon className="w-[18px] h-[18px]" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-[15px] lg:text-sm font-semibold">{s.label}</span>
                    <span className="block text-xs text-[var(--text-muted)] truncate lg:hidden">{s.desc}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--text-muted)] lg:hidden" />
                </button>
              </li>
            );
          })}
        </ul>
        <p className="text-xs text-[var(--text-muted)] text-center mt-4 lg:text-left lg:px-2">
          Canastica · {isCloud ? tr('Cuenta conectada', 'Signed in') : tr('Modo prueba', 'Demo mode')}
        </p>
      </nav>

      <div className={`${active ? '' : 'hidden lg:block'} min-w-0`}>
        <button
          onClick={() => onSectionChange(null)}
          className="lg:hidden -ml-1 mb-3 inline-flex items-center gap-1 min-h-10 pr-3 text-sm font-semibold text-avocado-700 dark:text-avocado-300"
        >
          <ChevronLeft className="w-5 h-5" /> {tr('Ajustes', 'Settings')}
        </button>
        <SectionBody {...props} sectionId={desktopActive} />
      </div>
    </div>
  );
};

const SectionHeader: React.FC<{ id: SettingsSectionId }> = ({ id }) => {
  const meta = sections().find((s) => s.id === id)!;
  return (
    <header className="mb-4">
      <h2 className="text-xl font-bold tracking-tight">{meta.label}</h2>
      <p className="text-sm text-[var(--text-muted)]">{meta.desc}</p>
    </header>
  );
};

const SectionBody: React.FC<SettingsViewProps & { sectionId: SettingsSectionId }> = (props) => {
  const { sectionId } = props;
  return (
    <div key={sectionId} className="max-w-3xl animate-page-in">
      <SectionHeader id={sectionId} />
      <div className="space-y-4 stagger">
        {sectionId === 'cuenta' && <AccountSection {...props} />}
        {sectionId === 'hogar' && <HouseholdSection {...props} />}
        {sectionId === 'presupuesto' && <BudgetSection {...props} />}
        {sectionId === 'apariencia' && <AppearanceSection {...props} />}
        {sectionId === 'notificaciones' && (
          <Panel>
            <NotificationSettings sb={props.mode === 'cloud' ? props.sb : null} userId={props.userId} onToast={props.onToast} />
          </Panel>
        )}
        {sectionId === 'reposicion' && <RestockSection {...props} />}
        {sectionId === 'precios' && <PricesSection {...props} />}
        {sectionId === 'resumenes' && (
          <Panel>
            {props.mode === 'cloud' && props.sb && props.userId ? (
              <SummarySettings sb={props.sb} userId={props.userId} householdId={props.householdId} onToast={props.onToast} />
            ) : (
              <p className="text-sm text-[var(--text-muted)]">{tr('Los resúmenes por correo y notificación requieren iniciar sesión.', 'Email and push summaries need you to sign in.')}</p>
            )}
          </Panel>
        )}
        {sectionId === 'facturas' && (
          <Panel className="space-y-3">
            <p className="text-sm text-[var(--text-secondary)]">
              {tr(
                'Recibe una dirección de correo propia del hogar. Las facturas electrónicas que lleguen ahí se registran solas o quedan listas para revisar.',
                'Get an email address for your household. E-invoices sent there are saved on their own or wait for your review.'
              )}
            </p>
            {props.onOpenEmailInvoices ? (
              <Button onClick={props.onOpenEmailInvoices}>
                <Inbox className="w-4 h-4" /> {tr('Configurar facturas por correo', 'Set up invoices by email')}
              </Button>
            ) : (
              <p className="text-sm text-[var(--text-muted)]">
                {props.mode === 'cloud'
                  ? tr('Esta función todavía no está activada en este ambiente.', 'This feature is not enabled in this environment yet.')
                  : tr('Disponible al iniciar sesión con tu cuenta.', 'Available when you sign in with your account.')}
              </p>
            )}
          </Panel>
        )}
        {sectionId === 'datos' && <DataSection {...props} />}
        {sectionId === 'ayuda' && (
          <>
            <Panel>
              <FormSection title={tr('Preguntas frecuentes', 'Frequently asked questions')}>
                <HelpFaq lang={props.household.language} />
              </FormSection>
            </Panel>
            <Panel className="flex flex-col sm:flex-row gap-2">
              {props.mode === 'cloud' ? (
                <Button variant="soft" onClick={() => openReportProblem()}>
                  <MessageSquareWarning className="w-4 h-4" /> {tr('Reportar un problema', 'Report a problem')}
                </Button>
              ) : (
                <p className="text-sm text-[var(--text-muted)]">
                  {tr('Para reportar un problema inicia sesión con tu cuenta.', 'Sign in with your account to report a problem.')}
                </p>
              )}
              {isDeveloperMode() && (
                <Button variant="secondary" onClick={openDevConsole}>
                  <Bug className="w-4 h-4" /> {tr('Consola de desarrollador', 'Developer console')}
                </Button>
              )}
            </Panel>
          </>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */

const AccountSection: React.FC<SettingsViewProps> = ({
  mode,
  member,
  household,
  householdId,
  memberships,
  syncBadge,
  sb,
  onSwitchHousehold,
  onSwitchDemoMember,
  onResetDemoData,
  onSignOut,
  onExitDemo,
}) => {
  const [deleting, setDeleting] = useState(false);
  return (
  <>
    <Panel className="flex items-center gap-4">
      <Avatar name={member.name} src={member.avatarUrl} color={member.accentColor} className="w-14 h-14" />
      <div className="min-w-0 flex-1">
        <p className="text-lg font-bold truncate">{member.name}</p>
        <p className="text-sm text-[var(--text-muted)] truncate">{member.email || tr('Sin correo', 'No email')}</p>
        <p className="text-xs font-semibold text-avocado-700 dark:text-avocado-300 mt-0.5">
          {member.role === 'admin' ? tr('Administrador', 'Admin') : tr('Miembro', 'Member')} {tr('de', 'of')} {household.name}
        </p>
      </div>
      <span className="hidden sm:inline-flex">{syncBadge}</span>
    </Panel>

    {mode === 'cloud' && memberships.length > 1 && (
      <Panel>
        <FormSection title={tr('Tus hogares', 'Your households')} description={tr('Cambia el hogar que estás viendo.', 'Switch the household you are viewing.')}>
          <ul className="divide-y divide-[var(--glass-border)]">
            {memberships.map((m) => (
              <li key={m.householdId}>
                <button
                  onClick={() => onSwitchHousehold(m.householdId)}
                  className="w-full min-h-12 flex items-center justify-between text-[15px] font-medium text-left"
                >
                  <span className="truncate">{m.householdName}</span>
                  {m.householdId === householdId ? (
                    <Check className="w-5 h-5 text-avocado-600" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-[var(--text-muted)]" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        </FormSection>
      </Panel>
    )}

    <Panel className="flex flex-col sm:flex-row gap-2">
      {mode === 'demo' ? (
        <>
          {onSwitchDemoMember && (
            <Button variant="secondary" onClick={onSwitchDemoMember}>
              <Repeat className="w-4 h-4" /> {tr('Ver como otro miembro', 'View as another member')}
            </Button>
          )}
          <Button variant="secondary" onClick={onResetDemoData}>
            <RefreshCw className="w-4 h-4" /> {tr('Restablecer datos de ejemplo', 'Reset sample data')}
          </Button>
          <Button onClick={onExitDemo}>
            <LogOut className="w-4 h-4" /> {tr('Salir del modo prueba', 'Leave demo mode')}
          </Button>
        </>
      ) : (
        <Button variant="danger" onClick={onSignOut}>
          <LogOut className="w-4 h-4" /> {tr('Cerrar sesión', 'Sign out')}
        </Button>
      )}
    </Panel>

    {mode === 'cloud' && sb && (
      <Panel>
        <FormSection
          title={tr('Eliminar cuenta', 'Delete account')}
          description={tr(
            'Borra tu cuenta. Si eres el único admin, otro miembro queda a cargo; si estás solo, se borra el hogar.',
            'Deletes your account. If you are the only admin another member takes over; if you are alone, the household is deleted.'
          )}
        >
          <Button variant="danger" onClick={() => setDeleting(true)}>
            <UserX className="w-4 h-4" /> {tr('Eliminar mi cuenta', 'Delete my account')}
          </Button>
        </FormSection>
      </Panel>
    )}
    {deleting && sb && <DeleteAccountSheet sb={sb} onClose={() => setDeleting(false)} onDeleted={onSignOut} />}
  </>
  );
};

const HouseholdSection: React.FC<SettingsViewProps> = ({
  household,
  isAdmin,
  mode,
  member,
  onUpdateMemberRole,
  onUpdateSettings,
  onGoToHousehold,
  onOpenEmailInvoices,
  onToast,
}) => {
  const [copied, setCopied] = useState(false);
  // Admins rename the household at any time
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(household.name);
  const saveName = (e: React.FormEvent) => {
    e.preventDefault();
    const name = nameDraft.trim().slice(0, 60);
    if (!name) return;
    if (name !== household.name) {
      onUpdateSettings({ name });
      onToast(tr('Nombre del hogar actualizado', 'Household name updated'), 'success');
    }
    setEditingName(false);
  };
  const inviteUrl = `${window.location.origin}${window.location.pathname}?join=${encodeURIComponent(household.inviteCode)}`;
  const canEdit = isAdmin || mode === 'demo';

  const share = async () => {
    const text = tr(
      `Únete a nuestro hogar "${household.name}" en Canastica: ${inviteUrl} (código ${household.inviteCode})`,
      `Join our household "${household.name}" on Canastica: ${inviteUrl} (code ${household.inviteCode})`
    );
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Canastica', text, url: inviteUrl });
        return;
      } catch {
        // cancelled: fall back to copying
      }
    }
    try {
      await navigator.clipboard?.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onToast(tr('No se pudo copiar. Comparte el código que ves en pantalla.', 'Could not copy. Share the code shown on screen.'));
    }
  };

  return (
    <>
      <Panel className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-[var(--text-muted)]">{tr('Hogar', 'Household')}</p>
            {editingName ? (
              <form onSubmit={saveName} className="flex flex-wrap gap-2 pt-1">
                <TextInput
                  aria-label={tr('Nombre del hogar', 'Household name')}
                  value={nameDraft}
                  maxLength={60}
                  autoFocus
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="flex-1 min-w-[160px]"
                />
                <Button type="submit" size="md" disabled={!nameDraft.trim()}>
                  <Check className="w-4 h-4" /> {tr('Guardar', 'Save')}
                </Button>
                <Button
                  type="button"
                  size="md"
                  variant="ghost"
                  onClick={() => {
                    setNameDraft(household.name);
                    setEditingName(false);
                  }}
                >
                  {tr('Cancelar', 'Cancel')}
                </Button>
              </form>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <p className="text-lg font-bold truncate">{household.name}</p>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(household.name);
                      setEditingName(true);
                    }}
                    className="shrink-0 min-h-9 px-2 rounded-lg text-xs font-bold flex items-center gap-1 text-avocado-700 dark:text-avocado-300 hover:bg-[var(--glass-bg-hover)]"
                  >
                    <Pencil className="w-3.5 h-3.5" /> {tr('Editar', 'Edit')}
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="text-right">
            <p className="text-sm text-[var(--text-muted)]">{tr('Código', 'Code')}</p>
            <p className="text-lg font-bold tracking-widest text-avocado-700 dark:text-avocado-300 select-all">
              {household.inviteCode}
            </p>
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-2">
          <Button onClick={() => void share()}>
            <Share2 className="w-4 h-4" /> {tr('Invitar a alguien', 'Invite someone')}
          </Button>
          <Button
            variant="secondary"
            onClick={() =>
              navigator.clipboard
                ?.writeText(household.inviteCode)
                .then(() => onToast(tr('Código copiado', 'Code copied'), 'success'))
                .catch(() => onToast(tr('No se pudo copiar el código.', 'Could not copy the code.')))
            }
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {tr('Copiar código', 'Copy code')}
          </Button>
        </div>
        {canEdit && onOpenEmailInvoices && (
          <Button variant="soft" className="w-full" onClick={onOpenEmailInvoices}>
            <Inbox className="w-4 h-4" /> {tr('Cambiar el correo para facturas', 'Change the invoice email')}
          </Button>
        )}
      </Panel>

      <Panel>
        <FormSection
          title={`${tr('Miembros', 'Members')} (${household.members.length})`}
          description={tr('Los administradores cambian el nombre, el correo de facturas, presupuesto, reposición y roles.', 'Admins change the name, invoice email, budget, restock and roles.')}
        >
          <ul className="divide-y divide-[var(--glass-border)]">
            {household.members.map((m) => (
              <li key={m.id} className="py-3 flex flex-wrap items-center gap-3">
                <Avatar name={m.name} src={m.avatarUrl} color={m.accentColor} className="w-10 h-10" />
                <div className="flex-1 min-w-[120px]">
                  <p className="font-semibold truncate">
                    {m.name}
                    {m.id === member.id && <span className="text-[var(--text-muted)] font-normal"> ({tr('tú', 'you')})</span>}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] truncate">{m.email || tr('Sin correo', 'No email')}</p>
                </div>
                <div className="w-full sm:w-56">
                  <Segmented
                    aria-label={`${tr('Rol de', 'Role of')} ${m.name}`}
                    value={m.role}
                    disabled={!canEdit}
                    onChange={(role) => onUpdateMemberRole(m.id, role)}
                    options={[
                      { value: 'admin', label: 'Admin' },
                      { value: 'member', label: tr('Miembro', 'Member') },
                    ]}
                  />
                </div>
              </li>
            ))}
          </ul>
        </FormSection>
      </Panel>
      <Button variant="ghost" onClick={onGoToHousehold}>
        {tr('Ver saldos y actividad del hogar', 'See balances and activity')} <ChevronRight className="w-4 h-4" />
      </Button>
    </>
  );
};

const BudgetSection: React.FC<SettingsViewProps> = ({ household, isAdmin, mode, onUpdateSettings, onToast }) => {
  const [budget, setBudget] = useState(household.monthlyBudget);
  const canEdit = isAdmin || mode === 'demo';
  const dirty = budget !== household.monthlyBudget;
  return (
    <Panel className="space-y-4">
      {!canEdit && <AdminNote />}
      <Field
        label={tr('Presupuesto mensual del hogar', 'Monthly household budget')}
        hint={`${tr('Se guarda en colones. Actual:', 'Stored in colones. Current:')} ${formatCurrency(household.monthlyBudget, household.currency)}`}
      >
        {(id) => (
          <MoneyInput
            id={id}
            currency={household.currency}
            value={budget}
            disabled={!canEdit}
            step={1000}
            onValueChange={setBudget}
            enterKeyHint="done"
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        {[200000, 320000, 450000, 600000].map((v) => (
          <button
            key={v}
            type="button"
            disabled={!canEdit}
            onClick={() => setBudget(v)}
            className={`min-h-10 px-3.5 rounded-full border text-sm font-semibold transition disabled:opacity-50 ${
              budget === v
                ? 'bg-avocado-600 border-avocado-600 text-white'
                : 'border-[var(--input-border)] text-[var(--text-secondary)] hover:border-avocado-400'
            }`}
          >
            {formatCurrency(v, household.currency, true)}
          </button>
        ))}
      </div>
      <div className="flex justify-end">
        <Button
          disabled={!canEdit || !dirty || budget <= 0}
          onClick={() => {
            onUpdateSettings({ monthlyBudget: Math.round(budget) });
            onToast(tr('Presupuesto actualizado', 'Budget updated'), 'success');
          }}
        >
          {tr('Guardar presupuesto', 'Save budget')}
        </Button>
      </div>
    </Panel>
  );
};

const AppearanceSection: React.FC<SettingsViewProps> = ({ themePref, household, onSetThemePref, onChangeCurrency, onChangeLanguage }) => (
  <Panel className="space-y-5">
    <Field label={tr('Tema', 'Theme')} hint={tr('«Sistema» sigue el modo claro u oscuro de tu dispositivo.', '“System” follows your device’s light or dark mode.')}>
      {() => (
        <Segmented
          aria-label={tr('Tema', 'Theme')}
          value={themePref}
          onChange={onSetThemePref}
          options={[
            { value: 'system', label: <><Monitor className="w-4 h-4" /> {tr('Sistema', 'System')}</> },
            { value: 'light', label: <><Sun className="w-4 h-4" /> {tr('Claro', 'Light')}</> },
            { value: 'dark', label: <><Moon className="w-4 h-4" /> {tr('Oscuro', 'Dark')}</> },
          ]}
        />
      )}
    </Field>
    <Field label={tr('Idioma', 'Language')}>
      {() => (
        <Segmented
          aria-label={tr('Idioma', 'Language')}
          value={household.language}
          onChange={onChangeLanguage}
          options={[
            { value: 'es', label: 'Español' },
            { value: 'en', label: 'English' },
          ]}
        />
      )}
    </Field>
    <Field label={tr('Moneda', 'Currency')} hint={tr('Cambia cómo ves y escribes los montos en este dispositivo. Se guardan en colones.', 'Changes how you see and type amounts on this device. They are stored in colones.')}>
      {() => (
        <Segmented
          aria-label={tr('Moneda', 'Currency')}
          value={household.currency}
          onChange={onChangeCurrency}
          options={[
            { value: 'CRC', label: '₡ Colones' },
            { value: 'USD', label: tr('$ Dólares', '$ Dollars') },
          ]}
        />
      )}
    </Field>
  </Panel>
);

const RestockSection: React.FC<SettingsViewProps> = ({ household, isAdmin, mode, onUpdateSettings, onToast }) => {
  const canEdit = isAdmin || mode === 'demo';
  const [lookback, setLookback] = useState(household.restockLookbackMonths);
  const [alertDays, setAlertDays] = useState(household.restockAlertDays);
  const [minPurchases, setMinPurchases] = useState(household.minPurchasesForPrediction);
  const dirty =
    lookback !== household.restockLookbackMonths ||
    alertDays !== household.restockAlertDays ||
    minPurchases !== household.minPurchasesForPrediction;
  return (
    <Panel className="space-y-5">
      {!canEdit && <AdminNote />}
      <Field label={tr('Historial que se analiza', 'History analyzed')} hint={tr('Más meses = predicción más estable; menos meses = reacciona más rápido.', 'More months = steadier predictions; fewer months = reacts faster.')}>
        {() => (
          <Segmented
            aria-label={tr('Meses de historial', 'Months of history')}
            value={String(lookback) as '3' | '6' | '12'}
            disabled={!canEdit}
            onChange={(v) => setLookback(Number(v) as 3 | 6 | 12)}
            options={[
              { value: '3', label: tr('3 meses', '3 months') },
              { value: '6', label: tr('6 meses', '6 months') },
              { value: '12', label: tr('12 meses', '12 months') },
            ]}
          />
        )}
      </Field>
      <div className="grid sm:grid-cols-2 gap-5">
        <Field label={tr('Avisar con anticipación', 'Warn ahead')} hint={tr('Días antes de que se acabe un producto.', 'Days before a product runs out.')}>
          {() => <Stepper label={tr('días de anticipación', 'days ahead')} value={alertDays} min={1} max={30} onChange={setAlertDays} />}
        </Field>
        <Field label={tr('Compras mínimas para predecir', 'Purchases needed to predict')} hint={tr('Cuántas veces debes haber comprado algo.', 'How many times you must have bought something.')}>
          {() => <Stepper label={tr('compras mínimas', 'minimum purchases')} value={minPurchases} min={2} max={10} onChange={setMinPurchases} />}
        </Field>
      </div>
      <div className="flex justify-end">
        <Button
          disabled={!canEdit || !dirty}
          onClick={() => {
            onUpdateSettings({ restockLookbackMonths: lookback, restockAlertDays: alertDays, minPurchasesForPrediction: minPurchases });
            onToast(tr('Ajustes de reposición guardados', 'Restock settings saved'), 'success');
          }}
        >
          {tr('Guardar cambios', 'Save changes')}
        </Button>
      </div>
    </Panel>
  );
};

const PricesSection: React.FC<SettingsViewProps> = ({
  household,
  isAdmin,
  mode,
  defaultPriceAlertThreshold,
  onUpdateSettings,
  onCreateSupermarket,
  onDeleteSupermarket,
  onToast,
}) => {
  const canEdit = isAdmin || mode === 'demo';
  const current = household.priceAlertThreshold ?? defaultPriceAlertThreshold;
  const [threshold, setThreshold] = useState(current);
  const [name, setName] = useState('');
  const [type, setType] = useState<SupermarketType>('Cadena Nacional');
  const [location, setLocation] = useState('');
  const exists = useMemo(
    () => household.supermarkets.some((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase()),
    [household.supermarkets, name]
  );

  return (
    <>
      <Panel className="space-y-4">
        {!canEdit && <AdminNote />}
        <Field label={tr('Avisar cuando un producto suba', 'Warn when a product goes up')} hint={tr('Comparado con lo que pagaste la última vez.', 'Compared with what you paid last time.')}>
          {() => (
            <div className="flex items-center gap-3">
              <div className="w-44">
                <Stepper label={tr('porcentaje', 'percent')} value={threshold} min={1} max={50} onChange={setThreshold} />
              </div>
              <span className="text-[15px] font-semibold">{tr('% o más', '% or more')}</span>
            </div>
          )}
        </Field>
        <div className="flex justify-end">
          <Button
            disabled={!canEdit || threshold === current}
            onClick={() => {
              onUpdateSettings({ priceAlertThreshold: threshold });
              onToast(tr('Umbral de alertas guardado', 'Alert threshold saved'), 'success');
            }}
          >
            {tr('Guardar umbral', 'Save threshold')}
          </Button>
        </div>
      </Panel>

      <Panel>
        <FormSection title={tr('Comercios', 'Stores')} description={tr('Aparecen al registrar compras y en el comparador de precios.', 'They show up when adding purchases and in the price comparison.')}>
          <ul className="divide-y divide-[var(--glass-border)]">
            {household.supermarkets.map((s) => (
              <li key={s.id} className="py-2.5 flex items-center gap-3">
                <span className="w-3 h-3 rounded-full shrink-0" style={{ background: s.color }} />
                <span className="flex-1 min-w-0">
                  <span className="block text-[15px] font-medium truncate">{s.name}</span>
                  <span className="block text-xs text-[var(--text-muted)] truncate">
                    {translateStoreType(s.type)}
                    {s.locationHint ? ` · ${s.locationHint}` : ''}
                  </span>
                </span>
                {s.isCustom && (
                  <button
                    onClick={() => onDeleteSupermarket(s.id)}
                    className="w-10 h-10 rounded-full flex items-center justify-center text-[var(--text-muted)] hover:text-coral-500 hover:bg-coral-500/10"
                    aria-label={`${tr('Eliminar', 'Delete')} ${s.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <form
            className="pt-4 mt-1 border-t border-[var(--glass-border)] space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim() || exists) return;
              onCreateSupermarket({
                name: name.trim(),
                type,
                color: '#74a03a',
                locationHint: location.trim() || undefined,
                isCustom: true,
              });
              onToast(`${name.trim()} ${tr('agregado', 'added')}`, 'success');
              setName('');
              setLocation('');
            }}
          >
            <p className="text-sm font-bold flex items-center gap-2">
              <Store className="w-4 h-4 text-avocado-600" /> {tr('Agregar comercio', 'Add store')}
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label={tr('Nombre', 'Name')} error={exists ? tr('Ya existe un comercio con ese nombre.', 'A store with that name already exists.') : undefined}>
                {(id) => (
                  <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('Ej. Pulpería La Amistad', 'E.g. Corner store')} autoComplete="off" />
                )}
              </Field>
              <Field label={tr('Tipo', 'Type')}>
                {(id) => (
                  <SelectInput id={id} value={type} onChange={(e) => setType(e.target.value as SupermarketType)}>
                    {STORE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {translateStoreType(t)}
                      </option>
                    ))}
                  </SelectInput>
                )}
              </Field>
              <Field label={tr('Zona (opcional)', 'Area (optional)')} className="sm:col-span-2">
                {(id) => <TextInput id={id} value={location} onChange={(e) => setLocation(e.target.value)} placeholder={tr('Ej. Curridabat', 'E.g. Downtown')} />}
              </Field>
            </div>
            <div className="flex justify-end">
              <Button type="submit" variant="soft" disabled={!name.trim() || exists}>
                {tr('Agregar comercio', 'Add store')}
              </Button>
            </div>
          </form>
        </FormSection>
      </Panel>
    </>
  );
};

const DataSection: React.FC<SettingsViewProps> = ({ purchases, household, mode, sb, onResetDemoData, onToast }) => {
  return (
    <>
      <Panel>
        <FormSection title={tr('Exportar compras', 'Export purchases')} description={tr('Excel, PDF o CSV con los datos de cada factura.', 'Excel, PDF or CSV with each invoice’s data.')}>
          <ExportPurchasesForm
            purchases={purchases}
            members={household.members}
            householdName={household.name}
            lang={household.language}
            currency={household.currency}
            sb={mode === 'cloud' ? sb : null}
            onToast={onToast}
          />
        </FormSection>
      </Panel>
      <Panel>
        <FormSection title={tr('Instalar en este dispositivo', 'Install on this device')} description={tr('Abre más rápido y funciona sin conexión.', 'Opens faster and works offline.')}>
          <InstallAppSettings />
        </FormSection>
      </Panel>
      {mode === 'demo' && (
        <Panel>
          <FormSection title={tr('Modo prueba', 'Demo mode')} description={tr('Los datos de ejemplo solo viven en este navegador.', 'Sample data only lives in this browser.')}>
            <Button variant="danger" onClick={onResetDemoData}>
              <RefreshCw className="w-4 h-4" /> {tr('Restablecer datos de ejemplo', 'Reset sample data')}
            </Button>
          </FormSection>
        </Panel>
      )}
    </>
  );
};
