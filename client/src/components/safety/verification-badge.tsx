import { Shield, ShieldAlert } from "lucide-react";

interface VerificationBadgeProps {
  size?: "sm" | "md" | "lg";
  showText?: boolean;
  isVerified?: boolean;
}

export function VerificationBadge({
  size = "md",
  showText = true,
  isVerified = false,
}: VerificationBadgeProps) {
  const sizeClasses = {
    sm: "px-2 py-1 text-xs",
    md: "px-3 py-1 text-xs",
    lg: "px-4 py-2 text-sm",
  };

  const iconSizes = {
    sm: "h-3 w-3",
    md: "h-4 w-4",
    lg: "h-5 w-5",
  };

  if (!isVerified) {
    return (
      <div
        className={`${sizeClasses[size]} rounded-full font-medium bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 inline-flex items-center space-x-1`}
        data-testid="badge-unverified"
        title="Institutional email not yet verified"
      >
        <ShieldAlert className={iconSizes[size]} />
        {showText && <span>Unverified</span>}
      </div>
    );
  }

  return (
    <div
      className={`verification-badge ${sizeClasses[size]} rounded-full font-medium bg-emerald-600 text-white inline-flex items-center space-x-1`}
      data-testid="badge-verified"
      title="Verified institutional email"
    >
      <Shield className={iconSizes[size]} />
      {showText && <span>Verified .edu</span>}
    </div>
  );
}
