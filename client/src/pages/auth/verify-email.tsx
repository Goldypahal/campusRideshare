import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { getAuthHeaders, isAuthenticated } from "@/lib/auth";
import { CheckCircle2, Mail, ShieldCheck, AlertCircle, Loader2, Send } from "lucide-react";

export default function VerifyEmail() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [tokenInput, setTokenInput] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [verifiedSuccess, setVerifiedSuccess] = useState(false);
  const [autoAttempted, setAutoAttempted] = useState(false);

  const isAuth = isAuthenticated();
  const { data: currentUser } = useQuery({
    queryKey: ["/api/auth/me"],
    enabled: isAuth,
    queryFn: async () => {
      const res = await fetch("/api/auth/me", {
        headers: getAuthHeaders(),
      });
      if (!res.ok) return null;
      return res.json();
    },
  });

  useEffect(() => {
    if (currentUser?.email && !emailInput) {
      setEmailInput(currentUser.email);
    }
    if (currentUser?.isVerified) {
      setVerifiedSuccess(true);
    }
  }, [currentUser, emailInput]);

  const verifyMutation = useMutation({
    mutationFn: async (token: string) => {
      const res = await apiRequest("POST", "/api/auth/verify-email", { token: token.trim() });
      return res.json();
    },
    onSuccess: () => {
      setVerifiedSuccess(true);
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      toast({
        title: "Email verified!",
        description: "Your institutional campus email is now verified. You can offer and request rides.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Verification failed",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const resendMutation = useMutation({
    mutationFn: async (email: string) => {
      const res = await apiRequest("POST", "/api/auth/resend-verification", { email: email.trim() });
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Verification email dispatched",
        description: data?.message || "Please check your university inbox for a new verification link.",
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Could not resend email",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  useEffect(() => {
    if (autoAttempted) return;
    const params = new URLSearchParams(window.location.search);
    const queryToken = params.get("token");
    if (queryToken) {
      setTokenInput(queryToken);
      setAutoAttempted(true);
      verifyMutation.mutate(queryToken);
    } else {
      setAutoAttempted(true);
    }
  }, [autoAttempted]);

  const handleManualVerify = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) {
      toast({
        title: "Token required",
        description: "Please paste the verification token from your email.",
        variant: "destructive",
      });
      return;
    }
    verifyMutation.mutate(tokenInput);
  };

  const handleResend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput.trim()) {
      toast({
        title: "Email required",
        description: "Please enter your institutional email address.",
        variant: "destructive",
      });
      return;
    }
    resendMutation.mutate(emailInput);
  };

  return (
    <main className="max-w-lg mx-auto px-4 py-12 space-y-6">
      <Card className="rounded-3xl border border-border">
        <CardHeader className="text-center space-y-2">
          <div className="mx-auto w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
            {verifiedSuccess ? (
              <CheckCircle2 className="w-6 h-6 text-emerald-600" />
            ) : verifyMutation.isPending ? (
              <Loader2 className="w-6 h-6 text-primary animate-spin" />
            ) : (
              <ShieldCheck className="w-6 h-6 text-primary" />
            )}
          </div>
          <CardTitle className="text-2xl font-bold">
            {verifiedSuccess ? "Institutional Email Verified" : "Verify Your Campus Email"}
          </CardTitle>
          <CardDescription>
            {verifiedSuccess
              ? "Your university identity is verified. You can now offer rides, request seats, and message co-riders."
              : "Paste your verification token from the link in your university inbox, or request a new verification email."}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          {verifyMutation.isError && !verifiedSuccess && (
            <div className="bg-destructive/10 border border-destructive/30 text-destructive rounded-xl p-3 text-sm flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{verifyMutation.error.message}</span>
            </div>
          )}

          {verifiedSuccess ? (
            <div className="flex flex-col sm:flex-row gap-3">
              <Button className="flex-1" onClick={() => navigate("/search")} data-testid="button-go-search">
                Find a Ride
              </Button>
              <Button variant="outline" className="flex-1" onClick={() => navigate("/offer")} data-testid="button-go-offer">
                Offer a Ride
              </Button>
            </div>
          ) : (
            <>
              <form onSubmit={handleManualVerify} className="space-y-3">
                <div>
                  <Label htmlFor="verification-token" className="mb-1.5 block">
                    Verification Token
                  </Label>
                  <Input
                    id="verification-token"
                    placeholder="Paste verification token..."
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    data-testid="input-verification-token"
                  />
                </div>
                <Button
                  type="submit"
                  className="w-full"
                  disabled={verifyMutation.isPending}
                  data-testid="button-verify-token"
                >
                  {verifyMutation.isPending ? (
                    <>
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Verifying...
                    </>
                  ) : (
                    "Verify Email Token"
                  )}
                </Button>
              </form>

              <div className="border-t pt-4 space-y-3">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  Need a new link?
                </p>
                <form onSubmit={handleResend} className="space-y-3">
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                    <Input
                      type="email"
                      placeholder="student@university.edu"
                      className="pl-10"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      data-testid="input-resend-email"
                    />
                  </div>
                  <Button
                    type="submit"
                    variant="outline"
                    className="w-full gap-2"
                    disabled={resendMutation.isPending}
                    data-testid="button-resend-verification"
                  >
                    <Send className="w-4 h-4" />
                    {resendMutation.isPending ? "Sending..." : "Resend Verification Email"}
                  </Button>
                </form>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
