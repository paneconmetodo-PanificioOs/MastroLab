import * as Print from "expo-print";

// Android e iOS: stampa del documento con il servizio del sistema.
export async function printHtml(html: string): Promise<void> {
  await Print.printAsync({ html });
}
