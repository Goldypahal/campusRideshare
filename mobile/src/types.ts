export interface User {
  id: string;
  email: string;
  fullName: string;
  academicYear: string;
  gender: string;
  major: string;
  isVerified: boolean;
  verificationTier?: "T1" | "T2" | "T3" | string;
  rating: number;
  totalRides: number;
  completedRidesCount?: number;
  cancellationCount?: number;
  trustScore?: number;
  role?: string;
  homeAirport?: string | null;
  housingZone?: string | null;
  phoneNumber?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  isAdult?: boolean;
}

export interface Ride {
  id: string;
  driverId: string;
  origin: string;
  destination: string;
  date: string;
  time: string;
  departureAt?: string | null;
  totalSeats: number;
  availableSeats: number;
  costEstimate: string;
  costPerSeatInr?: number | null;
  notes?: string | null;
  genderPreference: string;
  academicYearPreference: string;
  status: string;
  driver?: Omit<User, "password"> | null;
  matchScore?: number;
  reasons?: string[];
  tripPinRequired?: boolean;
}

export interface RideRequest {
  id: string;
  rideId: string;
  passengerId: string;
  seatsRequested: number;
  status: "pending" | "accepted" | "rejected" | "cancelled" | string;
  message?: string | null;
  createdAt?: string;
  passenger?: User | null;
  ride?: Ride | null;
}

export interface ChatMessage {
  id: string;
  rideId: string;
  senderId: string;
  content: string;
  createdAt: string;
  senderName?: string;
}

export interface SafetyIncident {
  id: string;
  rideId?: string | null;
  reporterId: string;
  type: string;
  severity: string;
  status: "open" | "acknowledged" | "resolved" | string;
  description?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  createdAt: string;
  reporter?: { id: string; fullName: string; email?: string } | null;
}

export interface UserStats {
  totalRides: number;
  completedRides: number;
  offeredRides: number;
  bookedRides: number;
  co2SavedKg: number;
  estimatedSavingsInr: number;
  rating: number;
  trustScore: number;
}

export interface ExternalProvider {
  id: string;
  name: string;
  enabled: boolean;
  deepLinkTemplate?: string;
  disclaimer?: string;
}

export interface VerificationSubmission {
  id: string;
  tier: "T2" | "T3";
  documentType: string;
  status: string;
  originalFilename: string;
  malwareScanStatus: string;
  reviewNotes?: string | null;
  createdAt: string;
}

export interface ConsentRecord {
  purpose: string;
  status: "granted" | "withdrawn";
  policyVersion: string;
  updatedAt?: string;
}
