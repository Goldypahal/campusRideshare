import React, { useCallback, useEffect, useState } from "react";
import { Alert, Linking, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import * as Location from "expo-location";
import { Badge, Button, Card, EmptyState, Field } from "../components/UI";
import { apiRequest } from "../lib/api";
import { useAuth } from "../lib/authContext";
import { useI18n } from "../lib/i18n";
import { wsClient } from "../lib/wsClient";
import { colors, spacing } from "../theme";
import type { SafetyIncident } from "../types";

export const SafetyScreen: React.FC = () => {
  const { user } = useAuth();
  const { t } = useI18n();
  const [sosNote, setSosNote] = useState("");
  const [sendingSos, setSendingSos] = useState(false);
  const [incidents, setIncidents] = useState<SafetyIncident[]>([]);
  const [loading, setLoading] = useState(false);

  const isResponder = ["responder", "admin", "super_admin", "moderator"].includes(
    (user?.role || "student").toLowerCase()
  );

  const loadIncidents = useCallback(async () => {
    if (!isResponder) return;
    setLoading(true);
    try {
      const res = await apiRequest<any>("GET", "/api/safety/incidents");
      setIncidents(Array.isArray(res) ? res : res?.incidents || []);
    } catch {
      // Non-fatal if unauthorized
    } finally {
      setLoading(false);
    }
  }, [isResponder]);

  useEffect(() => {
    void loadIncidents();
  }, [loadIncidents]);

  useEffect(() => {
    if (!isResponder) return;
    return wsClient.subscribe((evt) => {
      if (evt?.type === "sos_alert" || evt?.type === "safety_incident_updated") {
        void loadIncidents();
      }
    });
  }, [isResponder, loadIncidents]);

  const handleTriggerSos = () => {
    Alert.alert(
      "Trigger SOS Emergency?",
      "This immediately alerts online campus responders and starts the 60s off-app escalation timer.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Send SOS Now",
          style: "destructive",
          onPress: async () => {
            setSendingSos(true);
            try {
              let latitude: number | undefined;
              let longitude: number | undefined;
              try {
                const { status } = await Location.requestForegroundPermissionsAsync();
                if (status === "granted") {
                  const pos = await Location.getCurrentPositionAsync({
                    accuracy: Location.Accuracy.Balanced,
                  });
                  latitude = pos.coords.latitude;
                  longitude = pos.coords.longitude;
                }
              } catch {
                // Proceed with SOS even if GPS unavailable
              }

              await apiRequest("POST", "/api/safety/sos", {
                description: sosNote.trim() || "Emergency SOS triggered from mobile app",
                severity: "critical",
                latitude,
                longitude,
              });
              setSosNote("");
              Alert.alert(
                "SOS Dispatched",
                "Campus safety responders have been notified. If you are in immediate danger, call 112."
              );
              void loadIncidents();
            } catch (err: any) {
              Alert.alert("SOS Failed", err?.message || "Please call 112 immediately.");
            } finally {
              setSendingSos(false);
            }
          },
        },
      ]
    );
  };

  const handleUpdateIncident = async (id: string, status: "acknowledged" | "resolved") => {
    try {
      await apiRequest("PATCH", `/api/safety/incidents/${id}`, { status });
      void loadIncidents();
    } catch (err: any) {
      Alert.alert("Update Failed", err?.message || "Could not update incident.");
    }
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={loadIncidents} />}
    >
      <Card style={styles.sosCard}>
        <Text style={styles.sosTitle}>Emergency Safety Center</Text>
        <Text style={styles.sosDesc}>
          Triggers a persistent incident dispatched over live WebSockets to campus responders.
          For immediate public emergency assistance, call 112 directly.
        </Text>
        <Field
          label="Situation Note (optional)"
          value={sosNote}
          onChangeText={setSosNote}
          placeholder="Near Main Gate / vehicle detail..."
        />
        <Button
          title={t("sosButton")}
          onPress={handleTriggerSos}
          variant="danger"
          loading={sendingSos}
          style={{ marginBottom: spacing.sm }}
        />
        <Button
          title={t("call112")}
          onPress={() => void Linking.openURL("tel:112")}
          variant="outline"
        />
      </Card>

      <Card>
        <Text style={styles.subTitle}>Safety Tools</Text>
        <Text style={styles.toolText}>
          • 4-Digit Trip-Start PIN: generate or verify in My Rides before boarding.{"\n"}
          • Live GPS Tracking: share ride coordinates with emergency safety desk.{"\n"}
          • Expiring Share-My-Trip Link: read-only tracking link for family & friends.
        </Text>
      </Card>

      {isResponder ? (
        <>
          <Text style={styles.sectionTitle}>Responder Console ({incidents.length})</Text>
          {incidents.length === 0 ? (
            <EmptyState
              title="No active SOS incidents"
              subtitle="Live campus alerts will appear here automatically."
            />
          ) : (
            incidents.map((inc) => (
              <Card key={inc.id}>
                <View style={styles.rowBetween}>
                  <Text style={styles.incType}>{inc.type || "SOS"}</Text>
                  <Badge
                    label={inc.status}
                    tone={inc.status === "open" ? "danger" : inc.status === "acknowledged" ? "warning" : "success"}
                  />
                </View>
                <Text style={styles.incDesc}>{inc.description || "Emergency alert"}</Text>
                {inc.latitude && inc.longitude ? (
                  <Text style={styles.coords}>
                    GPS: {inc.latitude.toFixed(5)}, {inc.longitude.toFixed(5)}
                  </Text>
                ) : null}
                <View style={{ flexDirection: "row", gap: spacing.sm, marginTop: spacing.md }}>
                  {inc.status === "open" ? (
                    <Button
                      title="Acknowledge"
                      onPress={() => handleUpdateIncident(inc.id, "acknowledged")}
                      variant="secondary"
                      style={{ flex: 1 }}
                    />
                  ) : null}
                  {inc.status !== "resolved" ? (
                    <Button
                      title="Resolve"
                      onPress={() => handleUpdateIncident(inc.id, "resolved")}
                      variant="success"
                      style={{ flex: 1 }}
                    />
                  ) : null}
                </View>
              </Card>
            ))
          )}
        </>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: 32 },
  sosCard: { borderColor: "#fda4af", backgroundColor: "#fff1f2" },
  sosTitle: { fontSize: 19, fontWeight: "800", color: colors.danger, marginBottom: 4 },
  sosDesc: { fontSize: 13, color: "#881337", marginBottom: spacing.md, lineHeight: 18 },
  subTitle: { fontSize: 15, fontWeight: "700", color: colors.text, marginBottom: 6 },
  toolText: { fontSize: 13, color: colors.textMuted, lineHeight: 20 },
  sectionTitle: { fontSize: 16, fontWeight: "800", color: colors.text, marginVertical: spacing.md },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  incType: { fontSize: 15, fontWeight: "700", color: colors.text },
  incDesc: { fontSize: 13.5, color: colors.textMuted, marginTop: 6 },
  coords: { fontSize: 12, color: colors.primaryDark, marginTop: 4, fontWeight: "600" },
});
