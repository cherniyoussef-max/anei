import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db";
import { notifications } from "@/server/db/schema";
import { formatDate } from "@/lib/i18n";
import { localizeNotificationHref, localizeNotificationTitle } from "@/lib/notification-i18n";
import type { Locale } from "@/types";

export async function BookingNotifications({ userId, locale, workspace }: {
  userId: string;
  locale: Locale;
  workspace: "avs" | "specialist" | "requester";
}) {
  const path = workspace === "avs" ? "/avs/espace" : workspace === "specialist" ? "/specialist/consultations" : "/mes-rendez-vous";
  const notificationTypes =
    workspace === "requester"
      ? [
          "booking_status",
          "booking_cancelled_family",
          "booking_cancelled_practitioner",
          "booking_refund",
          "booking_no_show",
        ]
      : [
          "booking_requested",
          "booking_paid",
          "booking_cancelled_family",
          "booking_cancelled_practitioner",
          "booking_no_show",
        ];

  const recent = await db.select({
    id: notifications.id,
    type: notifications.type,
    title: notifications.title,
    href: notifications.href,
    createdAt: notifications.createdAt,
  }).from(notifications)
    .where(and(eq(notifications.userId, userId),
      inArray(notifications.type, notificationTypes),
      inArray(notifications.href, [`/fr${path}`, `/ar${path}`])))
    .orderBy(desc(notifications.createdAt)).limit(4);
  if (!recent.length) return null;
  return (
    <section className="mb-5 rounded-xl border border-slate-200 bg-white p-4" aria-labelledby="booking-notifications">
      <h2 id="booking-notifications" className="text-sm font-semibold text-slate-900">
        {locale === "ar" ? "إشعارات المواعيد" : "Notifications de rendez-vous"}
      </h2>
      <ul className="mt-2 divide-y divide-slate-100">
        {recent.map((item) => {
          const localizedTitle = localizeNotificationTitle(item.type, item.title, locale);
          const localizedHref = localizeNotificationHref(item.href, locale);
          return (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-4 py-1">
              {localizedHref ? (
                <Link className="inline-flex min-h-11 items-center text-sm underline underline-offset-4" href={localizedHref}>
                  {localizedTitle}
                </Link>
              ) : (
                localizedTitle
              )}
              <time className="text-xs text-slate-600" dateTime={item.createdAt.toISOString()}>
                {formatDate(item.createdAt, locale)}
              </time>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
