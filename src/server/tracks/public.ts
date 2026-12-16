import "server-only";

/**
 * Phase 2 shared contract, owned by agent 15 (tracks).
 * Agent 15 replaces the bodies with the real implementation; the signatures and types stay as they are.
 * Agents 16 and 17 only import from this file.
 */

export type TrackField = "AVS" | "SPECIALIST";

export type CompletedTrack = {
  trackId: string;
  slug: string;
  field: TrackField;
  titleFr: string;
  titleAr: string;
  completedAt: Date;
};

export type TrackEligibility = {
  eligible: boolean;
  trackId: string | null;
  reason: "TRACK_COMPLETED" | "TRACK_IN_PROGRESS" | "NO_TRACK";
  progressPercent: number;
};

export async function listCompletedTracks(userId: string): Promise<CompletedTrack[]> {
  void userId;
  return [];
}

export async function getTrackEligibility(userId: string, field: TrackField): Promise<TrackEligibility> {
  void userId;
  void field;
  return { eligible: false, trackId: null, reason: "NO_TRACK", progressPercent: 0 };
}
