import { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useMutation } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Mail, Lock, CheckCircle2 } from "lucide-react";

export default function ForgotPassword() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const [email, setEmail] = useState("");
  const [token, setToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [resetRequested, setResetRequested] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get("token");
    if (urlToken) setToken(urlToken);
  }, []);

  const requestMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/auth/forgot-password", { email });
      return res.json();
    },
    onSuccess: (data) => {
      setResetRequested(true);
      toast({ title: "Reset instructions dispatched", description: data.message });
    },
    onError: (err: Error) => {
      toast({ title: "Request failed", description: err.message, variant: "destructive" });
    },
  });

  const resetMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/auth/reset-password", { token, newPassword });
      return res.json();
    },
    onSuccess: (data) => {
      toast({ title: "Password updated", description: data.message });
      navigate("/login");
    },
    onError: (err: Error) => {
      toast({ title: "Password reset failed", description: err.message, variant: "destructive" });
    },
  });

  const hasToken = token.trim().length > 0;

  return (
    <main className="max-w-md mx-auto px-4 py-16">
      <Card className="rounded-3xl border border-border">
        <CardHeader className="text-center">
          <CardTitle className="text-2xl font-bold">
            {hasToken ? "Set New Password" : "Reset Your Password"}
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            {hasToken
              ? "Choose a new strong password (minimum 10 characters)"
              : "Enter your university email to receive a single-use reset link"}
          </p>
        </CardHeader>
        <CardContent className="space-y-6">
          {!hasToken ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                requestMutation.mutate();
              }}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="forgot-email">University Email</Label>
                <div className="relative mt-1">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="forgot-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="student@university.edu"
                    className="pl-10"
                    data-testid="input-forgot-email"
                  />
                </div>
              </div>
              <Button type="submit" className="w-full" disabled={requestMutation.isPending} data-testid="button-send-reset">
                {requestMutation.isPending ? "Sending..." : "Send Reset Instructions"}
              </Button>
              {resetRequested && (
                <div className="p-3 rounded-xl bg-emerald-500/10 text-sm flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>If an account exists, reset instructions have been sent.</span>
                </div>
              )}
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                resetMutation.mutate();
              }}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="reset-token">Reset Token</Label>
                <Input
                  id="reset-token"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  required
                  data-testid="input-reset-token"
                />
              </div>
              <div>
                <Label htmlFor="reset-new-password">New Password</Label>
                <div className="relative mt-1">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                  <Input
                    id="reset-new-password"
                    type="password"
                    minLength={10}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 10 characters"
                    className="pl-10"
                    data-testid="input-new-password"
                  />
                </div>
              </div>
              <Button type="submit" className="w-full" disabled={resetMutation.isPending} data-testid="button-confirm-reset">
                {resetMutation.isPending ? "Updating..." : "Update Password"}
              </Button>
            </form>
          )}
          <div className="text-center text-sm text-muted-foreground">
            <Link href="/login" className="text-primary hover:underline">
              Back to Sign In
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}
