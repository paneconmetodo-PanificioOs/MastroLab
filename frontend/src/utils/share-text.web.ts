// Web: il testo va negli appunti, pronto da incollare nella PEC.
export async function shareText(text: string): Promise<"copied" | "shared"> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return "copied";
  }
  throw new Error("Appunti non disponibili in questo browser: seleziona il testo e copialo a mano.");
}
