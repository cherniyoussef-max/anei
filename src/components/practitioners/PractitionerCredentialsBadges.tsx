import { GraduationCap, ShieldCheck } from "lucide-react";
import type { Locale } from "@/types";
import type { CompletedTrack } from "@/server/tracks/public";
import type { PractitionerPublicStatus } from "@/server/practitioner-applications/public";
import { formatPractitionerLevelBadge } from "@/modules/public-cv/domain/projection";

export function PractitionerCredentialsBadges({
  locale,
  practitionerStatus,
  completedTracks,
}: {
  locale: Locale;
  practitionerStatus: PractitionerPublicStatus | null;
  completedTracks: CompletedTrack[];
}) {
  const ar = locale === "ar";
  const hasLevel = Boolean(
    practitionerStatus &&
      (practitionerStatus.status === "ACTIVE" || practitionerStatus.status === "RENEWAL_DUE") &&
      practitionerStatus.target !== null &&
      practitionerStatus.level !== null,
  );
  const trackCount = completedTracks.length;

  if (!hasLevel && trackCount === 0) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-2 pt-1" data-testid="practitioner-credentials-badges">
      {hasLevel && practitionerStatus?.target && practitionerStatus?.level ? (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#14765A]/30 bg-[#EAF6F1] px-3 py-1 text-xs font-semibold text-[#14765A]">
          <ShieldCheck size={14} strokeWidth={2} aria-hidden="true" />
          <span>
            {formatPractitionerLevelBadge(
              {
                target: practitionerStatus.target,
                level: practitionerStatus.level,
                levelLabelFr: practitionerStatus.levelLabelFr,
                levelLabelAr: practitionerStatus.levelLabelAr,
              },
              locale,
            )}
          </span>
        </span>
      ) : null}

      {trackCount > 0 ? (
        <span
          className="inline-flex items-center gap-1.5 rounded-full border border-[#2559D6]/25 bg-[#F0F6FF] px-3 py-1 text-xs font-semibold text-[#1745B8]"
          title={completedTracks.map((t) => (ar ? t.titleAr : t.titleFr)).join(", ")}
        >
          <GraduationCap size={14} strokeWidth={2} aria-hidden="true" />
          <span>
            {ar
              ? trackCount === 1
                ? "مسار واحد مكتمل"
                : `${trackCount} مسارات مكتملة`
              : locale === "en"
                ? trackCount === 1
                  ? "1 track completed"
                  : `${trackCount} tracks completed`
                : trackCount === 1
                  ? "1 parcours complété"
                  : `${trackCount} parcours complétés`}
          </span>
        </span>
      ) : null}
    </div>
  );
}
