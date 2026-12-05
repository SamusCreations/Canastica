import React, { useEffect, useState } from "react";
import { getAppLanguage, tr } from "../lib/i18n";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  Check,
  ChevronDown,
  Copy,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  Store,
} from "lucide-react";
import {
  AliasCheck,
  aliasAddress,
  checkAlias,
  enableMailbox,
  getMailbox,
  InboundInvoice,
  INBOUND_DOMAIN,
  InvoiceMailbox,
  normalizeAlias,
  regenerateMailboxCode,
  saveAlias,
  suggestAlias,
  updateMailbox,
} from "../services/inboundInvoicesService";

const aliasMessage = (check: AliasCheck): string =>
  ({
    ok: tr("Disponible", "Available"),
    mine: tr("Es la de tu hogar", "It is your household’s"),
    invalid: tr(
      "Usa de 3 a 30 letras, números o guiones",
      "Use 3 to 30 letters, numbers or hyphens",
    ),
    reserved: tr("Ese nombre está reservado", "That name is reserved"),
    taken: tr("Ya lo usa otro hogar", "Another household uses it"),
  })[check];
const ALIAS_CHECKS: AliasCheck[] = [
  "ok",
  "mine",
  "invalid",
  "reserved",
  "taken",
];

interface EmailInvoicesSettingsProps {
  sb: SupabaseClient;
  userId: string;
  householdId: string;
  householdName: string;
  /** Latest Gmail confirmation received by the mailbox, if any */
  confirmation: InboundInvoice | null;
  onToast: (text: string, kind?: "error" | "success") => void;
  onMailboxChange: (mailbox: InvoiceMailbox | null) => void;
}

/**
 * Settings > "Facturas por correo", shown right in the section: the household's address to give stores.
 * Forwarding from Gmail is optional and advanced, so it stays folded at the bottom.
 */
