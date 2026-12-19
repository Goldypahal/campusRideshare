import { lazy, Suspense } from "react";
import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import Header from "@/components/layout/header";
import { ErrorBoundary } from "@/components/error-boundary";
import { useTranslation } from "react-i18next";

const Home = lazy(() => import("@/pages/home"));
const Register = lazy(() => import("@/pages/auth/register"));
const Login = lazy(() => import("@/pages/auth/login"));
const ForgotPassword = lazy(() => import("@/pages/auth/forgot-password"));
const VerifyEmail = lazy(() => import("@/pages/auth/verify-email"));
const SearchRides = lazy(() => import("@/pages/rides/search"));
const OfferRide = lazy(() => import("@/pages/rides/offer"));
const MyRides = lazy(() => import("@/pages/rides/my-rides"));
const Profile = lazy(() => import("@/pages/profile"));
const SafetyConsole = lazy(() => import("@/pages/safety-console"));
const NotFound = lazy(() => import("@/pages/not-found"));

function PageFallback() {
  return (
    <div className="max-w-4xl mx-auto px-4 py-12 text-center text-sm text-muted-foreground" role="status" aria-live="polite">
      Loading page...
    </div>
  );
}

function Router() {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen bg-background">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:bg-primary focus:text-primary-foreground focus:px-4 focus:py-2 focus:rounded-md"
      >
        {t("common.skipToContent")}
      </a>
      <Header />
      <div id="main-content" tabIndex={-1}>
        <Suspense fallback={<PageFallback />}>
          <Switch>
            <Route path="/" component={Home} />
            <Route path="/register" component={Register} />
            <Route path="/login" component={Login} />
            <Route path="/forgot-password" component={ForgotPassword} />
            <Route path="/reset-password" component={ForgotPassword} />
            <Route path="/verify-email" component={VerifyEmail} />
            <Route path="/search" component={SearchRides} />
            <Route path="/offer" component={OfferRide} />
            <Route path="/my-rides" component={MyRides} />
            <Route path="/profile" component={Profile} />
            <Route path="/safety-console" component={SafetyConsole} />
            <Route component={NotFound} />
          </Switch>
        </Suspense>
      </div>
    </div>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;
