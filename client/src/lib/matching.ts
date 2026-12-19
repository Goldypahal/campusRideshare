import type { MatchBreakdownData } from "@/components/SmartMatchBadge";

export interface MatchingCriteria {
  gender?: string;
  academicYear?: string;
  verifiedOnly?: boolean;
  date?: string;
  time?: string;
  timeWindowMins?: number;
}

export interface RideWithDriver {
  id: string;
  origin: string;
  destination: string;
  date: string;
  time: string;
  availableSeats: number;
  costPerPerson: number;
  vehicle?: string;
  notes?: string;
  isRecurring?: boolean;
  recurrencePattern?: string;
  matchPercentage?: number;
  matchBreakdown?: MatchBreakdownData;
  driver: {
    id: string;
    fullName: string;
    academicYear: string;
    gender: string;
    major: string;
    isVerified: boolean;
    rating: number;
    totalRides: number;
  } | null;
}

function toMinutes(t: string): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(t.trim());
  if (!match) return null;
  const hh = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return hh * 60 + mm;
}

export const calculateMatchPercentage = (
  ride: RideWithDriver,
  criteria: MatchingCriteria,
  searchOrigin?: string,
  searchDestination?: string
): number => {
  if (typeof ride.matchPercentage === "number" && ride.matchPercentage > 0) {
    return ride.matchPercentage;
  }

  let score = 0;
  let totalFactors = 0;

  if (searchOrigin || searchDestination) {
    let locScore = 0;
    if (searchOrigin && ride.origin.toLowerCase().includes(searchOrigin.trim().toLowerCase())) {
      locScore += 20;
    }
    if (searchDestination && ride.destination.toLowerCase().includes(searchDestination.trim().toLowerCase())) {
      locScore += 20;
    }
    score += locScore;
    totalFactors += 40;
  }

  if (criteria.gender && criteria.gender !== "No preference") {
    const genderMatch = ride.driver?.gender === criteria.gender ? 20 : 0;
    score += genderMatch;
    totalFactors += 20;
  }

  if (criteria.academicYear && criteria.academicYear !== "Any year") {
    const yearMatch = ride.driver?.academicYear === criteria.academicYear ? 15 : 0;
    score += yearMatch;
    totalFactors += 15;
  }

  if (criteria.verifiedOnly) {
    const verifiedMatch = ride.driver?.isVerified ? 15 : 0;
    score += verifiedMatch;
    totalFactors += 15;
  }

  const ratingScore = Math.min(((ride.driver?.rating || 0) / 5) * 10, 10);
  score += ratingScore;
  totalFactors += 10;

  if (totalFactors === 0 || score === 0) {
    const baseRatingScore = ride.driver?.rating ? Math.min((ride.driver.rating / 5) * 85, 85) : 65;
    const recurringBonus = ride.isRecurring ? 10 : 0;
    const seatBonus = Math.min(ride.availableSeats * 2.5, 5);
    return Math.min(Math.round(baseRatingScore + recurringBonus + seatBonus), 100);
  }

  return Math.min(Math.round(score), 100);
};

export const filterAndSortRides = (
  rides: RideWithDriver[],
  criteria: MatchingCriteria,
  searchOrigin?: string,
  searchDestination?: string
): (RideWithDriver & { matchPercentage: number })[] => {
  const origQuery = searchOrigin?.trim().toLowerCase();
  const destQuery = searchDestination?.trim().toLowerCase();
  const targetTimeMins = criteria.time ? toMinutes(criteria.time) : null;
  const windowMins = criteria.timeWindowMins ?? 60;

  return rides
    .filter((ride) => {
      if (origQuery && !ride.origin.toLowerCase().includes(origQuery)) {
        return false;
      }

      if (destQuery && !ride.destination.toLowerCase().includes(destQuery)) {
        return false;
      }

      if (criteria.date && ride.date !== criteria.date) {
        return false;
      }

      if (targetTimeMins !== null) {
        const rideMins = toMinutes(ride.time);
        if (rideMins !== null && Math.abs(rideMins - targetTimeMins) > windowMins) {
          return false;
        }
      }

      if (criteria.verifiedOnly && !ride.driver?.isVerified) {
        return false;
      }

      if (criteria.gender && criteria.gender !== "No preference" && ride.driver?.gender !== criteria.gender) {
        return false;
      }

      if (
        criteria.academicYear &&
        criteria.academicYear !== "Any year" &&
        ride.driver?.academicYear !== criteria.academicYear
      ) {
        return false;
      }

      return true;
    })
    .map((ride) => ({
      ...ride,
      matchPercentage: calculateMatchPercentage(ride, criteria, searchOrigin, searchDestination),
    }))
    .sort((a, b) => b.matchPercentage - a.matchPercentage);
};
