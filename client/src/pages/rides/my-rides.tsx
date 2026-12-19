import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { isAuthenticated } from "@/lib/auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useLocation } from "wouter";
import { MapPin, Clock, Users, Car, MessageCircle, Check, X, Star, CheckCircle2, Ban, KeyRound, Share2 } from "lucide-react";
import { ChatDialog } from "@/components/messages/chat-dialog";
import { RatingDialog } from "@/components/rides/rating-dialog";
import { Input } from "@/components/ui/input";

interface Ride {
  id: string;
  driverId: string;
  origin: string;
  destination: string;
  date: string;
  time: string;
  availableSeats: number;
  costPerPerson: number;
  status: string;
}

interface IncomingRequest {
  id: string;
  rideId: string;
  passengerId: string;
  seatsRequested: number;
  status: string;
  message?: string | null;
  passenger?: {
    id: string;
    fullName: string;
    academicYear: string;
    major: string;
    isVerified?: boolean;
  } | null;
  ride: Ride;
}

interface MyRideRequest {
  id: string;
  rideId: string;
  seatsRequested: number;
  status: string;
  ride?: Ride & { driver?: { id: string; fullName: string } | null };
  driver?: { id: string; fullName: string } | null;
}

export default function MyRides() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const isAuth = isAuthenticated();

  const [managingRide, setManagingRide] = useState<Ride | null>(null);
  const [chatTarget, setChatTarget] = useState<{
    otherUserId: string;
    otherUserName: string;
    rideId: string;
  } | null>(null);
  const [ratingTarget, setRatingTarget] = useState<{
    rideId: string;
    toUserId: string;
    toUserName: string;
  } | null>(null);

  const [tripPinInput, setTripPinInput] = useState("");
  const [generatedPinInfo, setGeneratedPinInfo] = useState<{ rideId: string; pin: string } | null>(null);
  const [shareLinkUrl, setShareLinkUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuth) {
      navigate("/login");
    }
  }, [isAuth, navigate]);

  const { data: currentUser } = useQuery({
    queryKey: ["/api/auth/me"],
    enabled: isAuth,
    queryFn: async () => {
      try {
        const res = await apiRequest("GET", "/api/auth/me");
        return res.json();
      } catch {
        return null;
      }
    },
  });

  const { data: myOffers = [], isLoading: offersLoading } = useQuery<Ride[]>({
    queryKey: ["/api/rides/my"],
    enabled: isAuth,
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/rides/my");
      return response.json();
    },
  });

  const { data: incomingRequests = [] } = useQuery<IncomingRequest[]>({
    queryKey: ["/api/ride-requests/driver/incoming"],
    enabled: isAuth,
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/ride-requests/driver/incoming");
      return response.json();
    },
  });

  const { data: myRequests = [], isLoading: requestsLoading } = useQuery<MyRideRequest[]>({
    queryKey: ["/api/ride-requests/my"],
    enabled: isAuth,
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/ride-requests/my");
      return response.json();
    },
  });

  const generatePinMutation = useMutation({
    mutationFn: async (rideId: string) => {
      const res = await apiRequest("POST", `/api/safety/trips/${rideId}/pin/generate`);
      return res.json();
    },
    onSuccess: (data) => {
      setGeneratedPinInfo({ rideId: data.rideId, pin: data.pin });
      toast({ title: `Trip-Start PIN: ${data.pin}`, description: data.notice });
    },
    onError: (err: Error) => {
      toast({ title: "Could not generate PIN", description: err.message, variant: "destructive" });
    },
  });

  const verifyPinMutation = useMutation({
    mutationFn: async ({ rideId, pin }: { rideId: string; pin: string }) => {
      const res = await apiRequest("POST", `/api/safety/trips/${rideId}/pin/verify`, { pin });
      return res.json();
    },
    onSuccess: () => {
      setTripPinInput("");
      toast({ title: "Trip PIN verified", description: "Ride started and live tracking enabled." });
      queryClient.invalidateQueries({ queryKey: ["/api/rides/my"] });
    },
    onError: (err: Error) => {
      toast({ title: "PIN verification failed", description: err.message, variant: "destructive" });
    },
  });

  const shareTripMutation = useMutation({
    mutationFn: async (rideId: string) => {
      const res = await apiRequest("POST", `/api/safety/trips/${rideId}/share`, { expiresHours: 6 });
      return res.json();
    },
    onSuccess: (data) => {
      setShareLinkUrl(data.shareUrl);
      toast({ title: "Share-My-Trip Link Created", description: "Valid read-only link generated." });
    },
    onError: (err: Error) => {
      toast({ title: "Share link failed", description: err.message, variant: "destructive" });
    },
  });

  const updateRequestStatusMutation = useMutation({
    mutationFn: async ({ requestId, status }: { requestId: string; status: "accepted" | "rejected" | "cancelled" }) => {
      const res = await apiRequest("PATCH", `/api/ride-requests/${requestId}`, { status });
      return res.json();
    },
    onSuccess: (_data, vars) => {
      toast({
        title: `Request ${vars.status}`,
        description: `The booking request has been marked ${vars.status}.`,
      });
      queryClient.invalidateQueries({ queryKey: ["/api/rides/my"] });
      queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/driver/incoming"] });
      queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/my"] });
      queryClient.invalidateQueries({ queryKey: ["/api/rides"] });
    },
    onError: (err: Error) => {
      toast({
        title: "Action failed",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const updateRideStatusMutation = useMutation({
    mutationFn: async ({ rideId, status }: { rideId: string; status: "completed" | "cancelled" }) => {
      const res = await apiRequest("PATCH", `/api/rides/${rideId}`, { status });
      return res.json();
    },
    onSuccess: (updatedRide, vars) => {
      toast({
        title: vars.status === "completed" ? "Ride completed" : "Ride cancelled",
        description:
          vars.status === "completed"
            ? "Trip marked completed. Participants can now exchange ratings."
            : "Ride cancelled and accepted/pending riders have been updated.",
      });
      setManagingRide(updatedRide);
      queryClient.invalidateQueries({ queryKey: ["/api/rides/my"] });
      queryClient.invalidateQueries({ queryKey: ["/api/ride-requests/driver/incoming"] });
      queryClient.invalidateQueries({ queryKey: ["/api/rides"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
    },
    onError: (err: Error) => {
      toast({
        title: "Could not update ride",
        description: err.message,
        variant: "destructive",
      });
    },
  });

  const formatDateTime = (date: string, time: string) => {
    const rideDate = new Date(date);
    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    let dateStr;
    if (rideDate.toDateString() === today.toDateString()) {
      dateStr = "Today";
    } else if (rideDate.toDateString() === tomorrow.toDateString()) {
      dateStr = "Tomorrow";
    } else {
      dateStr = Number.isNaN(rideDate.getTime())
        ? date
        : rideDate.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    }

    const [hours, minutes] = time.split(":");
    const hour = parseInt(hours, 10);
    const ampm = hour >= 12 ? "PM" : "AM";
    const displayHour = hour % 12 || 12;
    const timeStr = `${displayHour}:${minutes} ${ampm}`;

    return `${dateStr}, ${timeStr}`;
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "active":
        return "bg-emerald-600 text-white";
      case "full":
        return "bg-amber-600 text-white";
      case "completed":
        return "bg-blue-600 text-white";
      case "cancelled":
        return "bg-muted text-muted-foreground";
      case "pending":
        return "bg-amber-500 text-white";
      case "accepted":
        return "bg-emerald-600 text-white";
      case "rejected":
        return "bg-destructive text-destructive-foreground";
      default:
        return "bg-muted text-muted-foreground";
    }
  };

  if (!isAuth) return null;

  if (offersLoading || requestsLoading) {
    return (
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="text-center py-8">
          <p className="text-muted-foreground">Loading your rides...</p>
        </div>
      </main>
    );
  }

  const activeManagingRide = managingRide
    ? myOffers.find((r) => r.id === managingRide.id) || managingRide
    : null;
  const requestsForManagedRide = activeManagingRide
    ? incomingRequests.filter((r) => r.rideId === activeManagingRide.id)
    : [];

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 space-y-8">
      <div className="flex justify-between items-center">
        <h2 className="text-3xl font-bold">My Rides</h2>
        <Button onClick={() => navigate("/offer")} data-testid="button-offer-new-ride">
          Offer New Ride
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {/* My Ride Offers */}
        <Card className="rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Car className="h-5 w-5" />
              My Ride Offers
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {myOffers.length === 0 ? (
              <p className="text-muted-foreground text-center py-4" data-testid="text-no-offers">
                You haven't offered any rides yet.
              </p>
            ) : (
              myOffers.map((ride) => {
                const rideReqs = incomingRequests.filter((r) => r.rideId === ride.id);
                const pendingCount = rideReqs.filter((r) => r.status === "pending").length;

                return (
                  <div
                    key={ride.id}
                    className="border border-border rounded-lg p-4 space-y-3"
                    data-testid={`card-offer-${ride.id}`}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <MapPin className="h-4 w-4 text-chart-1" />
                          <span className="font-medium" data-testid={`text-route-${ride.id}`}>
                            {ride.origin} → {ride.destination}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Clock className="h-4 w-4" />
                          <span data-testid={`text-datetime-${ride.id}`}>
                            {formatDateTime(ride.date, ride.time)}
                          </span>
                        </div>
                      </div>
                      <Badge className={getStatusColor(ride.status)} data-testid={`badge-status-${ride.id}`}>
                        {ride.status.charAt(0).toUpperCase() + ride.status.slice(1)}
                      </Badge>
                    </div>

                    <div className="flex items-center justify-between text-sm">
                      <div className="flex items-center gap-4">
                        <span className="flex items-center gap-1">
                          <Users className="h-4 w-4" />
                          {ride.availableSeats} seats left
                        </span>
                        <span>₹{ride.costPerPerson}/person</span>
                        {pendingCount > 0 && (
                          <Badge variant="secondary" className="text-xs">
                            {pendingCount} pending
                          </Badge>
                        )}
                      </div>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setManagingRide(ride)}
                        data-testid={`button-manage-${ride.id}`}
                      >
                        Manage
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        {/* My Ride Requests */}
        <Card className="rounded-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MessageCircle className="h-5 w-5" />
              My Ride Requests
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {myRequests.length === 0 ? (
              <p className="text-muted-foreground text-center py-4" data-testid="text-no-requests">
                You haven't requested any rides yet.
              </p>
            ) : (
              myRequests.map((request) => {
                const driverInfo = request.driver || request.ride?.driver;
                const rideStatus = request.ride?.status;
                const canContact =
                  Boolean(driverInfo?.id) && ["pending", "accepted"].includes(request.status);
                const canCancel =
                  ["pending", "accepted"].includes(request.status) &&
                  rideStatus !== "completed" &&
                  rideStatus !== "cancelled";
                const canRate =
                  request.status === "accepted" &&
                  rideStatus === "completed" &&
                  Boolean(driverInfo?.id);

                return (
                  <div
                    key={request.id}
                    className="border border-border rounded-lg p-4 space-y-3"
                    data-testid={`card-request-${request.id}`}
                  >
                    <div className="flex justify-between items-start gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <MapPin className="h-4 w-4 text-chart-1" />
                          <span className="font-medium" data-testid={`text-request-route-${request.id}`}>
                            {request.ride?.origin} → {request.ride?.destination}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Clock className="h-4 w-4" />
                          <span data-testid={`text-request-datetime-${request.id}`}>
                            {request.ride && formatDateTime(request.ride.date, request.ride.time)}
                          </span>
                        </div>
                        <div className="text-sm text-muted-foreground" data-testid={`text-driver-${request.id}`}>
                          Driver: {driverInfo?.fullName || "Campus Driver"}
                        </div>
                      </div>
                      <Badge
                        className={getStatusColor(request.status)}
                        data-testid={`badge-request-status-${request.id}`}
                      >
                        {request.status.charAt(0).toUpperCase() + request.status.slice(1)}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm">
                        ₹{request.ride?.costPerPerson}/person • {request.seatsRequested} seat(s)
                      </span>
                      <div className="flex flex-wrap gap-2">
                        {canContact && driverInfo && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              setChatTarget({
                                otherUserId: driverInfo.id,
                                otherUserName: driverInfo.fullName,
                                rideId: request.rideId,
                              })
                            }
                            data-testid={`button-contact-${request.id}`}
                          >
                            <MessageCircle className="w-3.5 h-3.5 mr-1" />
                            Message Driver
                          </Button>
                        )}
                        {request.status === "accepted" && rideStatus !== "completed" && rideStatus !== "cancelled" && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => generatePinMutation.mutate(request.rideId)}
                              disabled={generatePinMutation.isPending}
                              data-testid={`button-trip-pin-${request.id}`}
                            >
                              <KeyRound className="w-3.5 h-3.5 mr-1" />
                              {generatedPinInfo?.rideId === request.rideId ? `PIN: ${generatedPinInfo.pin}` : "Trip PIN"}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => shareTripMutation.mutate(request.rideId)}
                              disabled={shareTripMutation.isPending}
                              data-testid={`button-share-trip-${request.id}`}
                            >
                              <Share2 className="w-3.5 h-3.5 mr-1" />
                              Share Trip
                            </Button>
                          </>
                        )}
                        {canCancel && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:text-destructive"
                            disabled={updateRequestStatusMutation.isPending}
                            onClick={() =>
                              updateRequestStatusMutation.mutate({
                                requestId: request.id,
                                status: "cancelled",
                              })
                            }
                            data-testid={`button-cancel-request-${request.id}`}
                          >
                            Cancel Request
                          </Button>
                        )}
                        {canRate && driverInfo && (
                          <Button
                            size="sm"
                            onClick={() =>
                              setRatingTarget({
                                rideId: request.rideId,
                                toUserId: driverInfo.id,
                                toUserName: driverInfo.fullName,
                              })
                            }
                            data-testid={`button-rate-driver-${request.id}`}
                          >
                            <Star className="w-3.5 h-3.5 mr-1" /> Rate Driver
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Manage Ride Dialog */}
      <Dialog open={Boolean(activeManagingRide)} onOpenChange={(open) => !open && setManagingRide(null)}>
        <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto" data-testid="dialog-manage-ride">
          {activeManagingRide && (
            <>
              <DialogHeader>
                <DialogTitle>
                  Manage Ride: {activeManagingRide.origin} → {activeManagingRide.destination}
                </DialogTitle>
                <DialogDescription>
                  {formatDateTime(activeManagingRide.date, activeManagingRide.time)} •{" "}
                  {activeManagingRide.availableSeats} seats remaining • Status:{" "}
                  <span className="font-semibold capitalize">{activeManagingRide.status}</span>
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2">
                <h4 className="text-sm font-semibold">Passenger Requests ({requestsForManagedRide.length})</h4>

                {requestsForManagedRide.length === 0 ? (
                  <p className="text-sm text-muted-foreground border rounded-lg p-4 text-center">
                    No passenger requests for this ride yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {requestsForManagedRide.map((reqItem) => (
                      <div
                        key={reqItem.id}
                        className="border rounded-lg p-3 space-y-2 bg-muted/20"
                        data-testid={`incoming-request-${reqItem.id}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-medium text-sm">
                              {reqItem.passenger?.fullName || "Student"} ({reqItem.seatsRequested} seat
                              {reqItem.seatsRequested > 1 ? "s" : ""})
                            </p>
                            {reqItem.passenger && (
                              <p className="text-xs text-muted-foreground">
                                {reqItem.passenger.academicYear} • {reqItem.passenger.major}
                              </p>
                            )}
                            {reqItem.message && (
                              <p className="text-xs italic text-muted-foreground mt-1">"{reqItem.message}"</p>
                            )}
                          </div>
                          <Badge className={getStatusColor(reqItem.status)}>{reqItem.status}</Badge>
                        </div>

                        <div className="flex flex-wrap gap-2 pt-1">
                          {reqItem.status === "pending" &&
                            activeManagingRide.status !== "cancelled" &&
                            activeManagingRide.status !== "completed" && (
                              <>
                                <Button
                                  size="sm"
                                  className="gap-1"
                                  disabled={updateRequestStatusMutation.isPending}
                                  onClick={() =>
                                    updateRequestStatusMutation.mutate({
                                      requestId: reqItem.id,
                                      status: "accepted",
                                    })
                                  }
                                  data-testid={`button-accept-request-${reqItem.id}`}
                                >
                                  <Check className="w-3.5 h-3.5" /> Accept
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="gap-1 text-destructive"
                                  disabled={updateRequestStatusMutation.isPending}
                                  onClick={() =>
                                    updateRequestStatusMutation.mutate({
                                      requestId: reqItem.id,
                                      status: "rejected",
                                    })
                                  }
                                  data-testid={`button-reject-request-${reqItem.id}`}
                                >
                                  <X className="w-3.5 h-3.5" /> Reject
                                </Button>
                              </>
                            )}

                          {["pending", "accepted"].includes(reqItem.status) && reqItem.passenger && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setChatTarget({
                                  otherUserId: reqItem.passenger!.id,
                                  otherUserName: reqItem.passenger!.fullName,
                                  rideId: activeManagingRide.id,
                                })
                              }
                              data-testid={`button-message-passenger-${reqItem.id}`}
                            >
                              <MessageCircle className="w-3.5 h-3.5 mr-1" /> Message
                            </Button>
                          )}

                          {reqItem.status === "accepted" &&
                            activeManagingRide.status === "completed" &&
                            reqItem.passenger && (
                              <Button
                                size="sm"
                                onClick={() =>
                                  setRatingTarget({
                                    rideId: activeManagingRide.id,
                                    toUserId: reqItem.passenger!.id,
                                    toUserName: reqItem.passenger!.fullName,
                                  })
                                }
                                data-testid={`button-rate-passenger-${reqItem.id}`}
                              >
                                <Star className="w-3.5 h-3.5 mr-1" /> Rate Passenger
                              </Button>
                            )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {activeManagingRide.status !== "completed" && activeManagingRide.status !== "cancelled" && (
                  <div className="border-t pt-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Input
                        placeholder="Enter 4-digit Trip PIN"
                        maxLength={4}
                        value={tripPinInput}
                        onChange={(e) => setTripPinInput(e.target.value)}
                        className="w-44"
                        data-testid="input-verify-trip-pin"
                      />
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!/^\d{4}$/.test(tripPinInput) || verifyPinMutation.isPending}
                        onClick={() =>
                          verifyPinMutation.mutate({ rideId: activeManagingRide.id, pin: tripPinInput })
                        }
                        data-testid="button-verify-trip-pin"
                      >
                        Verify Start PIN
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => shareTripMutation.mutate(activeManagingRide.id)}
                        data-testid="button-manage-share-trip"
                      >
                        <Share2 className="w-3.5 h-3.5 mr-1" /> Share Trip
                      </Button>
                    </div>
                    {shareLinkUrl && (
                      <p className="text-xs text-muted-foreground break-all bg-muted p-2 rounded">
                        Read-only Share Link: {shareLinkUrl}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2 justify-end">
                    <Button
                      variant="outline"
                      className="text-destructive border-destructive/40 gap-1"
                      disabled={updateRideStatusMutation.isPending}
                      onClick={() =>
                        updateRideStatusMutation.mutate({
                          rideId: activeManagingRide.id,
                          status: "cancelled",
                        })
                      }
                      data-testid="button-cancel-ride"
                    >
                      <Ban className="w-4 h-4" /> Cancel Ride
                    </Button>
                    <Button
                      className="gap-1"
                      disabled={updateRideStatusMutation.isPending}
                      onClick={() =>
                        updateRideStatusMutation.mutate({
                          rideId: activeManagingRide.id,
                          status: "completed",
                        })
                      }
                      data-testid="button-complete-ride"
                    >
                      <CheckCircle2 className="w-4 h-4" /> Mark Completed
                    </Button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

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

      {ratingTarget && (
        <RatingDialog
          open={Boolean(ratingTarget)}
          onOpenChange={(open) => !open && setRatingTarget(null)}
          rideId={ratingTarget.rideId}
          toUserId={ratingTarget.toUserId}
          toUserName={ratingTarget.toUserName}
        />
      )}
    </main>
  );
}
