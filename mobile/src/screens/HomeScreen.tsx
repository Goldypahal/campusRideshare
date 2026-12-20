import React, { useCallback, useEffect, useState } from "react";
import { Alert, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Badge, Button, Card } from "../components/UI";
import { apiRequest } from "../lib/api";
import { useAuth } from "../lib/authContext";
import { useI18n } from "../lib/i18n";
import { colors, radius, spacing } from "../theme";
import type { UserStats } from "../types";

export const HomeScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const { user, refreshUser } = useAuth();
  const { t } = useI18n();
  const [stats, setStats] = useState<UserStats | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(async () => {
    if (!user) return;
    try {
      const s = await apiRequest<UserStats>("GET", `/api/users/${user.id}/stats`);
      setStats(s);
    } catch {
      // Non-blocking stats fetch
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([refreshUser(), loadData()]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleResend = async () => {
    if (!user) return;
    try {
      await apiRequest("POST", "/api/auth/resend-verification", { email: user.email }, { skipAuth: true });
      Alert.alert("Email Sent", "Verification link dispatched to your institutional email.");
    } catch (err: any) {
      Alert.alert("Error", err?.message || "Could not resend verification email.");
    }
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View style={styles.hero}>
        <Text style={styles.greeting}>{t("welcome")},</Text>
        <Text style={styles.name}>{user?.fullName || "Student"}</Text>
        <View style={styles.badgeRow}>
          <Badge
            label={user?.isVerified ? "Email Verified" : "Unverified"}
            tone={user?.isVerified ? "success" : "warning"}
          />
          <Badge label={`Tier ${user?.verificationTier || "T1"}`} tone="primary" />
          {user?.role && user.role !== "student" ? (
            <Badge label={user.role} tone="neutral" />
          ) : null}
        </View>
      </View>

      {!user?.isVerified ? (
        <Card style={styles.warnCard}>
          <Text style={styles.warnTitle}>Verify your institutional email</Text>
          <Text style={styles.warnText}>
            Offering and booking rides requires a verified .edu / .ac.in email address.
          </Text>
          <Button
            title="Resend Verification Email"
            onPress={handleResend}
            variant="outline"
            style={{ marginTop: spacing.md }}
          />
        </Card>
      ) : null}

      <View style={styles.kpiGrid}>
        <Card style={styles.kpi}>
          <Text style={styles.kpiVal}>{stats?.completedRides ?? user?.completedRidesCount ?? 0}</Text>
          <Text style={styles.kpiLabel}>Completed Trips</Text>
        </Card>
        <Card style={styles.kpi}>
          <Text style={[styles.kpiVal, { color: colors.accent }]}>
            {(stats?.co2SavedKg ?? 0).toFixed(1)} kg
          </Text>
          <Text style={styles.kpiLabel}>CO₂ Saved</Text>
        </Card>
        <Card style={styles.kpi}>
          <Text style={styles.kpiVal}>₹{Math.round(stats?.estimatedSavingsInr ?? 0)}</Text>
          <Text style={styles.kpiLabel}>Est. Savings</Text>
        </Card>
        <Card style={styles.kpi}>
          <Text style={[styles.kpiVal, { color: colors.primaryDark }]}>
            {Math.round(stats?.trustScore ?? user?.trustScore ?? 85)}
          </Text>
          <Text style={styles.kpiLabel}>Trust Score</Text>
        </Card>
      </View>

      <Text style={styles.sectionTitle}>Quick Actions</Text>
      <View style={styles.actionRow}>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.primary }]}
          onPress={() => navigation.navigate("Search")}
        >
          <Text style={styles.actionTitle}>Find a Ride</Text>
          <Text style={styles.actionSub}>Smart match & filters</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.accent }]}
          onPress={() => navigation.navigate("Offer")}
        >
          <Text style={styles.actionTitle}>Offer a Ride</Text>
          <Text style={styles.actionSub}>Split fuel costs</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.actionRow}>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.dark }]}
          onPress={() => navigation.navigate("MyRides")}
        >
          <Text style={styles.actionTitle}>My Rides</Text>
          <Text style={styles.actionSub}>Chat, PIN & live GPS</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.danger }]}
          onPress={() => navigation.navigate("Safety")}
        >
          <Text style={styles.actionTitle}>SOS & Safety</Text>
          <Text style={styles.actionSub}>Emergency & responder</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: 32 },
  hero: {
    backgroundColor: colors.dark,
    borderRadius: radius.lg,
    padding: spacing.xl,
    marginBottom: spacing.lg,
  },
  greeting: { color: "#cbd5e1", fontSize: 14 },
  name: { color: "#fff", fontSize: 24, fontWeight: "800", marginTop: 2 },
  badgeRow: { flexDirection: "row", gap: 8, marginTop: spacing.md, flexWrap: "wrap" },
  warnCard: { backgroundColor: colors.warningSoft, borderColor: "#fcd34d" },
  warnTitle: { fontSize: 15, fontWeight: "700", color: "#92400e" },
  warnText: { fontSize: 13, color: "#78350f", marginTop: 4 },
  kpiGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md, marginBottom: spacing.md },
  kpi: { width: "47.5%", marginBottom: 0, alignItems: "center", paddingVertical: spacing.lg },
  kpiVal: { fontSize: 22, fontWeight: "800", color: colors.text },
  kpiLabel: { fontSize: 12, color: colors.textMuted, marginTop: 4, fontWeight: "600" },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: colors.text, marginBottom: spacing.md },
  actionRow: { flexDirection: "row", gap: spacing.md, marginBottom: spacing.md },
  actionBtn: { flex: 1, borderRadius: radius.lg, padding: spacing.lg },
  actionTitle: { color: "#fff", fontSize: 16, fontWeight: "800" },
  actionSub: { color: "rgba(255,255,255,0.82)", fontSize: 12, marginTop: 3 },
});
