import React, { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Modal,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import * as Location from "expo-location";
import { Badge, Button, Card, EmptyState, Field } from "../components/UI";
import { apiRequest } from "../lib/api";
import { useAuth } from "../lib/authContext";
import { wsClient } from "../lib/wsClient";
import { colors, radius, spacing } from "../theme";
import type { ChatMessage, Ride, RideRequest } from "../types";

export const MyRidesScreen: React.FC = () => {
  const { user } = useAuth();
  const [tab, setTab] = useState<"offered" | "booked">("offered");
  const [offered, setOffered] = useState<Ride[]>([]);
  const [requests, setRequests] = useState<RideRequest[]>([]);
  const [loading, setLoading] = useState(false);

  // Chat modal
  const [chatRide, setChatRide] = useState<Ride | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");

  // Trip PIN modal
  const [pinRide, setPinRide] = useState<Ride | null>(null);
  const [pinInput, setPinInput] = useState("");

  // Rating modal
  const [ratingRide, setRatingRide] = useState<Ride | null>(null);
  const [ratingStars, setRatingStars] = useState("5");
  const [ratingComment, setRatingComment] = useState("");

  // Live GPS sharing tracker
  const [trackingRideId, setTrackingRideId] = useState<string | null>(null);

  const loadRides = useCallback(async () => {
    setLoading(true);
    try {
      const [myOffered, myReqs] = await Promise.all([
        apiRequest<any>("GET", "/api/rides/my-rides").catch(() => ({ rides: [] })),
        apiRequest<any>("GET", "/api/requests/my-requests").catch(() => ({ requests: [] })),
      ]);
      setOffered(Array.isArray(myOffered) ? myOffered : myOffered?.rides || myOffered?.offered || []);
      setRequests(Array.isArray(myReqs) ? myReqs : myReqs?.requests || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRides();
  }, [loadRides]);

  useEffect(() => {
    return wsClient.subscribe((evt) => {
      if (evt?.type === "new_message" && chatRide && evt.message?.rideId === chatRide.id) {
        setMessages((prev) => [...prev, evt.message]);
      }
      if (evt?.type === "ride_updated" || evt?.type === "request_updated") {
        void loadRides();
      }
    });
  }, [chatRide, loadRides]);

  const openChat = async (ride: Ride) => {
    setChatRide(ride);
    wsClient.send({ type: "join_ride", rideId: ride.id });
    try {
      const res = await apiRequest<any>("GET", `/api/messages/${ride.id}`);
      setMessages(Array.isArray(res) ? res : res?.messages || []);
    } catch {
      setMessages([]);
    }
  };

  const sendMessage = async () => {
    if (!chatRide || !chatDraft.trim()) return;
    const text = chatDraft.trim();
    setChatDraft("");
    try {
      const res = await apiRequest<any>("POST", "/api/messages", {
        rideId: chatRide.id,
        content: text,
      });
      const msg: ChatMessage = res?.message || res;
      setMessages((prev) => [...prev, msg]);
    } catch (err: any) {
      Alert.alert("Send Failed", err?.message || "Could not deliver message.");
    }
  };

  const handleCompleteRide = async (ride: Ride) => {
    try {
      await apiRequest("PATCH", `/api/rides/${ride.id}/status`, { status: "completed" });
      if (trackingRideId === ride.id) setTrackingRideId(null);
      Alert.alert("Ride Completed", "Trip marked completed.");
      void loadRides();
    } catch (err: any) {
      Alert.alert("Cannot Complete", err?.message || "Ride is not eligible for completion yet.");
    }
  };

  const handleGeneratePin = async (ride: Ride) => {
    try {
      const res = await apiRequest<{ pin?: string; message?: string }>(
        "POST",
        `/api/safety/rides/${ride.id}/trip-pin`
      );
      Alert.alert("Trip-Start PIN", res?.pin ? `Share this PIN with your driver: ${res.pin}` : res?.message || "PIN generated.");
    } catch (err: any) {
      Alert.alert("PIN Error", err?.message || "Could not generate trip PIN.");
    }
  };

  const handleVerifyPin = async () => {
    if (!pinRide || pinInput.trim().length !== 4) {
      Alert.alert("Invalid PIN", "Enter the 4-digit trip-start PIN.");
      return;
    }
    try {
      await apiRequest("POST", `/api/safety/rides/${pinRide.id}/verify-pin`, { pin: pinInput.trim() });
      Alert.alert("Verified", "Trip-start PIN verified! Have a safe ride.");
      setPinRide(null);
      setPinInput("");
    } catch (err: any) {
      Alert.alert("Verification Failed", err?.message || "Incorrect PIN.");
    }
  };

  const handleShareTrip = async (ride: Ride) => {
    try {
      const res = await apiRequest<{ shareUrl?: string; token?: string }>(
        "POST",
        `/api/safety/rides/${ride.id}/share-link`,
        { expiresInMinutes: 120 }
      );
      const link = res?.shareUrl || `Share token: ${res?.token}`;
      await Share.share({
        message: `Track my CampusRideshare trip (${ride.origin} → ${ride.destination}): ${link}`,
      });
    } catch (err: any) {
      Alert.alert("Share Failed", err?.message || "Could not generate share link.");
    }
  };

  const handleShareGpsOnce = async (ride: Ride) => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        Alert.alert("Permission Needed", "Location permission is required to share live GPS.");
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      await apiRequest("POST", `/api/safety/rides/${ride.id}/location`, {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        heading: pos.coords.heading ?? 0,
      });
      setTrackingRideId(ride.id);
      Alert.alert("GPS Shared", "Your current ride coordinates were updated for safety tracking.");
    } catch (err: any) {
      Alert.alert("GPS Error", err?.message || "Could not share location.");
    }
  };

  const handleCancelRequest = async (req: RideRequest) => {
    try {
      await apiRequest("PATCH", `/api/requests/${req.id}`, { status: "cancelled" });
      Alert.alert("Cancelled", "Your seat request has been cancelled.");
      void loadRides();
    } catch (err: any) {
      Alert.alert("Cancel Failed", err?.message || "Could not cancel request.");
    }
  };

  const handleSubmitRating = async () => {
    if (!ratingRide) return;
    const score = Math.min(5, Math.max(1, parseInt(ratingStars, 10) || 5));
    try {
      await apiRequest("POST", "/api/ratings", {
        rideId: ratingRide.id,
        ratedUserId: ratingRide.driverId,
        score,
        comment: ratingComment.trim() || undefined,
      });
      Alert.alert("Thank You", "Your rating has been saved.");
      setRatingRide(null);
      setRatingComment("");
    } catch (err: any) {
      Alert.alert("Rating Failed", err?.message || "Could not submit rating.");
    }
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={loadRides} />}
    >
      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.tabBtn, tab === "offered" && styles.tabActive]}
          onPress={() => setTab("offered")}
        >
          <Text style={[styles.tabText, tab === "offered" && styles.tabTextActive]}>
            Offered ({offered.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, tab === "booked" && styles.tabActive]}
          onPress={() => setTab("booked")}
        >
          <Text style={[styles.tabText, tab === "booked" && styles.tabTextActive]}>
            Booked ({requests.length})
          </Text>
        </TouchableOpacity>
      </View>

      {tab === "offered" ? (
        offered.length === 0 ? (
          <EmptyState title="No offered rides yet" subtitle="Publish a campus ride from the Offer tab." />
        ) : (
          offered.map((r) => (
            <Card key={r.id}>
              <View style={styles.rowBetween}>
                <Text style={styles.route}>{r.origin} → {r.destination}</Text>
                <Badge label={r.status} tone={r.status === "completed" ? "success" : "primary"} />
              </View>
              <Text style={styles.meta}>
                {r.date} {r.time} • {r.availableSeats}/{r.totalSeats} seats left • {r.costEstimate}
              </Text>
              <View style={styles.btnGrid}>
                <Button title="Chat" onPress={() => openChat(r)} variant="outline" style={styles.halfBtn} />
                <Button title="Verify PIN" onPress={() => setPinRide(r)} variant="secondary" style={styles.halfBtn} />
                <Button title="Share GPS" onPress={() => handleShareGpsOnce(r)} variant="secondary" style={styles.halfBtn} />
                <Button title="Share Link" onPress={() => handleShareTrip(r)} variant="outline" style={styles.halfBtn} />
              </View>
              {r.status !== "completed" && r.status !== "cancelled" ? (
                <Button
                  title="Mark Completed"
                  onPress={() => handleCompleteRide(r)}
                  variant="success"
                  style={{ marginTop: spacing.sm }}
                />
              ) : null}
            </Card>
          ))
        )
      ) : requests.length === 0 ? (
        <EmptyState title="No booked rides yet" subtitle="Request a seat from the Search tab." />
      ) : (
        requests.map((req) => (
          <Card key={req.id}>
            <View style={styles.rowBetween}>
              <Text style={styles.route}>
                {req.ride ? `${req.ride.origin} → ${req.ride.destination}` : `Ride ${req.rideId.slice(0, 6)}`}
              </Text>
              <Badge
                label={req.status}
                tone={req.status === "accepted" ? "success" : req.status === "pending" ? "warning" : "neutral"}
              />
            </View>
            <Text style={styles.meta}>
              {req.seatsRequested} seat(s) {req.ride ? `• ${req.ride.date} ${req.ride.time}` : ""}
            </Text>
            {req.ride && req.status === "accepted" ? (
              <View style={styles.btnGrid}>
                <Button title="Chat" onPress={() => openChat(req.ride!)} variant="outline" style={styles.halfBtn} />
                <Button title="Get Trip PIN" onPress={() => handleGeneratePin(req.ride!)} variant="secondary" style={styles.halfBtn} />
                <Button title="Share Link" onPress={() => handleShareTrip(req.ride!)} variant="outline" style={styles.halfBtn} />
                {req.ride.status === "completed" ? (
                  <Button title="Rate Driver" onPress={() => setRatingRide(req.ride!)} variant="success" style={styles.halfBtn} />
                ) : null}
              </View>
            ) : null}
            {req.status === "pending" ? (
              <Button
                title="Cancel Request"
                onPress={() => handleCancelRequest(req)}
                variant="danger"
                style={{ marginTop: spacing.sm }}
              />
            ) : null}
          </Card>
        ))
      )}

      {/* Chat Modal */}
      <Modal visible={Boolean(chatRide)} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: "80%" }]}>
            <Text style={styles.modalTitle}>
              Chat: {chatRide?.origin} → {chatRide?.destination}
            </Text>
            <ScrollView style={{ maxHeight: 280, marginVertical: spacing.md }}>
              {messages.length === 0 ? (
                <Text style={styles.emptyChat}>No messages yet. Say hello!</Text>
              ) : (
                messages.map((m) => {
                  const mine = m.senderId === user?.id;
                  return (
                    <View
                      key={m.id}
                      style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleOther]}
                    >
                      <Text style={{ color: mine ? "#fff" : colors.text }}>{m.content}</Text>
                    </View>
                  );
                })
              )}
            </ScrollView>
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              <TextInput
                style={styles.chatInput}
                value={chatDraft}
                onChangeText={setChatDraft}
                placeholder="Write a message..."
              />
              <Button title="Send" onPress={sendMessage} />
            </View>
            <Button title="Close" onPress={() => setChatRide(null)} variant="secondary" style={{ marginTop: spacing.sm }} />
          </View>
        </View>
      </Modal>

      {/* PIN Modal */}
      <Modal visible={Boolean(pinRide)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Verify Trip-Start PIN</Text>
            <Field label="4-Digit PIN from Passenger" value={pinInput} onChangeText={setPinInput} keyboardType="number-pad" maxLength={4} />
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              <Button title="Cancel" onPress={() => setPinRide(null)} variant="secondary" style={{ flex: 1 }} />
              <Button title="Verify" onPress={handleVerifyPin} variant="success" style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>

      {/* Rating Modal */}
      <Modal visible={Boolean(ratingRide)} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Rate Your Trip</Text>
            <Field label="Stars (1–5)" value={ratingStars} onChangeText={setRatingStars} keyboardType="number-pad" maxLength={1} />
            <Field label="Comment (optional)" value={ratingComment} onChangeText={setRatingComment} placeholder="Safe & punctual!" />
            <View style={{ flexDirection: "row", gap: spacing.sm }}>
              <Button title="Cancel" onPress={() => setRatingRide(null)} variant="secondary" style={{ flex: 1 }} />
              <Button title="Submit" onPress={handleSubmitRating} variant="success" style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: 32 },
  tabRow: { flexDirection: "row", gap: spacing.sm, marginBottom: spacing.lg },
  tabBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
  },
  tabActive: { backgroundColor: colors.primary },
  tabText: { fontWeight: "700", color: colors.textMuted },
  tabTextActive: { color: "#fff" },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  route: { fontSize: 15.5, fontWeight: "700", color: colors.text, flex: 1 },
  meta: { fontSize: 13, color: colors.textMuted, marginTop: 6 },
  btnGrid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm, marginTop: spacing.md },
  halfBtn: { width: "48%", paddingVertical: 10 },
  modalBackdrop: { flex: 1, backgroundColor: "rgba(15,23,42,0.55)", justifyContent: "center", padding: spacing.lg },
  modalCard: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.xl },
  modalTitle: { fontSize: 17, fontWeight: "800", color: colors.text, marginBottom: spacing.sm },
  emptyChat: { color: colors.textSubtle, textAlign: "center", paddingVertical: 20 },
  bubble: { padding: 10, borderRadius: 12, marginBottom: 8, maxWidth: "82%" },
  bubbleMine: { alignSelf: "flex-end", backgroundColor: colors.primary },
  bubbleOther: { alignSelf: "flex-start", backgroundColor: colors.surfaceAlt },
  chatInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.text,
  },
});
