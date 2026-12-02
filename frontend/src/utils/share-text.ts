import { Share } from "react-native";

// Android e iOS: foglio di condivisione del sistema (e-mail, PEC, messaggi…).
export async function shareText(text: string): Promise<"copied" | "shared"> {
  await Share.share({ message: text });
  return "shared";
}
