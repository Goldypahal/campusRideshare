import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Linking,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Badge, Button, Card, EmptyState, Field } from "../components/UI";
import { apiRequest } from "../lib/api";
import { useAuth } from "../lib/authContext";
import { colors, radius, spacing } from "../theme";
import type { ExternalProvider, Ride } from "../types";

export const SearchScreen: React.FC = () => {
  const { user } = useAuth();
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [date, setDate] = useState("");
  const [rides, setRides] = useState<Ride[]>([]);
  const [providers, setProviders] = useState<ExternalProvider[]>([]);
  const [loading, setLoading] = useState(false);
  const [bookingRide, setBookingRide] = useState<Ride | null>(null);
  const [seats, setSeats] = useState("1");
  const [note, setNote] = useState("");
  const [showFallback, setShowFallback] = useState(false);
  const [splitFare, setSplitFare] = useState("250");
  const [splitCount, setSplitCount] = useState("2");

  const searchRides = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (origin.trim()) qs.set("origin", origin.trim());
      if (destination.trim()) qs.set("destination", destination.trim());
      if (date.trim()) qs.set("date", date.trim());

      const res = await apiRequest<any>("GET", `/api/rides/search?${qs.toString()}`);
      const list: Ride[] = Array.isArray(res) ? res : res?.rides || [];
      setRides(list);
    } catch (err: any) {
      Alert.alert("Search Error", err?.message || "Could not load rides.");
    } finally {
      setLoading(false);
    }
  }, [origin, destination, date]);

  const loadProviders = useCallback(async () => {
    try {
      const res = await apiRequest<any>("GET", "/api/external-rides/providers");
      setProviders(res?.providers || []);
    } catch {
      // Optional fallback list
    }
  }, []);

  useEffect(() => {
    void searchRides();
    void loadProviders();
  }, [searchRides, loadProviders]);

  const handleBook = async () => {
    if (!bookingRide) return;
    const seatNum = Math.max(1, parseInt(seats, 10) || 1);
    try {
      await apiRequest("POST", `/api/rides/${bookingRide.id}/requests`, {
        seatsRequested: seatNum,
        message: note.trim() || undefined,
      });
      Alert.alert("Request Sent", "The driver has been notified of your seat request.");
      setBookingRide(null);
      setNote("");
      void searchRides();
    } catch (err: any) {
      Alert.alert("Booking Failed", err?.message || "Could not submit ride request.");
    }
  };

  const handleExternalHandoff = async (provider: ExternalProvider) => {
    try {
      const res = await apiRequest<{ deepLink?: string; url?: string }>(
        "POST",
        "/api/external-rides/handoff",
        {
          provider: provider.id,
          origin: origin.trim() || "Campus Main Gate",
          destination: destination.trim() || "Chandigarh Railway Station",
        }
      );
      const target = res?.deepLink || res?.url;
      if (target) {
        await Linking.openURL(target);
      } else {
        Alert.alert("Handoff Ready", `External ride handoff logged for ${provider.name}.`);
      }
    } catch (err: any) {
      Alert.alert("Handoff Error", err?.message || `Could not open ${provider.name}.`);
    }
  };

  const perPerson =
    (parseFloat(splitFare) || 0) / Math.max(1, parseInt(splitCount, 10) || 1);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={searchRides} />}
    >
      <Card>
        <Text style={styles.cardTitle}>Search Campus Rides</Text>
        <Field label="Origin" value={origin} onChangeText={setOrigin} placeholder="Hostel B / Main Gate" />
        <Field label="Destination" value={destination} onChangeText={setDestination} placeholder="Academic Block A / Railway Station" />
        <Field label="Date (YYYY-MM-DD, optional)" value={date} onChangeText={setDate} placeholder="2026-12-21" />
        <View style={{ flexDirection: "row", gap: spacing.sm }}>
          <Button title="Search" onPress={searchRides} loading={loading} style={{ flex: 1 }} />
          <Button
            title="External Fallback"
            onPress={() => setShowFallback(true)}
            variant="secondary"
            style={{ flex: 1 }}
          />
        </View>
      </Card>

      {rides.length === 0 ? (
        <EmptyState
          title="No matching campus rides"
          subtitle="Try clearing filters, offering a ride, or using the external ride-hailing fallback."
        />
      ) : (
        rides.map((r) => (
          <Card key={r.id}>
            <View style={styles.rowBetween}>
              <Text style={styles.route}>{r.origin} → {r.destination}</Text>
              <Badge label={`${r.availableSeats} seats`} tone={r.availableSeats > 0 ? "success" : "danger"} />
            </View>
            <Text style={styles.meta}>
              {r.date} at {r.time} • {r.costEstimate}
            </Text>
            {r.driver ? (
              <Text style={styles.driver}>
                Driver: {r.driver.fullName} ({r.driver.academicYear}) • ★ {Number(r.driver.rating || 0).toFixed(1)}
              </Text>
            ) : null}
            {r.notes ? <Text style={styles.notes}>{r.notes}</Text> : null}
            {r.driverId !== user?.id && r.availableSeats > 0 ? (
              <Button
                title="Request Seat"
                onPress={() => {
                  setBookingRide(r);
                  setSeats("1");
                }}
                style={{ marginTop: spacing.md }}
              />
            ) : null}
          </Card>
        ))
      )}

      {/* Request Seat Modal */}
      <Modal visible={Boolean(bookingRide)} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Request Seat</Text>
            <Text style={styles.meta}>
              {bookingRide?.origin} → {bookingRide?.destination} ({bookingRide?.date} {bookingRide?.time})
            </Text>
            <Field label="Seats Requested" value={seats} onChangeText={setSeats} keyboardType="number-pad" />
            <Field label="Message to Driver (optional)" value={note} onChangeText={setNote} placeholder="Pickup at gate 2?" />
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              <Button title="Cancel" onPress={() => setBookingRide(null)} variant="secondary" style={{ flex: 1 }} />
              <Button title="Send Request" onPress={handleBook} variant="success" style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>

      {/* External Ride-Hailing Fallback Modal */}
      <Modal visible={showFallback} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>External Ride Fallback</Text>
            <Text style={styles.notes}>
              Estimated fare-split calculator when no campus ride matches your time window.
            </Text>
            <View style={{ flexDirection: "row", gap: spacing.sm, marginTop: spacing.md }}>
              <View style={{ flex: 1 }}>
                <Field label="Est. Fare (₹)" value={splitFare} onChangeText={setSplitFare} keyboardType="numeric" />
              </View>
              <View style={{ flex: 1 }}>
                <Field label="Co-riders" value={splitCount} onChangeText={setSplitCount} keyboardType="number-pad" />
              </View>
            </View>
            <Card style={{ backgroundColor: colors.primarySoft, borderColor: "#7dd3fc" }}>
              <Text style={{ fontWeight: "700", color: colors.primaryDark }}>
                Estimated share per person: ₹{perPerson.toFixed(0)}
              </Text>
            </Card>
            {providers.map((p) => (
              <Button
                key={p.id}
                title={`Open ${p.name}`}
                onPress={() => handleExternalHandoff(p)}
                variant="outline"
                style={{ marginBottom: spacing.sm }}
              />
            ))}
            <Button title="Close" onPress={() => setShowFallback(false)} variant="secondary" />
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: 32 },
  cardTitle: { fontSize: 17, fontWeight: "700", color: colors.text, marginBottom: spacing.md },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  route: { fontSize: 16, fontWeight: "700", color: colors.text, flex: 1 },
  meta: { fontSize: 13.5, color: colors.primaryDark, fontWeight: "600", marginTop: 6 },
  driver: { fontSize: 13, color: colors.textMuted, marginTop: 4 },
  notes: { fontSize: 12.5, color: colors.textSubtle, marginTop: 6 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15,23,42,0.55)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.xl,
  },
  modalTitle: { fontSize: 19, fontWeight: "800", color: colors.text, marginBottom: 4 },
});
