/**
 * Evita il doppio tocco: dopo un'azione, altre richieste entro `windowMs` vengono ignorate.
 * Un secondo tocco rapido su «Registra» non crea una seconda riga.
 */
export function createSubmitGuard(windowMs = 900, now: () => number = Date.now) {
  let last = Number.NEGATIVE_INFINITY;
  return (action: () => void): boolean => {
    const at = now();
    if (at - last < windowMs) return false;
    last = at;
    action();
    return true;
  };
}
