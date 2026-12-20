import React, { useCallback, useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { Badge, Button, Card, Field } from "../components/UI";
import { apiRequest } from "../lib/api";
import { useAuth } from "../lib/authContext";
import { getApiUrl, setApiUrlOverride } from "../lib/config";
import { useI18n, type Lang } from "../lib/i18n";
import { colors, radius, spacing } from "../theme";
import type { VerificationSubmission } from "../types";

export const ProfileScreen: React.FC = () => {
  const { user, logout, refreshUser } = useAuth();
  const { lang, setLang, t } = useI18n();
  const [fullName, setFullName] = useState(user?.fullName || "");
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber || "");
  const [emergencyContactName, setEmergencyContactName] = useState(user?.emergencyContactName || "");
  const [emergencyContactPhone, setEmergencyContactPhone] = useState(user?.emergencyContactPhone || "");
  const [apiUrl, setApiUrl] = useState(getApiUrl());
  const [submissions, setSubmissions] = useState<VerificationSubmission[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const loadVerification = useCallback(async () => {
    try {
      const res = await apiRequest<any>("GET", "/api/verification/me");
      setSubmissions(res?.submissions || []);
    } catch {
      // Optional
    }
  }, []);

  useEffect(() => {
    void loadVerification();
  }, [loadVerification]);

  const handleSaveProfile = async () => {
    setSaving(true);
    try {
      await apiRequest("PATCH", "/api/users/me", {
        fullName: fullName.trim() || undefined,
        phoneNumber: phoneNumber.trim() || undefined,
        emergencyContactName: emergencyContactName.trim() || undefined,
        emergencyContactPhone: emergencyContactPhone.trim() || undefined,
      });
      await refreshUser();
      Alert.alert("Saved", "Profile updated.");
    } catch (err: any) {
      Alert.alert("Save Failed", err?.message || "Could not update profile.");
    } finally {
      setSaving(false);
    }
  };

  const uploadBase64Doc = async (
    tier: "T2" | "T3",
    documentType: "student_id" | "driver_license",
    filename: string,
    mimeType: string,
    base64: string
  ) => {
    setUploading(true);
    try {
      await apiRequest("POST", "/api/verification/submit", {
        tier,
        documentType,
        filename,
        mimeType,
        contentBase64: base64,
      });
      Alert.alert("Uploaded", "Document scanned and queued for moderator review.");
      void loadVerification();
    } catch (err: any) {
      Alert.alert("Upload Rejected", err?.message || "Document failed validation or malware scan.");
    } finally {
      setUploading(false);
    }
  };

  const pickPhotoAndUpload = async (tier: "T2" | "T3", documentType: "student_id" | "driver_license") => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Permission Needed", "Photo library access is required to upload ID images.");
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      base64: true,
      quality: 0.7,
    });
    if (!result.canceled && result.assets[0]?.base64) {
      const asset = result.assets[0];
      await uploadBase64Doc(
        tier,
        documentType,
        asset.fileName || `${documentType}.jpg`,
        asset.mimeType || "image/jpeg",
        asset.base64!
      );
    }
  };

  const pickPdfAndUpload = async (tier: "T2" | "T3", documentType: "student_id" | "driver_license") => {
    const result = await DocumentPicker.getDocumentAsync({
      type: ["application/pdf", "image/png", "image/jpeg"],
      copyToCacheDirectory: true,
    });
    if (!result.canceled && result.assets[0]) {
      const asset = result.assets[0];
      const base64 = await FileSystem.readAsStringAsync(asset.uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      await uploadBase64Doc(
        tier,
        documentType,
        asset.name,
        asset.mimeType || "application/pdf",
        base64
      );
    }
  };

  const handleExportData = async () => {
    try {
      const data = await apiRequest<any>("GET", "/api/users/me/export");
      Alert.alert(
        "DPDP Data Export Ready",
        `Export generated with ${Object.keys(data || {}).length} data sections.`
      );
    } catch (err: any) {
      Alert.alert("Export Failed", err?.message || "Could not export account data.");
    }
  };

  const handleSaveServer = async () => {
    try {
      const next = await setApiUrlOverride(apiUrl);
      Alert.alert("Server Updated", `Now connected to:\n${next}`);
    } catch (err: any) {
      Alert.alert("Invalid URL", err?.message);
    }
  };

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Card>
        <View style={styles.rowBetween}>
          <View>
            <Text style={styles.name}>{user?.fullName}</Text>
            <Text style={styles.email}>{user?.email}</Text>
          </View>
          <Badge label={`Tier ${user?.verificationTier || "T1"}`} tone="primary" />
        </View>
      </Card>

      <Card>
        <Text style={styles.sectionTitle}>Language (i18n)</Text>
        <View style={styles.langRow}>
          {(["en", "hi", "pa"] as Lang[]).map((code) => (
            <TouchableOpacity
              key={code}
              style={[styles.langBtn, lang === code && styles.langActive]}
              onPress={() => setLang(code)}
            >
              <Text style={[styles.langText, lang === code && { color: "#fff" }]}>
                {code === "en" ? "English" : code === "hi" ? "हिंदी" : "ਪੰਜਾਬੀ"}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </Card>

      <Card>
        <Text style={styles.sectionTitle}>Profile & Emergency Contact</Text>
        <Field label="Full Name" value={fullName} onChangeText={setFullName} />
        <Field label="Phone Number" value={phoneNumber} onChangeText={setPhoneNumber} keyboardType="phone-pad" />
        <Field label="Emergency Contact Name" value={emergencyContactName} onChangeText={setEmergencyContactName} />
        <Field label="Emergency Contact Phone" value={emergencyContactPhone} onChangeText={setEmergencyContactPhone} keyboardType="phone-pad" />
        <Button title="Save Profile" onPress={handleSaveProfile} loading={saving} />
      </Card>

      <Card>
        <Text style={styles.sectionTitle}>T2 / T3 Verification (ClamAV Scanned)</Text>
        <Text style={styles.hint}>
          Upload Student ID (T2) or Driver Licence (T3). Files are virus-scanned before entering moderator review.
        </Text>
        <View style={{ gap: spacing.sm, marginTop: spacing.md }}>
          <Button
            title="Upload Student ID Photo (T2)"
            onPress={() => pickPhotoAndUpload("T2", "student_id")}
            loading={uploading}
            variant="outline"
          />
          <Button
            title="Upload Driver Licence PDF/Image (T3)"
            onPress={() => pickPdfAndUpload("T3", "driver_license")}
            loading={uploading}
            variant="outline"
          />
        </View>
        {submissions.map((s) => (
          <View key={s.id} style={styles.subItem}>
            <Text style={{ fontWeight: "600", color: colors.text }}>
              {s.tier} • {s.documentType} ({s.malwareScanStatus})
            </Text>
            <Badge label={s.status} tone={s.status === "APPROVED" ? "success" : "warning"} />
          </View>
        ))}
      </Card>

      <Card>
        <Text style={styles.sectionTitle}>DPDP Privacy & Data Rights</Text>
        <Button title="Request Personal Data Export" onPress={handleExportData} variant="secondary" />
      </Card>

      <Card>
        <Text style={styles.sectionTitle}>Backend Server</Text>
        <Field label="API URL" value={apiUrl} onChangeText={setApiUrl} autoCapitalize="none" />
        <Button title="Update Server URL" onPress={handleSaveServer} variant="secondary" />
      </Card>

      <Button title={t("signOut")} onPress={() => void logout()} variant="danger" />
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: 40 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  name: { fontSize: 18, fontWeight: "800", color: colors.text },
  email: { fontSize: 13, color: colors.textMuted, marginTop: 2 },
  sectionTitle: { fontSize: 15.5, fontWeight: "700", color: colors.text, marginBottom: spacing.sm },
  hint: { fontSize: 12.5, color: colors.textMuted, lineHeight: 18 },
  langRow: { flexDirection: "row", gap: spacing.sm },
  langBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
  },
  langActive: { backgroundColor: colors.primary },
  langText: { fontWeight: "700", color: colors.textMuted, fontSize: 13 },
  subItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
});
