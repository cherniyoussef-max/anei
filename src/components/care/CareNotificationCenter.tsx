"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import {
  Bell,
  Check,
  CheckCheck,
  MessageSquare,
  FileText,
  Users,
  Calendar,
  ExternalLink,
  Settings,
} from "lucide-react";
import type { Locale } from "@/types";
import { localizeNotificationHref, localizeNotificationTitle } from "@/lib/notification-i18n";

type NotificationItem = {
  id: string;
  type: string;
  title: string;
  body: string;
  href: string | null;
  read: boolean;
  createdAt: string;
};

export function CareNotificationCenter({
  locale,
  preferencesHref,
  variant = "dark",
  initialUnreadCount = 0,
}: {
  locale: Locale;
  preferencesHref?: string;
  variant?: "dark" | "light";
  initialUnreadCount?: number;
}) {
  const ar = locale === "ar";
  const [isOpen, setIsOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [markingAll, setMarkingAll] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  async function fetchNotifications() {
    try {
      const res = await fetch("/api/care/notifications?limit=20");
      if (res.ok) {
        const data = await res.json();
        setUnreadCount(data.unreadCount ?? 0);
        setNotifications(data.items ?? []);
      }
    } catch {
      // Background poll failure is non-blocking
    }
  }

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch("/api/care/notifications?limit=20");
        if (res.ok && active) {
          const data = await res.json();
          setUnreadCount(data.unreadCount ?? 0);
          setNotifications(data.items ?? []);
        }
      } catch {
        // non-blocking
      }
    }
    void load();
    const interval = setInterval(load, 45_000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, []);

  // Close dropdown on outside click/tap or Escape (returning focus to trigger)
  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(e: PointerEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  async function handleMarkAllAsRead() {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    try {
      const res = await fetch("/api/care/notifications/read-all", { method: "POST" });
      if (res.ok) {
        setUnreadCount(0);
        setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      }
    } catch {
      // Non-blocking
    } finally {
      setMarkingAll(false);
    }
  }

  async function handleMarkAsRead(id: string) {
    try {
      await fetch(`/api/care/notifications/${id}/read`, { method: "POST" });
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read: true } : n)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Non-blocking
    }
  }

  function getNotificationIcon(type: string) {
    switch (type) {
      case "CARE_MESSAGE_RECEIVED":
        return <MessageSquare className="h-4 w-4 text-[var(--brand-primary)]" />;
      case "CARE_NOTE_SHARED":
      case "CARE_NOTE_ADDENDUM":
      case "CARE_DOCUMENT_SHARED":
        return <FileText className="h-4 w-4 text-[var(--brand-primary)]" />;
      case "CARE_REQUEST_RECEIVED":
      case "CARE_REQUEST_ACCEPTED":
      case "CARE_REQUEST_DECLINED":
      case "CARE_RELATIONSHIP_ENDED":
        return <Users className="h-4 w-4 text-emerald-600" />;
      default:
        return <Calendar className="h-4 w-4 text-[var(--brand-primary)]" />;
    }
  }

  return (
    <div className="relative inline-block text-start" ref={dropdownRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setIsOpen(!isOpen);
          if (!isOpen) fetchNotifications();
        }}
        className={`relative flex h-11 w-11 items-center justify-center rounded-full transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.95] motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2559D6] ${
          variant === "light"
            ? "border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]"
            : "border border-white/20 bg-white/10 text-white hover:bg-white/20"
        }`}
        aria-label={ar ? "مركز الإشعارات" : "Centre de notifications"}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
      >
        <Bell className="h-4.5 w-4.5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute end-1 top-1 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-[#E11D48] px-1 text-[10px] font-bold text-white shadow-xs">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          dir={ar ? "rtl" : "ltr"}
          role="dialog"
          aria-label={ar ? "الإشعارات" : "Notifications"}
          className="fixed inset-x-3 top-16 z-50 rounded-2xl border border-[#E2E8F0] bg-white p-0 shadow-xl overflow-hidden sm:absolute sm:inset-x-auto sm:top-full sm:end-0 sm:mt-2 sm:w-96"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-sm text-[#0F172A]">
                {ar ? "الإشعارات" : "Notifications"}
              </h3>
              {unreadCount > 0 && (
                <span className="rounded-full bg-[#F0F6FF] px-2 py-0.5 text-[11px] font-semibold text-[var(--brand-primary)]">
                  {unreadCount} {ar ? "جديد" : "non lue(s)"}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllAsRead}
                  disabled={markingAll}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[var(--brand-primary)] hover:bg-[#F0F6FF] transition-colors"
                  title={ar ? "تحديد الكل كمقروء" : "Tout marquer comme lu"}
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {ar ? "قراءة الكل" : "Tout lire"}
                  </span>
                </button>
              )}
              {preferencesHref && (
                <Link
                  href={preferencesHref}
                  onClick={() => setIsOpen(false)}
                  className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] transition-colors"
                  title={ar ? "تفضيلات الإشعارات" : "Préférences"}
                >
                  <Settings className="h-4 w-4" />
                </Link>
              )}
            </div>
          </div>

          {/* List */}
          <div className="max-h-[380px] overflow-y-auto divide-y divide-[#E2E8F0]">
            {notifications.length === 0 ? (
              <div className="p-8 text-center">
                <Bell className="mx-auto h-8 w-8 text-[#94A3B8]" />
                <p className="mt-2 text-xs font-medium text-[#64748B]">
                  {ar ? "لا توجد إشعارات حالياً" : "Aucune notification pour le moment"}
                </p>
              </div>
            ) : (
              notifications.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-start gap-3 p-3 transition-colors ${
                    item.read
                      ? "bg-white hover:bg-[#F8FAFC]"
                      : "bg-[#F0F6FF]/50 hover:bg-[#F0F6FF]"
                  }`}
                >
                  <div className="mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                    {getNotificationIcon(item.type)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <h4
                        className={`text-xs truncate ${
                          item.read
                            ? "font-medium text-[#334155]"
                            : "font-bold text-[#0F172A]"
                        }`}
                      >
                        {localizeNotificationTitle(item.type, item.title, locale)}
                      </h4>
                      {!item.read && (
                        <button
                          type="button"
                          onClick={() => handleMarkAsRead(item.id)}
                          className="text-[#64748B] hover:text-[#0F172A] p-0.5 transition-colors"
                          title={ar ? "تعليم كمقروء" : "Marquer comme lu"}
                        >
                          <Check className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#64748B] line-clamp-2 leading-relaxed">
                      {item.body}
                    </p>
                    {item.href && (
                      <Link
                        href={localizeNotificationHref(item.href, locale) ?? item.href}
                        onClick={() => {
                          if (!item.read) handleMarkAsRead(item.id);
                          setIsOpen(false);
                        }}
                        className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--brand-primary)] hover:underline"
                      >
                        <span>{ar ? "فتح" : "Ouvrir"}</span>
                        <ExternalLink className="h-2.5 w-2.5" />
                      </Link>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
