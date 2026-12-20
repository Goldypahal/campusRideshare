import React, { useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity } from "react-native";
import { Button, Card, Field } from "../../components/UI";
import { apiRequest } from "../../lib/api";
import { colors, spacing } from "../../theme";

export const ForgotPasswordScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [step, setStep] = useState<"request" | "reset">("request");
  const [loading, setLoading] = useState(false);

  const handleRequest = async () => {
    if (!email.trim()) {
      Alert.alert("Missing email", "Enter your account email.");
      return;
    }
    setLoading(true);
    try {
      await apiRequest("POST", "/api/auth/forgot-password", { email: email.trim().toLowerCase() }, { skipAuth: true });
      Alert.alert("Check Email", "If an account exists, a password reset link/token has been sent.");
      setStep("reset");
    } catch (err: any) {
      Alert.alert("Error", err?.message || "Could not request reset.");
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async () => {
    if (!token.trim() || newPassword.length < 10) {
      Alert.alert("Invalid Input", "Provide the reset token and a 10+ character new password.");
      return;
    }
    setLoading(true);
    try {
      await apiRequest("POST", "/api/auth/reset-password", { token: token.trim(), newPassword }, { skipAuth: true });
      Alert.alert("Password Reset", "Your password has been updated. Please sign in.");
      navigation.navigate("Login");
    } catch (err: any) {
      Alert.alert("Reset Failed", err?.message || "Invalid or expired reset token.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.title}>Reset Password</Text>
      <Card>
        {step === "request" ? (
          <>
            <Field
              label="Account Email"
              value={email}
              onChangeText={setEmail}
              placeholder="you@campus.edu"
              autoCapitalize="none"
              keyboardType="email-address"
            />
            <Button title="Send Reset Instructions" onPress={handleRequest} loading={loading} />
          </>
        ) : (
          <>
            <Field label="Reset Token" value={token} onChangeText={setToken} placeholder="Paste token from email" autoCapitalize="none" />
            <Field label="New Password (min 10 chars)" value={newPassword} onChangeText={setNewPassword} placeholder="NewStrongPass!1" secureTextEntry />
            <Button title="Update Password" onPress={handleReset} loading={loading} variant="success" />
          </>
        )}
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={styles.backText}>Back to Sign In</Text>
        </TouchableOpacity>
      </Card>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: "center", padding: spacing.xl, backgroundColor: colors.bg },
  title: { fontSize: 26, fontWeight: "800", color: colors.dark, marginBottom: spacing.lg },
  backBtn: { alignItems: "center", marginTop: spacing.lg },
  backText: { color: colors.primaryDark, fontWeight: "600" },
});
