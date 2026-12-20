# CampusRideshare Mobile App (Android & iOS)

Built with **Expo SDK 52**, **React Native**, and **TypeScript**. Connects directly to the existing CampusRideshare REST (`/api/*`) and native WebSocket (`/ws`) backend — zero mock data.

## Features Implemented
- **Auth & Sessions:** Institutional `.edu`/`.ac.in` registration, login, password reset, short-lived memory access JWTs, and rotating refresh tokens stored in `expo-secure-store` (via `X-Client-Type: mobile` opt-in).
- **Home Dashboard:** Real user stats (completed trips, CO₂ saved, estimated savings, trust score), unverified email banner with resend action, quick actions.
- **Ride Search & External Fallback:** Live `/api/rides/search` filters, seat booking request modal, and external Uber/Ola/Rapido fallback handoff + fare-split calculator.
- **Offer Ride:** Publish rides with UTC-compatible scheduling, seat bounds (1–4), cost-share estimate, and preferences.
- **My Rides:** Offered & booked tabs, live WebSocket co-rider chat, 4-digit Trip-Start PIN generation/verification, `expo-location` live GPS updates, expiring Share-My-Trip links, ride completion, and ratings.
- **Safety & SOS:** Emergency SOS trigger (attaches GPS coordinates if permitted), direct `tel:112` dial, and live WebSocket Responder Console for responder/admin roles.
- **Profile & Trust:** Profile & emergency contact editing, T2/T3 verification document upload (`expo-image-picker` / `expo-document-picker` base64 → ClamAV-scanned `/api/verification/submit`), `EN`/`HI`/`PA` language toggle, DPDP personal data export, and runtime API URL switcher.

## Quick Start (Local Development)

```bash
cd mobile
npm install
cp .env.example .env
npx expo start
```

- **Android Emulator:** `EXPO_PUBLIC_API_URL=http://10.0.2.2:5000` (default)
- **iOS Simulator:** `EXPO_PUBLIC_API_URL=http://localhost:5000`
- **Physical Phone (Expo Go on same Wi-Fi):** Set `EXPO_PUBLIC_API_URL=http://<YOUR_PC_LAN_IP>:5000` in `.env` (or tap **Backend: change** on the Login screen).
- **Production Backend:** Set `EXPO_PUBLIC_API_URL=https://campusrideshare-api.onrender.com` and `EXPO_PUBLIC_WS_URL=wss://campusrideshare-api.onrender.com`.

## Checks & Builds

```bash
npm run typecheck    # TypeScript strict check
npm run export:web   # Verify Metro production bundle
```

### Android APK / Play Store & iOS App Store (EAS Build)
```bash
npm install -g eas-cli
eas login
eas build -p android --profile preview   # Shareable APK
eas build -p android --profile production # Play Store AAB
eas build -p ios --profile production     # App Store IPA (requires Apple Developer account)
```
