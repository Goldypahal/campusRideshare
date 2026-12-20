import React, { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
} from "react-native";
import { Button, Card, Field } from "../../components/UI";
import { useAuth } from "../../lib/authContext";
import { colors, spacing } from "../../theme";

export const RegisterScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const { register } = useAuth();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [academicYear, setAcademicYear] = useState("Junior");
  const [gender, setGender] = useState("Female");
  const [major, setMajor] = useState("Computer Science");
  const [dateOfBirth, setDateOfBirth] = useState("2003-05-15");
  const [loading, setLoading] = useState(false);

  const handleRegister = async () => {
    if (!fullName.trim() || !email.trim() || password.length < 10) {
      Alert.alert(
        "Check your input",
        "Name, institutional email (.edu / .ac.in), and a 10+ character password are required."
      );
      return;
    }
    setLoading(true);
    try {
      await register({
        fullName: fullName.trim(),
        email: email.trim().toLowerCase(),
        password,
        academicYear: academicYear.trim() || "Junior",
        gender: gender.trim() || "Prefer not to say",
        major: major.trim() || "General",
        dateOfBirth: dateOfBirth.trim() || undefined,
      });
      Alert.alert(
        "Account Created",
        "Check your institutional email for the verification link to unlock ride offers and bookings."
      );
    } catch (err: any) {
      Alert.alert("Registration Failed", err?.message || "Could not create account.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <Text style={styles.title}>Create Student Account</Text>
        <Text style={styles.subtitle}>Only institutional .edu / .ac.in / .edu.in emails</Text>

        <Card>
          <Field label="Full Name" value={fullName} onChangeText={setFullName} placeholder="Aarav Sharma" />
          <Field
            label="Institutional Email"
            value={email}
            onChangeText={setEmail}
            placeholder="name@campus.edu"
            autoCapitalize="none"
            keyboardType="email-address"
          />
          <Field
            label="Password (min 10 chars)"
            value={password}
            onChangeText={setPassword}
            placeholder="StrongPassword!1"
            secureTextEntry
          />
          <Field label="Academic Year" value={academicYear} onChangeText={setAcademicYear} placeholder="Freshman / Sophomore / Junior / Senior" />
          <Field label="Gender" value={gender} onChangeText={setGender} placeholder="Male / Female / Non-binary" />
          <Field label="Major / Department" value={major} onChangeText={setMajor} placeholder="Computer Science" />
          <Field label="Date of Birth (YYYY-MM-DD)" value={dateOfBirth} onChangeText={setDateOfBirth} placeholder="2003-05-15" />

          <Button title="Create Account" onPress={handleRegister} loading={loading} variant="success" />
          <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
            <Text style={styles.backText}>Already have an account? Sign In</Text>
          </TouchableOpacity>
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  container: { padding: spacing.xl, paddingTop: spacing.xxl },
  title: { fontSize: 26, fontWeight: "800", color: colors.dark, marginBottom: 4 },
  subtitle: { fontSize: 13.5, color: colors.textMuted, marginBottom: spacing.lg },
  backBtn: { alignItems: "center", marginTop: spacing.lg },
  backText: { fontSize: 14, color: colors.primaryDark, fontWeight: "600" },
});
