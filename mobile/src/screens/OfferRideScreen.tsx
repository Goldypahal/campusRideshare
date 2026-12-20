import React, { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text } from "react-native";
import { Button, Card, Field } from "../components/UI";
import { apiRequest } from "../lib/api";
import { colors, spacing } from "../theme";

export const OfferRideScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [date, setDate] = useState(tomorrow);
  const [time, setTime] = useState("09:00");
  const [totalSeats, setTotalSeats] = useState("3");
  const [costEstimate, setCostEstimate] = useState("₹60");
  const [genderPreference, setGenderPreference] = useState("Any");
  const [academicYearPreference, setAcademicYearPreference] = useState("Any");
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);

  const handleOffer = async () => {
    if (!origin.trim() || !destination.trim() || !date.trim() || !time.trim()) {
      Alert.alert("Missing Details", "Origin, destination, date, and departure time are required.");
      return;
    }
    const seatsNum = parseInt(totalSeats, 10);
    if (Number.isNaN(seatsNum) || seatsNum < 1 || seatsNum > 4) {
      Alert.alert("Invalid Seats", "Total seats must be between 1 and 4.");
      return;
    }

    setLoading(true);
    try {
      await apiRequest("POST", "/api/rides", {
        origin: origin.trim(),
        destination: destination.trim(),
        date: date.trim(),
        time: time.trim(),
        totalSeats: seatsNum,
        costEstimate: costEstimate.trim() || "₹50",
        genderPreference: genderPreference.trim() || "Any",
        academicYearPreference: academicYearPreference.trim() || "Any",
        notes: notes.trim() || undefined,
      });
      Alert.alert("Ride Published", "Your ride is now live for verified students to discover.");
      setOrigin("");
      setDestination("");
      setNotes("");
      navigation.navigate("MyRides");
    } catch (err: any) {
      Alert.alert("Could Not Publish", err?.message || "Verify your email and age eligibility first.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Card>
        <Text style={styles.title}>Offer a Campus Ride</Text>
        <Text style={styles.subtitle}>
          Non-commercial fuel cost-sharing only (ADR 0005 caps enforced server-side).
        </Text>
        <Field label="Origin" value={origin} onChangeText={setOrigin} placeholder="Hostel B" />
        <Field label="Destination" value={destination} onChangeText={setDestination} placeholder="Academic Block A / Railway Station" />
        <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} placeholder="2026-12-21" />
        <Field label="Time (HH:MM 24h)" value={time} onChangeText={setTime} placeholder="09:00" />
        <Field label="Total Seats (1–4)" value={totalSeats} onChangeText={setTotalSeats} keyboardType="number-pad" />
        <Field label="Cost-Share Estimate" value={costEstimate} onChangeText={setCostEstimate} placeholder="₹60" />
        <Field label="Gender Preference" value={genderPreference} onChangeText={setGenderPreference} placeholder="Any / Female / Male" />
        <Field label="Academic Year Preference" value={academicYearPreference} onChangeText={setAcademicYearPreference} placeholder="Any / Senior / Junior" />
        <Field label="Notes (optional)" value={notes} onChangeText={setNotes} placeholder="Leaving from gate 1" multiline />
        <Button title="Publish Ride" onPress={handleOffer} loading={loading} variant="success" />
      </Card>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: 32 },
  title: { fontSize: 19, fontWeight: "800", color: colors.text, marginBottom: 4 },
  subtitle: { fontSize: 12.5, color: colors.textMuted, marginBottom: spacing.lg },
});
