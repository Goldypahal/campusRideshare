import React, { createContext, useContext, useState } from "react";

export type Lang = "en" | "hi" | "pa";

const dict: Record<Lang, Record<string, string>> = {
  en: {
    home: "Home",
    search: "Search",
    offer: "Offer",
    myRides: "My Rides",
    safety: "Safety",
    profile: "Profile",
    signIn: "Sign In",
    signOut: "Sign Out",
    welcome: "Welcome back",
    sosButton: "TRIGGER SOS EMERGENCY",
    call112: "Call Emergency 112",
  },
  hi: {
    home: "होम",
    search: "खोजें",
    offer: "राइड दें",
    myRides: "मेरी राइड्स",
    safety: "सुरक्षा",
    profile: "प्रोफ़ाइल",
    signIn: "साइन इन",
    signOut: "साइन आउट",
    welcome: "वापस स्वागत है",
    sosButton: "आपातकालीन SOS भेजें",
    call112: "आपातकालीन 112 पर कॉल करें",
  },
  pa: {
    home: "ਹੋਮ",
    search: "ਖੋਜੋ",
    offer: "ਰਾਈਡ ਦਿਓ",
    myRides: "ਮੇਰੀਆਂ ਰਾਈਡਾਂ",
    safety: "ਸੁਰੱਖਿਆ",
    profile: "ਪ੍ਰੋਫਾਈਲ",
    signIn: "ਸਾਈਨ ਇਨ",
    signOut: "ਸਾਈਨ ਆਉਟ",
    welcome: "ਜੀ ਆਇਆਂ ਨੂੰ",
    sosButton: "ਐਮਰਜੈਂਸੀ SOS ਭੇਜੋ",
    call112: "ਐਮਰਜੈਂਸੀ 112 ਕਾਲ ਕਰੋ",
  },
};

interface I18nCtx {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: string) => string;
}

const I18nContext = createContext<I18nCtx>({
  lang: "en",
  setLang: () => {},
  t: (k) => k,
});

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLang] = useState<Lang>("en");
  const t = (key: string) => dict[lang]?.[key] || dict.en[key] || key;
  return <I18nContext.Provider value={{ lang, setLang, t }}>{children}</I18nContext.Provider>;
};

export const useI18n = () => useContext(I18nContext);
