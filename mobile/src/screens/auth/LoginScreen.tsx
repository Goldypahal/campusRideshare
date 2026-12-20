import React, { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Button, Card, Field } from "../../components/UI";
import { useAuth } from "../../lib/authContext";
import { getApiUrl, setApiUrlOverride } from "../../lib/config";
import { colors, spacing } from "../../theme";

export const LoginScreen: React.FC<{ navigation: any }> = ({ navigation }) => {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [serverUrl, setServerUrl] = useState(getApiUrl());
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!email.trim() || !password) {
      Alert.alert("Missing fields", "Enter your institutional email and password.");
      return;
    }
    setLoading(true);
    try {
      await login(email.trim().toLowerCase(), password);
    } catch (err: any) {
      Alert.alert("Sign In Failed", err?.message || "Invalid email or password.");
    } finally {
      setLoading(false);
    }
  };

  const handleSaveServer = async () => {
    try {
      const updated = await setApiUrlOverride(serverUrl);
      Alert.alert("Server Updated", `Now pointing to:\n${updated}`);
      setShowServerConfig(false);
    } catch (err: any) {
      Alert.alert("Invalid URL", err?.message || "Must start with http:// or https://");
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      style={styles.flex}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <Text style={styles.brand}>CampusRideshare</Text>
          <Text style={styles.tagline}>
            Verified, safe, and sustainable student ride-sharing
          </Text>
        </View>

        <Card>
          <Text style={styles.heading}>Sign In</Text>
          <Field
            label="Institutional Email"
            value={email}
            onChangeText={setEmail}
            placeholder="you@campus.edu"
            autoCapitalize="none"
            keyboardType="email-address"
          />
          <Field
            label="Password"
            value={password}
            onChangeText={setPassword}
            placeholder="Enter password"
            secureTextEntry
          />
          <Button title="Sign In" onPress={handleLogin} loading={loading} />

          <View style={styles.links}>
            <TouchableOpacity onPress={() => navigation.navigate("ForgotPassword")}>
              <Text style={styles.link}>Forgot password?</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => navigation.navigate("Register")}>
              <Text style={styles.linkStrong}>Create account</Text>
            </TouchableOpacity>
          </View>
        </Card>

        <TouchableOpacity
          onPress={() => setShowServerConfig((v) => !v)}
          style={styles.serverToggle}
        >
          <Text style={styles.serverToggleText}>
            Backend: {getApiUrl()} ({showServerConfig ? "hide" : "change"})
          </Text>
        </TouchableOpacity>

        {showServerConfig ? (
          <Card>
            <Field
              label="Backend API URL"
              value={serverUrl}
              onChangeText={setServerUrl}
              placeholder="https://campusrideshare-api.onrender.com"
              autoCapitalize="none"
            />
            <Button title="Save Server URL" onPress={handleSaveServer} variant="secondary" />
          </Card>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  container: { flexGrow: 1, justifyContent: "center", padding: spacing.xl },
  hero: { alignItems: "center", marginBottom: spacing.xxl },
  brand: { fontSize: 30, fontWeight: "800", color: colors.dark, letterSpacing: -0.5 },
  tagline: { fontSize: 14, color: colors.textMuted, marginTop: 6, textAlign: "center" },
  heading: { fontSize: 20, fontWeight: "700", color: colors.text, marginBottom: spacing.lg },
  links: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: spacing.lg,
  },
  link: { fontSize: 14, color: colors.textMuted },
  linkStrong: { fontSize: 14, color: colors.primaryDark, fontWeight: "700" },
  serverToggle: { alignItems: "center", marginTop: spacing.sm, paddingVertical: 8 },
  serverToggleText: { fontSize: 12, color: colors.textSubtle },
});
