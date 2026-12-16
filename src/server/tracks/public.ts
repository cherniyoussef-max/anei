import "server-only";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/server/db";
import { track, trackEnrollment } from "@/server/db/schema";
import { evaluateAndSyncTrackEnrollment } from "@/server/tracks/loader";

/**
 * Phase 2 shared contract, owned by agent 15 (tracks).
 * Signatures and exported types must stay unchanged for agents 16 and 17.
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
  if (!userId) return [];

  const rows = await db
    .select({
      trackId: track.id,
      slug: track.slug,
      field: track.field,
      titleFr: track.titleFr,
      titleAr: track.titleAr,
      completedAt: trackEnrollment.completedAt,
    })
    .from(trackEnrollment)
    .innerJoin(track, eq(trackEnrollment.trackId, track.id))
    .where(
      and(
        eq(trackEnrollment.userId, userId),
        eq(trackEnrollment.status, "COMPLETED"),
        isNotNull(trackEnrollment.completedAt),
      ),
    )
    .orderBy(desc(trackEnrollment.completedAt));

  return rows
    .filter((row): row is typeof row & { completedAt: Date } => row.completedAt !== null)
    .map((row) => ({
      trackId: row.trackId,
      slug: row.slug,
      field: row.field === "SPECIALIST" ? "SPECIALIST" : "AVS",
      titleFr: row.titleFr,
      titleAr: row.titleAr,
      completedAt: row.completedAt,
    }));
}

export async function getTrackEligibility(
  userId: string,
  field: TrackField,
): Promise<TrackEligibility> {
  if (!userId) {
    return { eligible: false, trackId: null, reason: "NO_TRACK", progressPercent: 0 };
  }

  const rows = await db
    .select({
      trackRow: track,
      enrollment: trackEnrollment,
    })
    .from(trackEnrollment)
    .innerJoin(track, eq(trackEnrollment.trackId, track.id))
    .where(
      and(
        eq(trackEnrollment.userId, userId),
        eq(track.field, field),
        inArray(trackEnrollment.status, ["ACTIVE", "COMPLETED"]),
      ),
    )
    .orderBy(desc(trackEnrollment.completedAt), desc(trackEnrollment.startedAt));

  if (rows.length === 0) {
    return { eligible: false, trackId: null, reason: "NO_TRACK", progressPercent: 0 };
  }

  const completed = rows.find((row) => row.enrollment.status === "COMPLETED");
  if (completed) {
    return {
      eligible: true,
      trackId: completed.trackRow.id,
      reason: "TRACK_COMPLETED",
      progressPercent: 100,
    };
  }

  let bestTrackId = rows[0].trackRow.id;
  let bestPercent = -1;

  for (const row of rows) {
    const { progress } = await evaluateAndSyncTrackEnrollment(db, {
      userId,
      trackRow: row.trackRow,
      enrollment: row.enrollment,
      syncMutations: false,
    });
    if (progress.completed) {
      return {
        eligible: true,
        trackId: row.trackRow.id,
        reason: "TRACK_COMPLETED",
        progressPercent: 100,
      };
    }
    if (progress.progressPercent > bestPercent) {
      bestPercent = progress.progressPercent;
      bestTrackId = row.trackRow.id;
    }
  }

  return {
    eligible: false,
    trackId: bestTrackId,
    reason: "TRACK_IN_PROGRESS",
    progressPercent: Math.max(0, bestPercent),
  };
}
