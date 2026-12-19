import { useState, useCallback } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import SearchFilters from "@/components/rides/search-filters";
import RideCard from "@/components/rides/ride-card";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { filterAndSortRides, type RideWithDriver } from "@/lib/matching";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import { isAuthenticated } from "@/lib/auth";
import { useLocation } from "wouter";
import { useWebSocket } from "@/hooks/useWebSocket";
import { RideCardSkeleton } from "@/components/ui/skeleton-loaders";
import { Sparkles, Car, ChevronLeft, ChevronRight } from "lucide-react";
import { ExternalRideSheet } from "@/components/rides/external-ride-sheet";
import { ChatDialog } from "@/components/messages/chat-dialog";

export default function SearchRides() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<"all" | "smart">("all");
  const [page, setPage] = useState(1);

  const [chatTarget, setChatTarget] = useState<{
    otherUserId: string;
    otherUserName: string;
    rideId: string;
  } | null>(null);

  const handleWsEvent = useCallback(
    (event: any) => {
      if (!event || !event.type) return;
      if (event.type === "ride_request_created") {
        toast({ title: "New Ride Request", description: "A student requested to join your ride." });
        queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/driver/incoming"] });
      }
      if (event.type === "ride_request_accepted") {
        toast({ title: "Request Accepted", description: "Your ride request was accepted!" });
        queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/my"] });
      }
      if (event.type === "ride_request_rejected") {
        toast({ title: "Request Declined", description: "Your ride request was declined." });
        queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/my"] });
      }
      if (event.type === "ride_cancelled_by_driver" || event.type === "ride_request_cancelled") {
        toast({
          title: "Ride Update",
          description: event.message || "A ride booking was cancelled.",
          variant: "destructive",
        });
        queryClient.invalidateQueries({ queryKey: ["/api/rides"] });
        queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/my"] });
      }
      if (event.type === "new_message") {
        toast({ title: "New Message", description: event.message?.content || "You received a new message." });
        queryClient.invalidateQueries({ queryKey: ["/api/messages"] });
      }
      if (event.type === "safety_incident") {
        toast({
          title: "🚨 SOS Alert",
          description: `${event.incident?.userName || "Rider"}: ${event.incident?.message || "Emergency triggered"}`,
          variant: "destructive",
        });
      }
    },
    [toast]
  );

  useWebSocket(handleWsEvent);

  const [filters, setFilters] = useState({
    origin: "",
    destination: "",
    date: "",
    time: "",
    gender: "No preference",
    academicYear: "Any year",
    verifiedOnly: true,
  });
  const [sortBy, setSortBy] = useState<"match" | "time">("match");
  const [isExternalSheetOpen, setIsExternalSheetOpen] = useState(false);
  const [externalFallbackReason, setExternalFallbackReason] = useState<
    "no_match" | "low_match" | "too_soon" | "manual"
  >("manual");

  const isAuth = isAuthenticated();

  const { data: externalProvidersData } = useQuery<{
    providers: Array<{ id: string; displayName: string }>;
    settings: { matchThreshold: number; soonMinutes: number };
  }>({
    queryKey: ["/api/external-rides/providers"],
    enabled: isAuth,
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/external-rides/providers");
      return res.json();
    },
  });

  const { data: currentUser } = useQuery({
    queryKey: ["/api/auth/me"],
    enabled: isAuth,
    queryFn: async () => {
      try {
        const response = await apiRequest("GET", "/api/auth/me");
        return response.json();
      } catch {
        return null;
      }
    },
  });

  const { data: myRequests = [] } = useQuery<any[]>({
    queryKey: ["/api/ride-requests/my"],
    enabled: isAuth,
    queryFn: async () => {
      try {
        const res = await apiRequest("GET", "/api/ride-requests/my");
        return res.json();
      } catch {
        return [];
      }
    },
  });

  const buildSearchParams = () => {
    const params = new URLSearchParams();
    if (filters.origin.trim()) params.set("origin", filters.origin.trim());
    if (filters.destination.trim()) params.set("destination", filters.destination.trim());
    if (filters.date) params.set("date", filters.date);
    if (filters.time) params.set("time", filters.time);
    if (filters.gender !== "No preference") params.set("genderPref", filters.gender);
    if (filters.academicYear !== "Any year") params.set("yearPref", filters.academicYear);
    return params;
  };

  const { data: ridesResponse, isLoading: isRidesLoading } = useQuery({
    queryKey: ["/api/rides", filters, page],
    queryFn: async () => {
      const params = buildSearchParams();
      params.set("page", String(page));
      params.set("limit", "20");
      const response = await fetch(`/api/rides?${params.toString()}`);
      if (!response.ok) throw new Error("Failed to fetch rides");
      return response.json();
    },
  });

  const { data: smartMatches = [], isLoading: isSmartLoading } = useQuery({
    queryKey: ["/api/rides/smart-matches", filters],
    enabled: isAuth && activeTab === "smart",
    queryFn: async () => {
      try {
        const params = buildSearchParams();
        const response = await apiRequest("GET", `/api/rides/smart-matches?${params.toString()}`);
        return response.json();
      } catch {
        return [];
      }
    },
  });

  const requestRideMutation = useMutation({
    mutationFn: async (rideId: string) => {
      if (!isAuthenticated()) {
        throw new Error("Please login to request rides");
      }

      const response = await apiRequest("POST", "/api/ride-requests", {
        rideId,
        message: "Hi! I'd like to join your ride.",
      });
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Ride request sent!",
        description: "The driver will be notified of your request.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/my"] });
      queryClient.invalidateQueries({ queryKey: ["/api/rides"] });
    },
    onError: (error: Error) => {
      if (error instanceof ApiError && error.code === "EMAIL_VERIFICATION_REQUIRED") {
        toast({
          title: "Email verification required",
          description: "Verify your institutional email before requesting rides.",
          variant: "destructive",
        });
        navigate("/verify-email");
        return;
      }
      if (error.message.includes("login")) {
        navigate("/login");
      } else {
        toast({
          title: "Request failed",
          description: error.message,
          variant: "destructive",
        });
      }
    },
  });

  const handleSearch = (newFilters: typeof filters) => {
    setPage(1);
    setFilters(newFilters);
  };

  const handleRequestRide = (rideId: string) => {
    requestRideMutation.mutate(rideId);
  };

  const handleSendMessage = (driverId: string, rideId: string) => {
    if (!isAuthenticated()) {
      navigate("/login");
      return;
    }

    const activeRequestForRide = myRequests.find(
      (r) =>
        (r.rideId === rideId || r.ride?.id === rideId) &&
        ["pending", "accepted"].includes(r.status)
    );

    const matchingRide = currentRidesList.find((r: any) => r.id === rideId);

    if (!activeRequestForRide) {
      toast({
        title: "Request seat to unlock messaging",
        description:
          "For student privacy, direct messaging is enabled once you have a pending or accepted request on this ride.",
      });
      return;
    }

    setChatTarget({
      otherUserId: driverId,
      otherUserName: matchingRide?.driver?.fullName || "Driver",
      rideId,
    });
  };

  const rawRides = Array.isArray(ridesResponse) ? ridesResponse : ridesResponse?.items || [];
  const totalPages = !Array.isArray(ridesResponse) ? ridesResponse?.totalPages || 1 : 1;
  const currentRidesList = activeTab === "smart" ? smartMatches : rawRides;
  const isLoading = activeTab === "smart" ? isSmartLoading : isRidesLoading;

  const filteredRides = filterAndSortRides(
    currentRidesList as RideWithDriver[],
    {
      gender: filters.gender,
      academicYear: filters.academicYear,
      verifiedOnly: filters.verifiedOnly,
      date: filters.date || undefined,
      time: filters.time || undefined,
    },
    filters.origin,
    filters.destination
  );

  const sortedRides =
    sortBy === "time"
      ? [...filteredRides].sort((a, b) => {
          const timeA = new Date(`${a.date} ${a.time}`);
          const timeB = new Date(`${b.date} ${b.time}`);
          return timeA.getTime() - timeB.getTime();
        })
      : filteredRides;

  // External ride fallback recommendation logic
  const matchThreshold = externalProvidersData?.settings?.matchThreshold ?? 60;
  const soonMinutesThreshold = externalProvidersData?.settings?.soonMinutes ?? 45;
  const hasExternalProviders = (externalProvidersData?.providers?.length ?? 0) > 0;

  const noRidesFound = !isLoading && sortedRides.length === 0;
  const bestMatchScore =
    sortedRides.length > 0
      ? Math.max(...sortedRides.map((r: any) => r.matchPercentage ?? r.matchScore ?? 0))
      : 0;
  const isLowMatch =
    !isLoading && sortedRides.length > 0 && bestMatchScore > 0 && bestMatchScore < matchThreshold;

  let isDepartureSoon = false;
  if (filters.date && filters.time) {
    try {
      const departureDateTime = new Date(`${filters.date}T${filters.time}`);
      const now = new Date();
      const diffMinutes = (departureDateTime.getTime() - now.getTime()) / (1000 * 60);
      if (diffMinutes > 0 && diffMinutes <= soonMinutesThreshold) {
        isDepartureSoon = true;
      }
    } catch {}
  }

  const shouldSuggestExternal = hasExternalProviders && (noRidesFound || isLowMatch || isDepartureSoon);
  const bannerReason = noRidesFound ? "no_match" : isDepartureSoon ? "too_soon" : "low_match";

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 space-y-8">
      <SearchFilters onSearch={handleSearch} />

      <section className="space-y-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="text-2xl font-bold">Available Rides</h3>
            <div className="flex bg-muted p-1 rounded-lg border text-xs">
              <button
                type="button"
                onClick={() => setActiveTab("all")}
                className={`px-3 py-1 rounded-md transition-all font-medium ${
                  activeTab === "all" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                }`}
                data-testid="tab-all-rides"
              >
                All Rides
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!isAuth) {
                    navigate("/login");
                    return;
                  }
                  setActiveTab("smart");
                }}
                className={`px-3 py-1 rounded-md transition-all font-medium flex items-center gap-1 ${
                  activeTab === "smart" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
                }`}
                data-testid="tab-smart-matches"
              >
                <Sparkles className="w-3.5 h-3.5 text-primary" /> Smart Airport & Break Matches
              </button>
            </div>
          </div>

          <div className="flex space-x-2">
            <Button
              variant={sortBy === "time" ? "default" : "outline"}
              size="sm"
              onClick={() => setSortBy("time")}
              data-testid="button-sort-time"
            >
              Sort by time
            </Button>
            <Button
              variant={sortBy === "match" ? "default" : "outline"}
              size="sm"
              onClick={() => setSortBy("match")}
              data-testid="button-sort-match"
            >
              Sort by match
            </Button>
          </div>
        </div>

        {shouldSuggestExternal && (
          <div
            className="bg-card border rounded-lg p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm"
            data-testid="banner-external-recommendation"
          >
            <div>
              <div className="font-semibold text-sm">
                {noRidesFound
                  ? "No campus ride fits? Book with another app"
                  : isDepartureSoon
                  ? "Leaving soon? Cab & auto options available"
                  : "Low campus match? External rides available"}
              </div>
              <div className="text-xs text-muted-foreground">
                {noRidesFound
                  ? "No campus carpools match your criteria. Continue your journey with an external provider."
                  : isDepartureSoon
                  ? `Your scheduled departure is within ${soonMinutesThreshold} minutes. Check cabs if no driver confirms in time.`
                  : `Top campus match is ${bestMatchScore}%, below the ${matchThreshold}% threshold. Book with an external provider.`}
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setExternalFallbackReason(bannerReason);
                setIsExternalSheetOpen(true);
              }}
              data-testid="button-open-external-banner"
            >
              Book with Uber, Ola or Rapido
            </Button>
          </div>
        )}

        {isLoading ? (
          <div className="space-y-4">
            <RideCardSkeleton />
            <RideCardSkeleton />
            <RideCardSkeleton />
          </div>
        ) : sortedRides.length === 0 ? (
          <div className="text-center py-12 bg-card rounded-xl border border-dashed p-8">
            <Car className="w-12 h-12 text-muted-foreground mx-auto mb-3 opacity-50" />
            <h4 className="text-lg font-semibold mb-1">No rides found matching your criteria</h4>
            <p className="text-muted-foreground text-sm max-w-md mx-auto mb-4" data-testid="text-no-rides">
              Try expanding your search parameters or check back soon as campus drivers post new routes daily.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center items-center">
              <Button variant="outline" onClick={() => navigate("/offer")}>
                Post a Ride Offer
              </Button>
              {hasExternalProviders && (
                <Button
                  variant="default"
                  onClick={() => {
                    setExternalFallbackReason("no_match");
                    setIsExternalSheetOpen(true);
                  }}
                  data-testid="button-book-external-empty"
                >
                  Book with Uber, Ola or Rapido
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {sortedRides.map((ride) => (
              <RideCard
                key={ride.id}
                ride={ride}
                onRequestRide={handleRequestRide}
                onSendMessage={handleSendMessage}
                currentUserId={currentUser?.id}
              />
            ))}

            {activeTab === "all" && totalPages > 1 && (
              <div className="flex items-center justify-center gap-3 pt-4">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  data-testid="button-prev-page"
                >
                  <ChevronLeft className="w-4 h-4 mr-1" /> Previous
                </Button>
                <span className="text-xs text-muted-foreground">
                  Page {page} of {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  data-testid="button-next-page"
                >
                  Next <ChevronRight className="w-4 h-4 ml-1" />
                </Button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Manual fallback in page footer */}
      <footer className="pt-8 border-t text-center">
        <button
          type="button"
          onClick={() => {
            setExternalFallbackReason("manual");
            setIsExternalSheetOpen(true);
          }}
          className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-4"
          data-testid="link-external-fallback-footer"
        >
          Book with another app (Uber, Ola, Rapido)
        </button>
      </footer>

      <ExternalRideSheet
        open={isExternalSheetOpen}
        onOpenChange={setIsExternalSheetOpen}
        pickupLabel={filters.origin}
        dropoffLabel={filters.destination}
        reason={externalFallbackReason}
      />

      {chatTarget && (
        <ChatDialog
          open={Boolean(chatTarget)}
          onOpenChange={(open) => !open && setChatTarget(null)}
          otherUserId={chatTarget.otherUserId}
          otherUserName={chatTarget.otherUserName}
          rideId={chatTarget.rideId}
          currentUserId={currentUser?.id}
        />
      )}
    </main>
  );
}
