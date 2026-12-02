import { useMemo } from "react";
import { Appearance, StyleSheet, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle } from "react-native";

export type ColorScheme = "light" | "dark";

const light = {
  surface: "#F8F9FA",
  onSurface: "#1E293B",
  surfaceSecondary: "#FFFFFF",
  onSurfaceSecondary: "#0F172A",
  surfaceTertiary: "#F1F5F9",
  onSurfaceTertiary: "#334155",
  surfaceInverse: "#1E293B",
  onSurfaceInverse: "#F8F9FA",
  muted: "#4B5563",
  placeholder: "#6B7280",
  brand: "#B45309",
  action: "#F59E0B",
  onAction: "#1B1F26",
  brandPrimary: "#F59E0B",
  onBrandPrimary: "#1B1F26",
  brandSecondary: "#92400E",
  onBrandSecondary: "#FFFFFF",
  brandTertiary: "#FEF3C7",
  onBrandTertiary: "#92400E",
  success: "#047857",
  onSuccess: "#FFFFFF",
  warning: "#F59E0B",
  onWarning: "#1E293B",
  error: "#B91C1C",
  onError: "#FFFFFF",
  info: "#0369A1",
  onInfo: "#FFFFFF",
  border: "#E2E8F0",
  borderStrong: "#CBD5E1",
  divider: "#E2E8F0",
};

export type ThemeColors = typeof light;

const dark: ThemeColors = {
  surface: "#14171C",
  onSurface: "#F5EFE4",
  surfaceSecondary: "#1E232B",
  onSurfaceSecondary: "#F5EFE4",
  surfaceTertiary: "#2A303A",
  onSurfaceTertiary: "#E2DCCF",
  surfaceInverse: "#F5EFE4",
  onSurfaceInverse: "#14171C",
  muted: "#AAB2BE",
  placeholder: "#8A94A3",
  brand: "#FBBF24",
  action: "#F59E0B",
  onAction: "#1B1F26",
  brandPrimary: "#F59E0B",
  onBrandPrimary: "#1B1F26",
  brandSecondary: "#FCD34D",
  onBrandSecondary: "#1B1F26",
  brandTertiary: "#3A2A0A",
  onBrandTertiary: "#FCD34D",
  success: "#34D399",
  onSuccess: "#0B2B20",
  warning: "#FBBF24",
  onWarning: "#1B1F26",
  error: "#F87171",
  onError: "#2A0A0A",
  info: "#38BDF8",
  onInfo: "#06283A",
  border: "#323946",
  borderStrong: "#475062",
  divider: "#323946",
};
export const defaultScheme = "light" satisfies ColorScheme;
export const themes: { light: ThemeColors; dark?: ThemeColors } = { light, dark };

export function setColorScheme(scheme: ColorScheme | null) {
  Appearance.setColorScheme?.(scheme ?? "unspecified");
}

setColorScheme(themes.dark ? null : defaultScheme);

export function useTheme(): { scheme: ColorScheme; colors: ThemeColors } {
  const system = useColorScheme();
  const scheme: ColorScheme = (system === "light" || system === "dark") && themes[system] ? system : defaultScheme;
  return { scheme, colors: themes[scheme] ?? themes.light };
}

type NamedStyles<T> = { [P in keyof T]: ViewStyle | TextStyle | ImageStyle };

export function makeStyles<T extends NamedStyles<T>>(
  factory: (colors: ThemeColors) => T,
): () => T {
  return function useStyles(): T {
    const { colors } = useTheme();
    return useMemo(() => StyleSheet.create(factory(colors)) as T, [colors]);
  };
}