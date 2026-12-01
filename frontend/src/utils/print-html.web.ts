// Web: si stampa SOLO il documento (non l'intera pagina dell'app), in un riquadro nascosto.
export async function printHtml(html: string): Promise<void> {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  const doc = frame.contentWindow?.document;
  if (!doc || !frame.contentWindow) {
    frame.remove();
    throw new Error("Stampa non disponibile in questo browser.");
  }
  doc.open();
  doc.write(html);
  doc.close();
  await new Promise<void>((resolve) => setTimeout(resolve, 250));
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 60000);
}
