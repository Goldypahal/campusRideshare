import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { VerificationBadge } from "@/components/safety/verification-badge";
import { useToast } from "@/hooks/use-toast";
import { getAuthHeaders, isAuthenticated, logoutSession } from "@/lib/auth";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { updateProfileSchema, type UpdateProfileData } from "@shared/schema";
import { useLocation } from "wouter";
import { User, Mail, GraduationCap, Star, Shield, Edit2, Save, X, Leaf, Plane, Building, Download, Trash2, Upload, LogOut } from "lucide-react";
import { ProfileSkeleton } from "@/components/ui/skeleton-loaders";

export default function Profile() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [isEditing, setIsEditing] = useState(false);
  const [verifTier, setVerifTier] = useState<"T2" | "T3">("T2");
  const [verifFile, setVerifFile] = useState<File | null>(null);
  const [deletePassword, setDeletePassword] = useState("");
  const isAuth = isAuthenticated();

  useEffect(() => {
    if (!isAuth) {
      navigate("/login");
    }
  }, [isAuth, navigate]);

  const { data: user, isLoading } = useQuery({
    queryKey: ["/api/auth/me"],
    enabled: isAuth,
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/auth/me");
      return response.json();
    },
  });

  const { data: userStats } = useQuery({
    queryKey: ["/api/users", user?.id, "stats"],
    enabled: !!user?.id,
    queryFn: async () => {
      try {
        const response = await apiRequest("GET", `/api/users/${user.id}/stats`);
        return response.json();
      } catch {
        return null;
      }
    },
  });

  const { data: userRatings = [] } = useQuery<any[]>({
    queryKey: ["/api/users", user?.id, "ratings"],
    enabled: !!user?.id,
    queryFn: async () => {
      try {
        const response = await apiRequest("GET", `/api/users/${user.id}/ratings`);
        return response.json();
      } catch {
        return [];
      }
    },
  });

  const { data: verifData } = useQuery<any>({
    queryKey: ["/api/verification/me"],
    enabled: isAuth && !!user,
    queryFn: async () => {
      try {
        const res = await apiRequest("GET", "/api/verification/me");
        return res.json();
      } catch {
        return null;
      }
    },
  });

  const { data: consentsData } = useQuery<{ consents: any[] }>({
    queryKey: ["/api/privacy/consents"],
    enabled: isAuth && !!user,
    queryFn: async () => {
      try {
        const res = await apiRequest("GET", "/api/privacy/consents");
        return res.json();
      } catch {
        return { consents: [] };
      }
    },
  });

  const submitVerificationMutation = useMutation({
    mutationFn: async () => {
      if (!verifFile) throw new Error("Please select an ID or licence file first");
      const contentBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(verifFile);
      });
      const res = await apiRequest("POST", "/api/verification/submit", {
        tier: verifTier,
        documentType: verifTier === "T2" ? "student_id" : "driver_license",
        filename: verifFile.name,
        mimeType: verifFile.type,
        contentBase64,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Document submitted", description: "Queued securely for moderator review." });
      setVerifFile(null);
      queryClient.invalidateQueries({ queryKey: ["/api/verification/me"] });
    },
    onError: (err: Error) => {
      toast({ title: "Submission failed", description: err.message, variant: "destructive" });
    },
  });

  const toggleConsentMutation = useMutation({
    mutationFn: async ({ purpose, status }: { purpose: string; status: "granted" | "withdrawn" }) => {
      const res = await apiRequest("POST", "/api/privacy/consents", { purpose, status });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/privacy/consents"] });
      toast({ title: "Privacy preference updated" });
    },
  });

  const logoutAllMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/auth/logout-all");
      return res.json();
    },
    onSuccess: async () => {
      toast({ title: "Signed out of all devices" });
      await logoutSession();
      navigate("/login");
    },
  });

  const deleteAccountMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/privacy/delete-account", {
        password: deletePassword,
        reason: "User requested account erasure via profile",
      });
      return res.json();
    },
    onSuccess: async () => {
      toast({ title: "Account anonymized & deleted" });
      await logoutSession();
      navigate("/");
    },
    onError: (err: Error) => {
      toast({ title: "Deletion failed", description: err.message, variant: "destructive" });
    },
  });

  const handleExportData = async () => {
    try {
      const res = await apiRequest("GET", "/api/users/me/export");
      const data = await res.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `campusride-export-${user?.id?.slice(0, 8) || "me"}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "Personal data exported" });
    } catch (err: any) {
      toast({ title: "Export failed", description: err.message, variant: "destructive" });
    }
  };

  const form = useForm<UpdateProfileData>({
    resolver: zodResolver(updateProfileSchema),
    defaultValues: {
      fullName: "",
      academicYear: "Freshman",
      major: "",
      homeAirport: "",
      housingZone: "",
    },
  });

  useEffect(() => {
    if (user) {
      form.reset({
        fullName: user.fullName || "",
        academicYear: user.academicYear || "Freshman",
        major: user.major || "",
        homeAirport: user.homeAirport || "",
        housingZone: user.housingZone || "",
      });
    }
  }, [user, form]);

  const updateProfileMutation = useMutation({
    mutationFn: async (data: UpdateProfileData) => {
      const response = await apiRequest("PATCH", "/api/users/me", data);
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Profile updated!",
        description: "Your profile information has been saved.",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      setIsEditing(false);
    },
    onError: (error: Error) => {
      toast({
        title: "Update failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleLogout = async () => {
    await logoutSession();
    navigate("/");
  };

  const onSubmit = (data: UpdateProfileData) => {
    updateProfileMutation.mutate(data);
  };

  if (!isAuth) return null;
  if (isLoading) return <ProfileSkeleton />;
  if (!user) return null;

  return (
    <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8 pb-24">
      <div className="flex justify-between items-center">
        <h2 className="text-3xl font-bold">My Profile</h2>
        <Button variant="outline" onClick={handleLogout} data-testid="button-logout">
          Sign Out
        </Button>
      </div>

      {/* Sustainability & Personal Impact Dashboard */}
      {userStats && (
        <Card className="bg-gradient-to-r from-emerald-50 to-teal-50 dark:from-emerald-950/20 dark:to-teal-950/20 border-emerald-200/50">
          <CardHeader className="pb-2">
            <CardTitle className="text-lg font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <Leaf className="w-5 h-5 text-emerald-600" />
              Personal Sustainability & Impact
            </CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="bg-background/80 p-4 rounded-xl border border-emerald-100 dark:border-emerald-900/30">
              <p className="text-xs text-muted-foreground font-medium uppercase">CO₂ Emissions Saved</p>
              <p className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1" data-testid="text-profile-co2">
                {userStats.co2SavedKg ?? 0} kg
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {userStats.co2SavedKg > 0
                  ? `Equivalent to planting ${Math.ceil(userStats.co2SavedKg / 10)} tree(s)`
                  : "Complete shared rides to start saving"}
              </p>
            </div>
            <div className="bg-background/80 p-4 rounded-xl border border-emerald-100 dark:border-emerald-900/30">
              <p className="text-xs text-muted-foreground font-medium uppercase">Estimated Money Saved</p>
              <p className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1" data-testid="text-profile-savings">
                ₹{userStats.moneySaved ?? 0}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">Vs. solo rideshare apps</p>
            </div>
            <div className="bg-background/80 p-4 rounded-xl border border-emerald-100 dark:border-emerald-900/30">
              <p className="text-xs text-muted-foreground font-medium uppercase">Completed Trips</p>
              <p className="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1" data-testid="text-profile-trips">
                {userStats.completedRides ?? 0}
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Completion rate: {userStats.completionRate ?? 100}%
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Profile Details */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="rounded-2xl">
            <CardHeader>
              <div className="flex justify-between items-center">
                <CardTitle className="flex items-center gap-2">
                  <User className="h-5 w-5" />
                  Profile Information
                </CardTitle>
                {!isEditing && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setIsEditing(true)}
                    data-testid="button-edit-profile"
                  >
                    <Edit2 className="h-4 w-4 mr-1" /> Edit
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent>
              {isEditing ? (
                <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                  <div>
                    <Label className="text-card-foreground mb-2">Full Name</Label>
                    <Input {...form.register("fullName")} data-testid="input-full-name" />
                    {form.formState.errors.fullName && (
                      <p className="text-destructive text-sm mt-1">{form.formState.errors.fullName.message}</p>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <Label className="text-card-foreground mb-2">Academic Year</Label>
                      <Controller
                        name="academicYear"
                        control={form.control}
                        render={({ field }) => (
                          <Select onValueChange={field.onChange} value={field.value}>
                            <SelectTrigger>
                              <SelectValue placeholder="Select year" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Freshman">Freshman</SelectItem>
                              <SelectItem value="Sophomore">Sophomore</SelectItem>
                              <SelectItem value="Junior">Junior</SelectItem>
                              <SelectItem value="Senior">Senior</SelectItem>
                              <SelectItem value="Graduate">Graduate</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </div>
                    <div>
                      <Label className="text-card-foreground mb-2">Major</Label>
                      <Input {...form.register("major")} data-testid="input-major" />
                      {form.formState.errors.major && (
                        <p className="text-destructive text-sm mt-1">{form.formState.errors.major.message}</p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 pt-2 border-t">
                    <div>
                      <Label className="text-card-foreground mb-2 flex items-center gap-1">
                        <Plane className="w-3.5 h-3.5 text-primary" /> Home Airport (Break Return)
                      </Label>
                      <Input placeholder="e.g. IXC, DEL, BOM" {...form.register("homeAirport")} />
                    </div>
                    <div>
                      <Label className="text-card-foreground mb-2 flex items-center gap-1">
                        <Building className="w-3.5 h-3.5 text-primary" /> Campus Housing Zone
                      </Label>
                      <Input placeholder="e.g. Hostel B" {...form.register("housingZone")} />
                    </div>
                  </div>

                  <div className="flex justify-end space-x-2 pt-4">
                    <Button type="button" variant="outline" onClick={() => setIsEditing(false)}>
                      <X className="h-4 w-4 mr-1" /> Cancel
                    </Button>
                    <Button type="submit" disabled={updateProfileMutation.isPending} data-testid="button-save-profile">
                      <Save className="h-4 w-4 mr-1" /> {updateProfileMutation.isPending ? "Saving..." : "Save Changes"}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center space-x-4">
                    <Avatar className="h-16 w-16">
                      <AvatarFallback className="text-xl font-bold bg-primary/10 text-primary">
                        {user.fullName
                          .split(" ")
                          .map((n: string) => n[0])
                          .join("")}
                      </AvatarFallback>
                    </Avatar>
                    <div>
                      <h3 className="text-xl font-semibold flex items-center gap-2 flex-wrap">
                        {user.fullName}
                        <VerificationBadge isVerified={Boolean(user.isVerified)} />
                      </h3>
                      <p className="text-muted-foreground flex items-center gap-1 text-sm">
                        <Mail className="h-3.5 w-3.5" /> {user.email}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 pt-4 border-t">
                    <div>
                      <p className="text-xs text-muted-foreground">Academic Status</p>
                      <p className="font-medium flex items-center gap-1.5 mt-0.5">
                        <GraduationCap className="h-4 w-4 text-primary" /> {user.academicYear} in {user.major}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Community Rating</p>
                      <p className="font-medium flex items-center gap-1 mt-0.5">
                        <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                        {user.rating > 0 ? `${user.rating.toFixed(1)} (${user.totalRides || 0} reviews)` : "No reviews yet"}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4 pt-2 text-xs text-muted-foreground">
                    <div>
                      Gender (locked): <span className="text-foreground font-medium">{user.gender}</span>
                    </div>
                    <div>
                      Role: <span className="text-foreground font-medium capitalize">{user.role || "student"}</span>
                    </div>
                  </div>

                  {(user.homeAirport || user.housingZone) && (
                    <div className="grid grid-cols-2 gap-4 pt-4 border-t bg-muted/30 p-3 rounded-lg">
                      {user.homeAirport && (
                        <div>
                          <p className="text-xs text-muted-foreground">Home Airport</p>
                          <p className="font-medium flex items-center gap-1 text-sm mt-0.5">
                            <Plane className="w-3.5 h-3.5 text-primary" /> {user.homeAirport}
                          </p>
                        </div>
                      )}
                      {user.housingZone && (
                        <div>
                          <p className="text-xs text-muted-foreground">Campus Zone</p>
                          <p className="font-medium flex items-center gap-1 text-sm mt-0.5">
                            <Building className="w-3.5 h-3.5 text-primary" /> {user.housingZone}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Received Reviews */}
          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle className="text-base">Recent Community Reviews ({userRatings.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {userRatings.length === 0 ? (
                <p className="text-sm text-muted-foreground">No reviews received yet.</p>
              ) : (
                userRatings.map((r: any) => (
                  <div key={r.id} className="border rounded-lg p-3 space-y-1">
                    <div className="flex items-center gap-1 text-amber-500 text-xs font-semibold">
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <span>{r.rating}/5</span>
                    </div>
                    {r.comment && <p className="text-sm text-foreground">{r.comment}</p>}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        {/* Verification & Trust */}
        <div className="space-y-6">
          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Shield className="h-5 w-5 text-emerald-600" />
                Trust & Verification
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center justify-between p-2 rounded-lg bg-muted/50">
                <span className="text-sm font-medium">University Email</span>
                {user.isVerified ? (
                  <Badge variant="outline" className="bg-emerald-500/20 text-emerald-700 border-emerald-500/30">
                    Verified
                  </Badge>
                ) : (
                  <Badge variant="outline" className="bg-amber-500/20 text-amber-800 border-amber-500/30">
                    Unverified
                  </Badge>
                )}
              </div>

              {!user.isVerified && (
                <Button
                  size="sm"
                  className="w-full"
                  onClick={() => navigate("/verify-email")}
                  data-testid="button-profile-verify-email"
                >
                  Verify Institutional Email
                </Button>
              )}

              <div className="flex items-center justify-between p-2 rounded-lg bg-primary/10">
                <span className="text-sm font-medium">Trust Score</span>
                <Badge variant="outline" className="bg-primary/20 text-primary border-primary/30">
                  {user.trustScore ?? 85} / 100
                </Badge>
              </div>

              <div className="border-t pt-3 space-y-2">
                <p className="text-xs font-semibold uppercase text-muted-foreground">
                  Tier 2 / Tier 3 Verification ({verifData?.verificationTier || user.verificationTier || "T1"})
                </p>
                <div className="text-xs text-muted-foreground flex justify-between">
                  <span>Student ID (T2): {verifData?.t2Status || "NOT_SUBMITTED"}</span>
                  <span>Driver (T3): {verifData?.t3Status || "NOT_SUBMITTED"}</span>
                </div>
                <Select value={verifTier} onValueChange={(v) => setVerifTier(v as "T2" | "T3")}>
                  <SelectTrigger aria-label="Verification tier">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="T2">T2 — Student ID Card</SelectItem>
                    <SelectItem value="T3">T3 — Driver Licence</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  onChange={(e) => setVerifFile(e.target.files?.[0] || null)}
                  data-testid="input-verification-file"
                />
                <Button
                  size="sm"
                  variant="outline"
                  className="w-full gap-1.5"
                  disabled={!verifFile || submitVerificationMutation.isPending}
                  onClick={() => submitVerificationMutation.mutate()}
                  data-testid="button-submit-verification"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {submitVerificationMutation.isPending ? "Uploading..." : "Upload for Review"}
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* DPDP Privacy, Sessions & Account Controls */}
          <Card className="rounded-2xl">
            <CardHeader>
              <CardTitle className="text-base">Privacy, Sessions & DPDP Rights</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {["location_tracking", "safety_escalation"].map((purpose) => {
                const record = consentsData?.consents?.find((c: any) => c.purpose === purpose);
                const granted = record?.status === "granted";
                return (
                  <div key={purpose} className="flex items-center justify-between text-xs border rounded-lg p-2">
                    <span className="font-medium">{purpose.replace("_", " ")}</span>
                    <Button
                      size="sm"
                      variant={granted ? "default" : "outline"}
                      onClick={() =>
                        toggleConsentMutation.mutate({
                          purpose,
                          status: granted ? "withdrawn" : "granted",
                        })
                      }
                    >
                      {granted ? "Granted" : "Grant"}
                    </Button>
                  </div>
                );
              })}

              <Button
                size="sm"
                variant="outline"
                className="w-full gap-1.5"
                onClick={handleExportData}
                data-testid="button-export-dpdp"
              >
                <Download className="w-3.5 h-3.5" /> Export My Personal Data
              </Button>

              <Button
                size="sm"
                variant="outline"
                className="w-full gap-1.5"
                onClick={() => logoutAllMutation.mutate()}
                disabled={logoutAllMutation.isPending}
                data-testid="button-logout-all"
              >
                <LogOut className="w-3.5 h-3.5" /> Sign Out All Devices
              </Button>

              <div className="border-t pt-3 space-y-2">
                <Label htmlFor="delete-account-password" className="text-xs text-destructive font-semibold">
                  Delete Account (DPDP Erasure)
                </Label>
                <Input
                  id="delete-account-password"
                  type="password"
                  placeholder="Confirm password to delete"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  data-testid="input-delete-password"
                />
                <Button
                  size="sm"
                  variant="destructive"
                  className="w-full gap-1.5"
                  disabled={!deletePassword || deleteAccountMutation.isPending}
                  onClick={() => deleteAccountMutation.mutate()}
                  data-testid="button-delete-account"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete My Account
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </main>
  );
}