export const EmailInvoicesSettings: React.FC<EmailInvoicesSettingsProps> = ({
  sb,
  userId,
  householdId,
  householdName,
  confirmation,
  onToast,
  onMailboxChange,
}) => {
  const [mailbox, setMailbox] = useState<InvoiceMailbox | null | undefined>(
    undefined,
  );
  const [busy, setBusy] = useState(false);
  const [editingAlias, setEditingAlias] = useState(false);
  const [aliasDraft, setAliasDraft] = useState("");
  const [aliasCheck, setAliasCheck] = useState<AliasCheck | "checking" | null>(
    null,
  );

  // Live availability while typing (debounced)
  useEffect(() => {
    if (!editingAlias) return;
    const candidate = normalizeAlias(aliasDraft);
    if (!candidate) {
      setAliasCheck(null);
      return;
    }
    setAliasCheck("checking");
    let active = true;
    const timer = window.setTimeout(() => {
      checkAlias(sb, candidate, householdId)
        .then((r) => active && setAliasCheck(r))
        .catch(() => active && setAliasCheck(null));
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [sb, householdId, aliasDraft, editingAlias]);

  useEffect(() => {
    let active = true;
    void getMailbox(sb, householdId).then((m) => active && setMailbox(m));
    return () => {
      active = false;
    };
  }, [sb, householdId]);

  const lang = getAppLanguage();
  const apply = (next: InvoiceMailbox | null) => {
    setMailbox(next);
    onMailboxChange(next);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch {
      onToast(
        tr(
          "No se pudo guardar. Intenta de nuevo.",
          "Could not save. Try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(tr("Copiado", "Copied"), "success");
    } catch {
      window.prompt(tr("Copia:", "Copy:"), text);
    }
  };

  const active = mailbox?.isActive;
  // Only the named address receives invoices; without a name there is no address yet
  const address = mailbox?.alias ? aliasAddress(mailbox.alias) : "";

  const activate = () =>
    run(async () => {
      let next = await enableMailbox(sb, householdId, userId);
      // First time: give it a readable name right away; it can be changed later
      if (!next.alias) {
        const suggestion = await suggestAlias(sb, householdId, householdName);
        if (suggestion) {
          try {
            next = {
              ...next,
              alias: await saveAlias(sb, householdId, suggestion),
            };
          } catch {
            // no address until the household picks a name below
          }
        }
      }
      apply(next);
    });

  const startEditAlias = () => {
    setAliasDraft(mailbox?.alias ?? normalizeAlias(householdName));
    setEditingAlias(true);
  };

  const submitAlias = () => {
    const candidate = normalizeAlias(aliasDraft);
    if (!mailbox || !candidate) return;
    if (
      mailbox.alias &&
      !window.confirm(
        tr(
          `Tu dirección pasará a ser ${aliasAddress(candidate)}. La anterior seguirá funcionando 30 días: cámbiala en el filtro de Gmail y en los comercios donde la diste. ¿Continuar?`,
          `Your address will become ${aliasAddress(candidate)}. The old one keeps working for 30 days: update it in your Gmail filter and with the stores you gave it to. Continue?`,
        ),
      )
    )
      return;
    setBusy(true);
    saveAlias(sb, householdId, candidate)
      .then((alias) => {
        apply({ ...mailbox, alias });
        setEditingAlias(false);
        onToast(tr("Dirección guardada", "Address saved"), "success");
      })
      .catch((err: Error) => {
        const reason = err.message as AliasCheck;
        onToast(
          ALIAS_CHECKS.includes(reason)
            ? aliasMessage(reason)
            : tr(
                "No se pudo guardar. Intenta de nuevo.",
                "Could not save. Try again.",
              ),
        );
        if (ALIAS_CHECKS.includes(reason)) setAliasCheck(reason);
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-4">
      {mailbox === undefined ? (
        <Loader2 className="w-5 h-5 animate-spin mx-auto text-[var(--text-muted)]" />
      ) : !active ? (
        <button
          disabled={busy}
          onClick={() => void activate()}
          className="w-full min-h-[48px] rounded-xl liquid-lens-btn text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}{" "}
          {tr("Activar facturas por correo", "Turn on invoices by email")}
        </button>
      ) : (
        <>
          <section className="liquid-glass-subtle rounded-2xl p-3 space-y-2">
            <p className="text-xs font-semibold text-[var(--text-muted)]">
              {tr("Tu dirección de Canastica", "Your Canastica address")}
            </p>
            {editingAlias ? (
              <form
                className="space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitAlias();
                }}
              >
                <div className="flex items-center gap-1 rounded-lg liquid-glass px-2.5 min-h-[44px]">
                  <input
                    autoFocus
                    value={aliasDraft}
                    onChange={(e) => setAliasDraft(e.target.value)}
                    maxLength={40}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-label={tr("Nombre de tu dirección", "Address name")}
                    className="flex-1 min-w-0 bg-transparent text-sm font-bold outline-none"
                    placeholder="rodriguez"
                  />
                  <span className="text-xs text-[var(--text-muted)] truncate">
                    @{INBOUND_DOMAIN}
                  </span>
                </div>
                <p
                  className={`text-[11px] font-semibold ${
                    aliasCheck === "ok" || aliasCheck === "mine"
                      ? "text-avocado-700 dark:text-avocado-400"
                      : aliasCheck && aliasCheck !== "checking"
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-[var(--text-muted)]"
                  }`}
                >
                  {aliasCheck === "checking"
                    ? tr("Revisando…", "Checking…")
                    : aliasCheck
                      ? `${normalizeAlias(aliasDraft)}: ${aliasMessage(aliasCheck)}`
                      : tr(
                          "Solo letras, números y guiones. Sin tildes ni ñ.",
                          "Only letters, numbers and hyphens. No accents.",
                        )}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingAlias(false)}
                    className="min-h-[40px] rounded-lg liquid-glass liquid-glass-interactive text-xs font-bold"
                  >
                    {tr("Cancelar", "Cancel")}
                  </button>
                  <button
                    type="submit"
                    disabled={
                      busy || !(aliasCheck === "ok" || aliasCheck === "mine")
                    }
                    className="min-h-[40px] rounded-lg liquid-lens-btn text-xs font-bold flex items-center justify-center gap-1 disabled:opacity-50"
                  >
                    {busy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Check className="w-3.5 h-3.5" />
                    )}{" "}
                    {tr("Guardar", "Save")}
                  </button>
                </div>
              </form>
            ) : (
              <>
                {address ? (
                  <div className="flex items-center gap-2">
                    <code className="flex-1 min-w-0 break-all text-sm font-bold">
                      {address}
                    </code>
                    <button
                      onClick={() => void copy(address)}
                      className="min-h-[40px] px-3 rounded-lg liquid-glass liquid-glass-interactive text-xs font-bold flex items-center gap-1 shrink-0"
                    >
                      <Copy className="w-3.5 h-3.5" /> {tr("Copiar", "Copy")}
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    {tr(
                      "Elige un nombre para tener tu dirección de facturas.",
                      "Pick a name to get your invoice address.",
                    )}
                  </p>
                )}
                <button
                  onClick={startEditAlias}
                  className="text-xs font-semibold text-avocado-700 dark:text-avocado-400 flex items-center gap-1 min-h-[32px]"
                >
                  <Pencil className="w-3.5 h-3.5" />{" "}
                  {mailbox?.alias
                    ? tr("Cambiar nombre", "Change name")
                    : tr(
                        "Elegir un nombre fácil de recordar",
                        "Pick an easy name",
                      )}
                </button>
              </>
            )}
          </section>

          <section className="rounded-2xl p-3 liquid-glass-subtle space-y-1 text-sm">
            <p className="font-bold flex items-center gap-1.5">
              <Store className="w-4 h-4" />{" "}
              {tr("Dásela al comercio", "Give it to the store")}
            </p>
            <p className="text-xs text-[var(--text-secondary)]">
              {tr(
                "Cuando te pidan un correo para la factura electrónica, da esta dirección. Llega directo a Canastica.",
                "When a store asks for an email for the e-invoice, give this address. It goes straight to Canastica.",
              )}
            </p>
          </section>

          <label className="flex items-center gap-2.5 min-h-[44px] text-sm font-medium">
            <input
              type="checkbox"
              checked={Boolean(mailbox?.autoImport)}
              onChange={(e) =>
                void run(async () => {
                  await updateMailbox(sb, householdId, {
                    auto_import: e.target.checked,
                  });
                  apply({ ...mailbox!, autoImport: e.target.checked });
                })
              }
              className="w-5 h-5 accent-[#4f7f27]"
            />
            {tr(
              "Importar solas las facturas completas",
              "Import complete invoices automatically",
            )}
          </label>
          <p className="text-xs text-[var(--text-muted)] -mt-2">
            {tr(
              "Completa = trae el XML, la respuesta de Hacienda (aceptada) y el PDF. Si falta algo, queda por revisar en Inicio.",
              "Complete = it has the XML, Hacienda’s response (accepted) and the PDF. If something is missing, it waits for review on Home.",
            )}
          </p>

          {/* Optional and advanced: most people only give the address to the store */}
          <details
            className="group rounded-2xl liquid-glass-subtle"
            open={Boolean(confirmation?.confirmationCode)}
          >
            <summary className="list-none cursor-pointer p-3 min-h-[48px] flex items-center gap-2 text-sm font-bold">
              <span className="flex-1">
                {tr(
                  "Opcional: reenviar automáticamente desde Gmail",
                  "Optional: forward automatically from Gmail",
                )}
                <span className="block text-xs font-normal text-[var(--text-muted)]">
                  {tr(
                    "Avanzado. No hace falta para que funcione.",
                    "Advanced. Not needed for it to work.",
                  )}
                </span>
              </span>
              <ChevronDown className="w-4 h-4 shrink-0 transition-transform group-open:rotate-180" />
            </summary>
            <div className="px-3 pb-3 space-y-3">
              {confirmation?.confirmationCode && (
                <section className="rounded-2xl p-3 border border-avocado-600/40 bg-avocado-600/10 space-y-1">
                  <p className="text-sm font-bold flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4" />{" "}
                    {tr(
                      "Código de confirmación de Gmail",
                      "Gmail confirmation code",
                    )}
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="text-xl font-extrabold tracking-wider flex-1">
                      {confirmation.confirmationCode}
                    </code>
                    <button
                      onClick={() =>
                        void copy(confirmation.confirmationCode ?? "")
                      }
                      className="min-h-[40px] px-3 rounded-lg liquid-glass liquid-glass-interactive text-xs font-bold"
                    >
                      {tr("Copiar", "Copy")}
                    </button>
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">
                    {tr(
                      "Pégalo en Gmail para confirmar el reenvío.",
                      "Paste it in Gmail to confirm forwarding.",
                    )}
                  </p>
                </section>
              )}

              <section className="space-y-2 text-sm">
                <p className="text-xs text-[var(--text-secondary)]">
                  {tr(
                    "Si ya te llegan facturas a tu Gmail, puedes hacer que se reenvíen solas. Se configura una sola vez, desde una computadora.",
                    "If invoices already reach your Gmail, you can have them forwarded on their own. It is set up once, on a computer.",
                  )}
                </p>
                <ol className="list-decimal list-inside space-y-1.5 text-[var(--text-secondary)]">
                  {(lang === "en"
                    ? [
                        <>
                          Gmail › <strong>Settings</strong> ›{" "}
                          <strong>Forwarding and POP/IMAP</strong> ›{" "}
                          <strong>Add a forwarding address</strong> and paste
                          your Canastica address.
                        </>,
                        <>
                          Gmail sends a confirmation code: it shows up above in
                          a few seconds. Paste it in Gmail.
                        </>,
                        <>
                          Search Gmail for{" "}
                          <code>has:attachment filename:xml</code>, open the
                          search options and tap <strong>Create filter</strong>.
                        </>,
                        <>
                          Tick <strong>Forward it to</strong>, pick your
                          Canastica address and tap{" "}
                          <strong>Create filter</strong>.
                        </>,
                      ]
                    : [
                        <>
                          Gmail › <strong>Configuración</strong> ›{" "}
                          <strong>Reenvío y correo POP/IMAP</strong> ›{" "}
                          <strong>Agregar una dirección de reenvío</strong> y
                          pega tu dirección de Canastica.
                        </>,
                        <>
                          Gmail envía un código de confirmación: aparecerá
                          arriba en unos segundos. Pégalo en Gmail.
                        </>,
                        <>
                          En la búsqueda de Gmail escribe{" "}
                          <code>has:attachment filename:xml</code> (o{" "}
                          <code>asunto:"Factura electrónica"</code>), abre las
                          opciones de búsqueda y toca{" "}
                          <strong>Crear filtro</strong>.
                        </>,
                        <>
                          Marca <strong>Reenviarlo a</strong>, elige tu
                          dirección de Canastica y toca{" "}
                          <strong>Crear filtro</strong>.
                        </>,
                      ]
                  ).map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
                <p className="text-xs text-[var(--text-muted)]">
                  {tr(
                    "Cada factura trae el XML, la respuesta de Hacienda y el PDF. Si llegan los tres y Hacienda la aceptó, se importa sola; si falta alguno, queda por revisar. Correos sin factura se rechazan.",
                    "Each invoice comes with the XML, Hacienda’s response and the PDF. If all three arrive and Hacienda accepted it, it is imported on its own; otherwise it waits for review. Emails without an invoice are rejected.",
                  )}
                </p>
              </section>
            </div>
          </details>

          <div className="grid grid-cols-2 gap-2">
            <button
              disabled={busy}
              onClick={() => {
                if (
                  !window.confirm(
                    tr(
                      "La dirección actual dejará de funcionar y tendrás que cambiarla en el filtro de Gmail. ¿Continuar?",
                      "The current address will stop working and you will need to update your Gmail filter. Continue?",
                    ),
                  )
                )
                  return;
                void run(async () => {
                  const code = await regenerateMailboxCode(sb, householdId);
                  apply({ ...mailbox!, code });
                });
              }}
              className="min-h-[44px] rounded-xl liquid-glass-subtle liquid-glass-interactive text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />{" "}
              {tr("Nueva dirección", "New address")}
            </button>
            <button
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await updateMailbox(sb, householdId, { is_active: false });
                  apply({ ...mailbox!, isActive: false });
                })
              }
              className="min-h-[44px] rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
            >
              {tr("Desactivar", "Turn off")}
            </button>
          </div>
        </>
      )}
    </div>
  );
};
