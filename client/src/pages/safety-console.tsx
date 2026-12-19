import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { isAuthenticated } from "@/lib/auth";
import { useWebSocket } from "@/hooks/useWebSocket";
import { useLocation } from "wouter";
import { Shield, AlertTriangle, CheckCircle2, MapPin, Radio, UserCog } from "lucide-react";

interface SafetyIncident {
  id: string;
  userId: string;
  rideId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  message: string;
  status: string;
  severity: string;
  dispatchStatus: string;
  createdAt?: string;
}

export default function SafetyConsole() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const isAuth = isAuthenticated();

  const [targetUserId, setTargetUserId] = useState("");
  const [newRole, setNewRole] = useState("responder");
  const [roleReason, setRoleReason] = useState("");
  const [streamSubscribed, setStreamSubscribed] = useState(false);

  useEffect(() => {
    if (!isAuth) navigate("/login");
  }, [isAuth, navigate]);

  const { data: currentUser, isLoading: userLoading } = useQuery({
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

  const isResponderOrAdmin = ["responder", "admin", "super_admin"].includes(currentUser?.role || "");
  const isModeratorOrAdmin = ["moderator", "admin", "super_admin"].includes(currentUser?.role || "");
  const isAdmin = ["admin", "super_admin"].includes(currentUser?.role || "");

  const handleWsEvent = useCallback(
    (event: any) => {
      if (!event?.type) return;
      if (event.type === "subscribed_incident_stream") {
        setStreamSubscribed(true);
      }
      if (
        event.type === "safety_incident" ||
        event.type === "incident_acknowledged" ||
        event.type === "incident_resolved"
      ) {
        queryClient.invalidateQueries({ queryKey: ["/api/safety/incidents/active"] });
        if (event.type === "safety_incident") {
          toast({
            title: "🚨 LIVE SOS ALERT",
            description: `${event.incident?.userName || "Student"}: ${event.incident?.message}`,
            variant: "destructive",
          });
        }
      }
    },
    [toast]
  );

  const { isConnected, sendJson } = useWebSocket(handleWsEvent);

  useEffect(() => {
    if (isConnected && isResponderOrAdmin) {
      sendJson({ type: "subscribe_incident_stream" });
    }
  }, [isConnected, isResponderOrAdmin, sendJson]);

  const { data: activeIncidents = [], isLoading: incidentsLoading } = useQuery<SafetyIncident[]>({
    queryKey: ["/api/safety/incidents/active"],
    enabled: isAuth && isResponderOrAdmin,
    refetchInterval: 10000,
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/safety/incidents/active");
      return res.json();
    },
  });

  const { data: auditLogsData } = useQuery<{ auditLogs: any[] }>({
    queryKey: ["/api/admin/audit-logs"],
    enabled: isAuth && isAdmin,
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/admin/audit-logs");
      return res.json();
    },
  });

  const { data: verificationQueueData } = useQuery<{ items: any[] }>({
    queryKey: ["/api/verification/queue"],
    enabled: isAuth && isModeratorOrAdmin,
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/verification/queue");
      return res.json();
    },
  });

  const { data: rotaData } = useQuery<{ shifts: any[] }>({
    queryKey: ["/api/safety/rota"],
    enabled: isAuth && isResponderOrAdmin,
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/safety/rota");
      return res.json();
    },
  });

  const reviewVerificationMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "APPROVED" | "REJECTED" }) => {
      const res = await apiRequest("PATCH", `/api/verification/${id}/review`, {
        status,
        reviewNotes: `Reviewed via operations console (${status})`,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Verification reviewed" });
      queryClient.invalidateQueries({ queryKey: ["/api/verification/queue"] });
    },
  });

  const toggleShiftMutation = useMutation({
    mutationFn: async (status: "on_duty" | "off_duty") => {
      const now = new Date();
      const end = new Date(now.getTime() + 8 * 3600 * 1000);
      const res = await apiRequest("POST", "/api/safety/rota", {
        status,
        shiftStart: now.toISOString(),
        shiftEnd: end.toISOString(),
        priorityOrder: 1,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Responder duty status updated" });
      queryClient.invalidateQueries({ queryKey: ["/api/safety/rota"] });
    },
  });

  const acknowledgeMutation = useMutation({
    mutationFn: async (incidentId: string) => {
      const res = await apiRequest("PATCH", `/api/safety/incidents/${incidentId}/acknowledge`);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Incident acknowledged", description: "Reporter has been notified." });
      queryClient.invalidateQueries({ queryKey: ["/api/safety/incidents/active"] });
    },
    onError: (err: Error) => {
      toast({ title: "Acknowledge failed", description: err.message, variant: "destructive" });
    },
  });

  const resolveMutation = useMutation({
    mutationFn: async (incidentId: string) => {
      const res = await apiRequest("PATCH", `/api/safety/incidents/${incidentId}/resolve`);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Incident resolved", description: "Incident has been closed." });
      queryClient.invalidateQueries({ queryKey: ["/api/safety/incidents/active"] });
    },
    onError: (err: Error) => {
      toast({ title: "Resolve failed", description: err.message, variant: "destructive" });
    },
  });

  const grantRoleMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/admin/users/${targetUserId.trim()}/roles`, {
        role: newRole,
        reason: roleReason.trim(),
      });
      return res.json();
    },
    onSuccess: (data) => {
      toast({ title: "Role updated", description: data.message });
      setTargetUserId("");
      setRoleReason("");
      queryClient.invalidateQueries({ queryKey: ["/api/admin/audit-logs"] });
    },
    onError: (err: Error) => {
      toast({ title: "Role change failed", description: err.message, variant: "destructive" });
    },
  });

  if (!isAuth) return null;
  if (userLoading) {
    return (
      <main className="max-w-5xl mx-auto px-4 py-8">
        <p className="text-muted-foreground">Loading safety console...</p>
      </main>
    );
  }

  if (!isResponderOrAdmin) {
    return (
      <main className="max-w-lg mx-auto px-4 py-12">
        <Card className="border-destructive/40">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <Shield className="w-5 h-5" /> Restricted Access
            </CardTitle>
            <CardDescription>
              Responder or Administrator privileges are required to view the Safety Dispatch Console.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={() => navigate("/")}>Return to Dashboard</Button>
          </CardContent>
        </Card>
      </main>
    );
  }

  const auditLogs = auditLogsData?.auditLogs || [];

  return (
    <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-3xl font-bold flex items-center gap-2">
            <Shield className="w-7 h-7 text-destructive" />
            Campus Safety & Operations Console
          </h2>
          <p className="text-sm text-muted-foreground">
            Role-restricted SOS incident dispatch and administrative audit controls
          </p>
        </div>
        <Badge
          variant={streamSubscribed ? "default" : "outline"}
          className="gap-1.5 w-fit"
          data-testid="badge-incident-stream-status"
        >
          <Radio className="w-3.5 h-3.5" />
          {streamSubscribed ? "Live Responder Stream Active" : "Connecting Stream..."}
        </Badge>
      </div>

      {/* Active Incidents Queue */}
      <Card className="rounded-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-destructive" />
            Active Safety Incidents ({activeIncidents.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {incidentsLoading ? (
            <p className="text-sm text-muted-foreground">Loading active incidents...</p>
          ) : activeIncidents.length === 0 ? (
            <div className="text-center py-8 border border-dashed rounded-xl text-sm text-muted-foreground">
              <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-emerald-600 opacity-70" />
              No active SOS incidents right now.
            </div>
          ) : (
            activeIncidents.map((inc) => (
              <div
                key={inc.id}
                className="border border-destructive/30 bg-destructive/5 rounded-xl p-4 flex flex-col sm:flex-row justify-between gap-4"
                data-testid={`card-incident-${inc.id}`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="destructive" className="uppercase text-[10px]">
                      {inc.severity}
                    </Badge>
                    <Badge variant="outline">{inc.status}</Badge>
                    <span className="text-xs text-muted-foreground font-mono">#{inc.id.slice(0, 8)}</span>
                  </div>
                  <p className="font-semibold text-foreground">{inc.message}</p>
                  <p className="text-xs text-muted-foreground">
                    User: {inc.userId} {inc.rideId ? `• Ride: ${inc.rideId}` : ""}
                  </p>
                  {inc.latitude != null && inc.longitude != null && (
                    <a
                      href={`https://www.openstreetmap.org/?mlat=${inc.latitude}&mlon=${inc.longitude}#map=16/${inc.latitude}/${inc.longitude}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-primary underline"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      GPS: {inc.latitude.toFixed(5)}, {inc.longitude.toFixed(5)}
                    </a>
                  )}
                </div>

                <div className="flex items-center gap-2 self-end sm:self-center">
                  {inc.status === "active" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={acknowledgeMutation.isPending}
                      onClick={() => acknowledgeMutation.mutate(inc.id)}
                      data-testid={`button-ack-${inc.id}`}
                    >
                      Acknowledge
                    </Button>
                  )}
                  <Button
                    size="sm"
                    disabled={resolveMutation.isPending}
                    onClick={() => resolveMutation.mutate(inc.id)}
                    data-testid={`button-resolve-${inc.id}`}
                  >
                    Resolve
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Responder Duty Rota & Verification Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        {isResponderOrAdmin && (
          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle>Responder Duty Rota ({rotaData?.shifts?.length || 0} on duty)</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Button size="sm" onClick={() => toggleShiftMutation.mutate("on_duty")}>
                  Go On Duty (8h)
                </Button>
                <Button size="sm" variant="outline" onClick={() => toggleShiftMutation.mutate("off_duty")}>
                  Go Off Duty
                </Button>
              </div>
              {(rotaData?.shifts || []).map((s: any) => (
                <div key={s.id} className="text-xs border rounded-lg p-2 flex justify-between">
                  <span className="font-mono">{s.responderId.slice(0, 8)}</span>
                  <Badge variant="outline">{s.status}</Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {isModeratorOrAdmin && (
          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle>Verification Review Queue ({verificationQueueData?.items?.length || 0})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 max-h-80 overflow-y-auto">
              {(verificationQueueData?.items || []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No T2/T3 verification submissions in queue.</p>
              ) : (
                (verificationQueueData?.items || []).map((item: any) => (
                  <div key={item.id} className="border rounded-lg p-3 text-xs space-y-2">
                    <div className="flex justify-between font-semibold">
                      <span>
                        {item.applicant?.fullName || item.userId} ({item.tier} • {item.documentType})
                      </span>
                      <Badge variant="outline">{item.status}</Badge>
                    </div>
                    {item.status === "PENDING" && (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          onClick={() => reviewVerificationMutation.mutate({ id: item.id, status: "APPROVED" })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => reviewVerificationMutation.mutate({ id: item.id, status: "REJECTED" })}
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Admin Role Assignment & Audit Logs */}
      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <UserCog className="w-5 h-5 text-primary" />
                Audited Role Management
              </CardTitle>
              <CardDescription>
                Assign responder, driver, or admin roles with mandatory audit justification.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <Label htmlFor="target-user-id" className="mb-1.5 block">
                  Target User ID
                </Label>
                <Input
                  id="target-user-id"
                  placeholder="UUID of user"
                  value={targetUserId}
                  onChange={(e) => setTargetUserId(e.target.value)}
                  data-testid="input-role-user-id"
                />
              </div>
              <div>
                <Label className="mb-1.5 block">Role</Label>
                <Select value={newRole} onValueChange={setNewRole}>
                  <SelectTrigger data-testid="select-admin-role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="student">student</SelectItem>
                    <SelectItem value="driver">driver</SelectItem>
                    <SelectItem value="moderator">moderator</SelectItem>
                    <SelectItem value="responder">responder</SelectItem>
                    <SelectItem value="admin">admin</SelectItem>
                    <SelectItem value="super_admin">super_admin</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="role-reason" className="mb-1.5 block">
                  Audit Reason
                </Label>
                <Input
                  id="role-reason"
                  placeholder="e.g. Verified campus security officer badge #CS-104"
                  value={roleReason}
                  onChange={(e) => setRoleReason(e.target.value)}
                  data-testid="input-role-reason"
                />
              </div>
              <Button
                className="w-full"
                disabled={grantRoleMutation.isPending || !targetUserId.trim() || roleReason.trim().length < 3}
                onClick={() => grantRoleMutation.mutate()}
                data-testid="button-update-role"
              >
                {grantRoleMutation.isPending ? "Updating..." : "Update User Role"}
              </Button>
            </CardContent>
          </Card>

          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle>Recent Role Audit Log ({auditLogs.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 max-h-80 overflow-y-auto">
              {auditLogs.length === 0 ? (
                <p className="text-sm text-muted-foreground">No role changes logged yet.</p>
              ) : (
                auditLogs.map((entry: any) => (
                  <div key={entry.id} className="border rounded-lg p-3 text-xs space-y-1">
                    <div className="flex justify-between font-semibold">
                      <span>{entry.action}</span>
                      <span>{entry.timestamp ? new Date(entry.timestamp).toLocaleString() : ""}</span>
                    </div>
                    <p>
                      User <span className="font-mono">{entry.targetUserId}</span>:{" "}
                      {entry.details?.previousRole} → {entry.details?.newRole}
                    </p>
                    <p className="text-muted-foreground">Reason: {entry.details?.reason}</p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </main>
  );
}
