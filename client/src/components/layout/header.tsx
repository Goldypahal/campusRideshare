import { Link, useLocation } from "wouter";
import {
  GraduationCap,
  User,
  LogOut,
  Search,
  PlusCircle,
  Car,
  ShieldAlert,
  Leaf,
  Home as HomeIcon,
  Shield,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { VerificationBadge } from "@/components/safety/verification-badge";
import { isAuthenticated, logoutSession, removeAuthToken } from "@/lib/auth";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/queryClient";
import { useTranslation } from "react-i18next";

export default function Header() {
  const [location, navigate] = useLocation();
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  const [isSosLoading, setIsSosLoading] = useState(false);
  const [isAuth, setIsAuth] = useState(isAuthenticated());

  useEffect(() => {
    const syncAuth = () => setIsAuth(isAuthenticated());
    syncAuth();
    window.addEventListener("storage", syncAuth);
    window.addEventListener("auth-change", syncAuth);
    return () => {
      window.removeEventListener("storage", syncAuth);
      window.removeEventListener("auth-change", syncAuth);
    };
  }, [location]);

  const { data: user } = useQuery({
    queryKey: ["/api/auth/me"],
    enabled: isAuth,
    queryFn: async () => {
      try {
        const res = await apiRequest("GET", "/api/auth/me");
        return res.json();
      } catch (err: any) {
        if (err?.status === 401 || err?.status === 403) {
          removeAuthToken();
          setIsAuth(false);
          return null;
        }
        throw err;
      }
    },
  });

  const handleLogout = async () => {
    await logoutSession();
    setIsAuth(false);
    navigate("/");
  };

  const handleTriggerSos = async () => {
    if (!isAuth) {
      navigate("/login");
      return;
    }
    setIsSosLoading(true);

    let coords: { latitude?: number; longitude?: number } = {};
    if (typeof navigator !== "undefined" && "geolocation" in navigator) {
      try {
        const position = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 2500 });
        });
        coords = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        };
      } catch {
        // Geolocation permission denied or unavailable; proceed without coordinates
      }
    }

    try {
      const res = await apiRequest("POST", "/api/safety/sos", {
        message: "Emergency SOS Triggered from Header",
        severity: "critical",
        ...coords,
      });
      const data = await res.json();
      const onlineCount = data?.respondersOnline ?? 0;
      const shortId = data?.incident?.id ? `#${String(data.incident.id).slice(0, 8)}` : "";

      toast({
        title: `🚨 Emergency SOS Recorded ${shortId}`.trim(),
        description:
          onlineCount > 0
            ? `Dispatched live to ${onlineCount} on-duty campus responder(s).`
            : "Incident saved in the urgent queue (0 live responder sockets online). Call 112 for immediate emergency assistance.",
        variant: "destructive",
      });
    } catch (err: any) {
      toast({
        title: "SOS Dispatch Error",
        description: `${err.message}. Please call 112 or Campus Security immediately.`,
        variant: "destructive",
      });
    } finally {
      setIsSosLoading(false);
    }
  };

  const isStaff =
    user?.role === "responder" ||
    user?.role === "admin" ||
    user?.role === "super_admin" ||
    user?.role === "moderator";

  return (
    <>
      {/* Top Navigation Bar */}
      <header className="bg-background/95 backdrop-blur-md border-b border-border/80 sticky top-0 z-50 transition-colors">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16">
            <Link href="/" className="flex items-center space-x-2.5 hover:opacity-90 transition-opacity">
              <div className="bg-primary/10 p-2 rounded-xl border border-primary/20">
                <GraduationCap className="h-5 w-5 text-primary" />
              </div>
              <h1 className="text-2xl font-serif font-bold tracking-tight text-primary">UniRide</h1>
            </Link>

            {/* Desktop Navigation */}
            <nav className="hidden md:flex items-center space-x-6">
              <Link
                href="/"
                className={`text-sm font-medium transition-colors ${
                  location === "/" ? "text-primary font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Dashboard
              </Link>
              <Link
                href="/search"
                className={`text-sm font-medium transition-colors ${
                  location === "/search" ? "text-primary font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Find Rides
              </Link>
              <Link
                href="/offer"
                className={`text-sm font-medium transition-colors ${
                  location === "/offer" ? "text-primary font-semibold" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Offer a Ride
              </Link>
              {isAuth && (
                <Link
                  href="/my-rides"
                  className={`text-sm font-medium transition-colors ${
                    location === "/my-rides" ? "text-primary font-semibold" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  My Rides
                </Link>
              )}
              {isStaff && (
                <Link
                  href="/safety-console"
                  className={`text-sm font-medium transition-colors flex items-center gap-1 ${
                    location === "/safety-console"
                      ? "text-destructive font-semibold"
                      : "text-destructive/80 hover:text-destructive"
                  }`}
                  data-testid="link-safety-console"
                >
                  <Shield className="h-3.5 w-3.5" />
                  Safety Console
                </Link>
              )}
            </nav>

            <div className="flex items-center space-x-2">
              {/* Language Switcher (en / hi / pa) */}
              <select
                aria-label={t("common.language")}
                value={i18n.language}
                onChange={(e) => i18n.changeLanguage(e.target.value)}
                className="text-xs bg-muted/60 border border-border rounded-md px-1.5 py-1 text-foreground"
                data-testid="select-language"
              >
                <option value="en">EN</option>
                <option value="hi">हिन्दी</option>
                <option value="pa">ਪੰਜਾਬੀ</option>
              </select>

              {/* SOS Emergency Button */}
              <Button
                variant="destructive"
                size="sm"
                className="gap-1.5 font-semibold shadow-sm"
                onClick={handleTriggerSos}
                disabled={isSosLoading}
                data-testid="button-header-sos"
              >
                <ShieldAlert className="h-4 w-4" />
                <span>{isSosLoading ? "Sending..." : t("nav.sos")}</span>
              </Button>

              {isAuth && user ? (
                <div className="flex items-center space-x-2">
                  <VerificationBadge isVerified={Boolean(user.isVerified)} size="sm" showText={false} />
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => navigate("/profile")}
                    className="gap-1.5 font-medium"
                  >
                    <User className="h-4 w-4 text-primary" />
                    <span className="hidden sm:inline">{user?.fullName?.split(" ")[0] || "User"}</span>
                  </Button>
                  <Button variant="ghost" size="icon" onClick={handleLogout} title="Sign Out" data-testid="button-header-logout">
                    <LogOut className="h-4 w-4 text-muted-foreground" />
                  </Button>
                </div>
              ) : (
                <div className="flex space-x-2">
                  <Link href="/login">
                    <Button variant="ghost" size="sm">
                      Login
                    </Button>
                  </Link>
                  <Link href="/register">
                    <Button variant="default" size="sm">
                      Sign Up
                    </Button>
                  </Link>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Unverified Email Notice Banner */}
        {isAuth && user && !user.isVerified && location !== "/verify-email" && (
          <div className="bg-amber-50 dark:bg-amber-950/50 border-t border-amber-200 dark:border-amber-900 px-4 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-center gap-3">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
            <span>Verify your institutional campus email to offer or request rides.</span>
            <Link
              href="/verify-email"
              className="font-semibold underline underline-offset-2 hover:text-amber-700"
              data-testid="link-banner-verify"
            >
              Verify now
            </Link>
          </div>
        )}
      </header>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-background/95 backdrop-blur-md border-t border-border px-4 py-2 flex justify-around items-center shadow-lg">
        <Link
          href="/"
          className={`flex flex-col items-center gap-1 ${location === "/" ? "text-primary font-bold" : "text-muted-foreground"}`}
        >
          <HomeIcon className="w-5 h-5" />
          <span className="text-[10px]">Dashboard</span>
        </Link>
        <Link
          href="/search"
          className={`flex flex-col items-center gap-1 ${location === "/search" ? "text-primary font-bold" : "text-muted-foreground"}`}
        >
          <Search className="w-5 h-5" />
          <span className="text-[10px]">Find</span>
        </Link>
        <Link
          href="/offer"
          className={`flex flex-col items-center gap-1 ${location === "/offer" ? "text-primary font-bold" : "text-muted-foreground"}`}
        >
          <PlusCircle className="w-5 h-5" />
          <span className="text-[10px]">Offer</span>
        </Link>
        {isAuth && (
          <Link
            href="/my-rides"
            className={`flex flex-col items-center gap-1 ${location === "/my-rides" ? "text-primary font-bold" : "text-muted-foreground"}`}
          >
            <Car className="w-5 h-5" />
            <span className="text-[10px]">My Rides</span>
          </Link>
        )}
        {isStaff && (
          <Link
            href="/safety-console"
            className={`flex flex-col items-center gap-1 ${location === "/safety-console" ? "text-destructive font-bold" : "text-muted-foreground"}`}
          >
            <Shield className="w-5 h-5" />
            <span className="text-[10px]">Safety</span>
          </Link>
        )}
        <Link
          href="/profile"
          className={`flex flex-col items-center gap-1 ${location === "/profile" ? "text-primary font-bold" : "text-muted-foreground"}`}
        >
          <Leaf className="w-5 h-5" />
          <span className="text-[10px]">Profile</span>
        </Link>
      </nav>
    </>
  );
}
