import { useEffect, useRef } from 'react';

/**
 * Back button / back gesture support (Android back, iOS edge swipe, browser back).
 * Every open layer (a sheet, a full-screen view, a tab other than Inicio) adds one history entry.
 * Going back closes the top layer instead of leaving the app. Closing a layer with its own
 * button removes its entry, so the history never fills with stale steps.
 */
interface Layer {
  depth: number;
  onBack: () => void;
}

const stack: Layer[] = [];
let listening = false;

const currentDepth = (): number => {
  const d = (window.history.state as { cnDepth?: unknown } | null)?.cnDepth;
  return typeof d === 'number' ? d : 0;
};

const onPopState = () => {
  const depth = currentDepth();
  // Close every layer above where history now stands, top first
  while (stack.length > 0 && stack[stack.length - 1].depth > depth) {
    stack.pop()!.onBack();
  }
};

/** Opens a layer; returns the function to call when it closes some other way. */
export function pushBackLayer(onBack: () => void): () => void {
  if (!listening) {
    window.addEventListener('popstate', onPopState);
    listening = true;
  }
  const layer: Layer = { depth: stack.length + 1, onBack };
  stack.push(layer);
  const state = { ...(window.history.state ?? {}), cnDepth: layer.depth };
  // A layer that just closed left its entry here: reuse it instead of stacking a new one
  if (currentDepth() === layer.depth) window.history.replaceState(state, '');
  else window.history.pushState(state, '');
  return () => {
    const i = stack.indexOf(layer);
    if (i === -1) return; // already closed by going back
    stack.splice(i, 1);
    // Drop leftover entries once this render settles (another layer may take its place first)
    setTimeout(() => {
      const top = stack.length ? stack[stack.length - 1].depth : 0;
      const extra = currentDepth() - top;
      if (extra > 0) window.history.go(-extra);
    }, 0);
  };
}

/** While `active`, going back calls `onBack` (usually: close this panel). */
export function useBackClose(active: boolean, onBack: () => void) {
  const ref = useRef(onBack);
  useEffect(() => {
    ref.current = onBack;
  }, [onBack]);
  useEffect(() => {
    if (!active) return;
    return pushBackLayer(() => ref.current());
  }, [active]);
}
