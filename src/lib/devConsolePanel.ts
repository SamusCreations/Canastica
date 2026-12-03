// Open/close state of the developer console (Ajustes > Ayuda, developer accounts only).
let open = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Opens the developer console (only does something for developer accounts). */
export function openDevConsole(): void {
  open = true;
  emit();
}

export function closeDevConsole(): void {
  open = false;
  emit();
}

export const isDevConsoleOpen = (): boolean => open;

export function subscribeDevConsolePanel(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
