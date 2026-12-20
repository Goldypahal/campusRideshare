import React from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type TextInputProps,
  type ViewStyle,
} from "react-native";
import { colors, radius, spacing } from "../theme";

export const Card: React.FC<{ children: React.ReactNode; style?: ViewStyle }> = ({
  children,
  style,
}) => <View style={[styles.card, style]}>{children}</View>;

export const Badge: React.FC<{
  label: string;
  tone?: "primary" | "success" | "danger" | "warning" | "neutral";
}> = ({ label, tone = "neutral" }) => {
  const map = {
    primary: { bg: colors.primarySoft, fg: colors.primaryDark },
    success: { bg: colors.accentSoft, fg: colors.accent },
    danger: { bg: colors.dangerSoft, fg: colors.danger },
    warning: { bg: colors.warningSoft, fg: colors.warning },
    neutral: { bg: colors.surfaceAlt, fg: colors.textMuted },
  }[tone];
  return (
    <View style={[styles.badge, { backgroundColor: map.bg }]}>
      <Text style={[styles.badgeText, { color: map.fg }]}>{label}</Text>
    </View>
  );
};

export const Button: React.FC<{
  title: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "danger" | "success" | "outline";
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}> = ({ title, onPress, variant = "primary", loading = false, disabled = false, style }) => {
  const palette = {
    primary: { bg: colors.primary, fg: "#fff", border: colors.primary },
    secondary: { bg: colors.surfaceAlt, fg: colors.text, border: colors.border },
    danger: { bg: colors.danger, fg: "#fff", border: colors.danger },
    success: { bg: colors.accent, fg: "#fff", border: colors.accent },
    outline: { bg: "transparent", fg: colors.primaryDark, border: colors.primary },
  }[variant];

  const isOff = disabled || loading;
  return (
    <TouchableOpacity
      activeOpacity={0.82}
      onPress={onPress}
      disabled={isOff}
      style={[
        styles.btn,
        { backgroundColor: palette.bg, borderColor: palette.border, opacity: isOff ? 0.6 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette.fg} size="small" />
      ) : (
        <Text style={[styles.btnText, { color: palette.fg }]}>{title}</Text>
      )}
    </TouchableOpacity>
  );
};

export const Field: React.FC<
  TextInputProps & { label: string; error?: string | null }
> = ({ label, error, style, ...props }) => (
  <View style={{ marginBottom: spacing.md }}>
    <Text style={styles.label}>{label}</Text>
    <TextInput
      placeholderTextColor={colors.textSubtle}
      style={[styles.input, error ? { borderColor: colors.danger } : null, style]}
      {...props}
    />
    {error ? <Text style={styles.error}>{error}</Text> : null}
  </View>
);

export const EmptyState: React.FC<{ title: string; subtitle: string }> = ({ title, subtitle }) => (
  <Card style={{ alignItems: "center", paddingVertical: spacing.xxl }}>
    <Text style={styles.emptyTitle}>{title}</Text>
    <Text style={styles.emptySubtitle}>{subtitle}</Text>
  </Card>
);

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  badge: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  btn: {
    borderRadius: radius.md,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  btnText: {
    fontSize: 15,
    fontWeight: "700",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    color: colors.text,
    marginBottom: 6,
  },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    color: colors.text,
  },
  error: {
    color: colors.danger,
    fontSize: 12,
    marginTop: 4,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: colors.text,
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: "center",
    paddingHorizontal: spacing.lg,
  },
});
