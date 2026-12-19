import i18n from "i18next";
import { initReactI18next } from "react-i18next";

const resources = {
  en: {
    translation: {
      nav: {
        dashboard: "Dashboard",
        findRides: "Find Rides",
        offerRide: "Offer a Ride",
        myRides: "My Rides",
        safetyConsole: "Safety Console",
        sos: "SOS",
        signIn: "Sign In",
        joinNow: "Join Now",
      },
      common: {
        skipToContent: "Skip to main content",
        language: "Language",
      },
    },
  },
  hi: {
    translation: {
      nav: {
        dashboard: "डैशबोर्ड",
        findRides: "राइड खोजें",
        offerRide: "राइड ऑफ़र करें",
        myRides: "मेरी राइड्स",
        safetyConsole: "सुरक्षा कंसोल",
        sos: "SOS",
        signIn: "साइन इन",
        joinNow: "जुड़ें",
      },
      common: {
        skipToContent: "मुख्य सामग्री पर जाएं",
        language: "भाषा",
      },
    },
  },
  pa: {
    translation: {
      nav: {
        dashboard: "ਡੈਸ਼ਬੋਰਡ",
        findRides: "ਰਾਈਡ ਲੱਭੋ",
        offerRide: "ਰਾਈਡ ਦਿਓ",
        myRides: "ਮੇਰੀਆਂ ਰਾਈਡਜ਼",
        safetyConsole: "ਸੁਰੱਖਿਆ ਕੰਸੋਲ",
        sos: "SOS",
        signIn: "ਸਾਈਨ ਇਨ",
        joinNow: "ਸ਼ਾਮਲ ਹੋਵੋ",
      },
      common: {
        skipToContent: "ਮੁੱਖ ਸਮੱਗਰੀ ਤੇ ਜਾਓ",
        language: "ਭਾਸ਼ਾ",
      },
    },
  },
};

i18n.use(initReactI18next).init({
  resources,
  lng: "en",
  fallbackLng: "en",
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
