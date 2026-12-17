"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  MessageSquare,
  Send,
  Lock,
  ArrowLeft,
  Search,
  RotateCw,
  Check,
  CheckCheck,
} from "lucide-react";
import { DirectionalIcon } from "@/components/ui/Icon";
import { EmptyState } from "@/components/ui/EmptyState";
import { SpaceListSkeleton } from "@/components/spaces/SpaceListSkeleton";
import type { Locale } from "@/types";
import type {
  CareConversationListItem,
  CareMessageItem,
} from "@/server/queries/care-messaging";

export function CareMessagingWorkspace({
  locale,
  initialConversations,
  initialSelectedId,
  role,
}: {
  locale: Locale;
  initialConversations: CareConversationListItem[];
  initialSelectedId?: string;
  role: "SPECIALIST" | "PARENT";
}) {
  const ar = locale === "ar";

  const [conversations, setConversations] =
    useState<CareConversationListItem[]>(initialConversations);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedId || (conversations.length > 0 ? conversations[0]!.id : null),
  );
  const [messages, setMessages] = useState<CareMessageItem[]>([]);
  const [loadingMessages, setLoadingMessages] = useState<boolean>(
    Boolean(initialSelectedId || (conversations.length > 0 ? conversations[0]!.id : null)),
  );
  const [sending, setSending] = useState<boolean>(false);
  const [inputText, setInputText] = useState<string>("");
  const [searchFilter, setSearchFilter] = useState<string>("");
  const [refreshing, setRefreshing] = useState<boolean>(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const selectedConversation = conversations.find((c) => c.id === selectedId) ?? null;

  function handleSelectConversation(convId: string) {
    if (convId === selectedId) return;
    setSelectedId(convId);
    setLoadingMessages(true);
    setMessages([]);
  }

  function handleBackToList() {
    setSelectedId(null);
    setMessages([]);
  }

  // Filter conversations in left pane
  const filteredConversations = conversations.filter((c) => {
    if (!searchFilter.trim()) return true;
    const q = searchFilter.toLowerCase();
    const matchName = c.counterparty.name.toLowerCase().includes(q);
    const matchChild = c.child.firstName.toLowerCase().includes(q);
    const matchSpecialty = c.counterparty.specialty
      ? c.counterparty.specialty.toLowerCase().includes(q)
      : false;
    return matchName || matchChild || matchSpecialty;
  });

  const scrollToBottom = useCallback((smooth = true) => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({
        behavior: smooth ? "smooth" : "auto",
      });
    }
  }, []);

  // When selection changes, fetch messages asynchronously
  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;

    fetch(`/api/care/conversations/${selectedId}/messages`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        setMessages(data.messages || []);
        // Clear unread count for this conversation in list
        setConversations((prev) =>
          prev.map((c) => (c.id === selectedId ? { ...c, unreadCount: 0 } : c)),
        );
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  // Scroll to bottom when messages load or change
  useEffect(() => {
    scrollToBottom(false);
  }, [messages, scrollToBottom]);

  // Periodic polling for incoming messages (every 7 seconds)
  useEffect(() => {
    if (!selectedId) return;
    const interval = setInterval(() => {
      fetch(`/api/care/conversations/${selectedId}/messages`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.messages) {
            setMessages(data.messages);
          }
        })
        .catch(() => undefined);
    }, 7000);
    return () => clearInterval(interval);
  }, [selectedId]);

  async function handleSend(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!selectedId || !inputText.trim() || sending) return;
    if (selectedConversation?.status === "READ_ONLY") return;

    const contentToSend = inputText.trim();
    if (contentToSend.length > 4000) return;

    setSending(true);
    setInputText("");

    // Optimistic message
    const tempId = `temp-${Date.now()}`;
    const optimisticMsg: CareMessageItem = {
      id: tempId,
      senderUserId: "me",
      senderName: role === "SPECIALIST" ? "Moi" : "Moi",
      content: contentToSend,
      status: "SENT",
      createdAt: new Date(),
      isMine: true,
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    scrollToBottom(true);

    try {
      const res = await fetch(`/api/care/conversations/${selectedId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: contentToSend }),
      });

      if (res.ok) {
        const data = await res.json();
        // Replace tempId with server ID
        setMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, id: data.messageId } : m)),
        );
        // Update last message preview in conversations list
        setConversations((prev) =>
          prev.map((c) =>
            c.id === selectedId
              ? {
                  ...c,
                  lastMessagePreview: contentToSend,
                  lastMessageAt: new Date(),
                }
              : c,
          ),
        );
      } else {
        // Rollback on failure
        setMessages((prev) => prev.filter((m) => m.id !== tempId));
        setInputText(contentToSend);
      }
    } catch {
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setInputText(contentToSend);
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  async function handleManualRefresh() {
    if (!selectedId || refreshing) return;
    setRefreshing(true);
    try {
      const [messagesRes, convsRes] = await Promise.all([
        fetch(`/api/care/conversations/${selectedId}/messages`),
        fetch(`/api/care/conversations`),
      ]);
      if (messagesRes.ok) {
        const data = await messagesRes.json();
        setMessages(data.messages || []);
      }
      if (convsRes.ok) {
        const convData = await convsRes.json();
        setConversations(convData.conversations || []);
      }
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div
      className="flex flex-col h-[calc(100dvh-13.5rem)] md:h-[calc(100dvh-11.5rem)] min-h-[460px] rounded-[12px] border border-[#DFE5EE] bg-white overflow-hidden"
      dir={ar ? "rtl" : "ltr"}
    >
      <div className="grid grid-cols-1 md:grid-cols-12 h-full min-h-0">
        {/* Left Pane: Conversations List */}
        <aside
          className={`md:col-span-4 lg:col-span-4 border-e border-[#DFE5EE] flex flex-col h-full min-h-0 bg-[#F6F8FB] ${
            selectedId ? "hidden md:flex" : "flex"
          }`}
        >
          {/* List Header */}
          <div className="shrink-0 p-4 border-b border-[#DFE5EE] bg-white space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-[#0B172A]">
                {ar ? "المحادثات" : "Discussions"}
              </h2>
              <span
                dir="ltr"
                className="text-xs font-semibold text-[#2559D6] bg-[#EEF4FF] px-2.5 py-0.5 rounded-full tabular-nums"
              >
                {conversations.length}
              </span>
            </div>

            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 start-3.5 flex items-center text-[#68758A]">
                <Search size={15} aria-hidden="true" />
              </span>
              <input
                type="search"
                value={searchFilter}
                onChange={(e) => setSearchFilter(e.target.value)}
                aria-label={ar ? "البحث في المحادثات" : "Rechercher une discussion"}
                placeholder={
                  ar ? "البحث بالاسم أو الطفل..." : "Rechercher par nom, enfant..."
                }
                className="w-full min-h-[44px] rounded-[8px] border border-[#DFE5EE] bg-[#F6F8FB] py-2 ps-10 pe-3 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:border-[#2559D6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2559D6]/15"
              />
            </div>
          </div>

          {/* Conversations Scroll Area */}
          <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#DFE5EE]">
            {filteredConversations.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  locale={locale}
                  icon={MessageSquare}
                  compact
                  title={
                    conversations.length === 0
                      ? ar
                        ? "لا توجد محادثات نشطة بعد"
                        : "Aucune conversation pour le moment"
                      : ar
                        ? "لا توجد نتائج مطابقة"
                        : "Aucune discussion trouvée"
                  }
                  description={
                    conversations.length === 0
                      ? ar
                        ? "تفتح المحادثات تلقائيًا عند قبول طلب متابعة."
                        : "Les échanges s’ouvrent dès qu’une demande de suivi est active."
                      : ar
                        ? "جرّب البحث باسم آخر."
                        : "Essayez un autre mot-clé."
                  }
                />
              </div>
            ) : (
              filteredConversations.map((c) => {
                const isSelected = c.id === selectedId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleSelectConversation(c.id)}
                    className={`w-full min-h-[64px] text-start p-3.5 transition-colors flex items-start gap-3 hover:bg-white/80 active:bg-white ${
                      isSelected ? "bg-white border-s-4 border-s-[#2559D6]" : ""
                    }`}
                  >
                    {c.counterparty.avatarUrl ? (
                      <Image
                        src={c.counterparty.avatarUrl}
                        alt={c.counterparty.name}
                        width={42}
                        height={42}
                        className="h-10 w-10 rounded-full object-cover border border-[#DFE5EE] flex-none"
                      />
                    ) : (
                      <div className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-[#EEF4FF] text-xs font-bold text-[#2559D6]">
                        {c.counterparty.name.charAt(0).toUpperCase()}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <strong className="truncate text-sm font-semibold text-[#0B172A]">
                          {c.counterparty.name}
                        </strong>
                        {c.lastMessageAt && (
                          <span className="text-[11px] text-[#68758A] flex-none tabular-nums">
                            {new Date(c.lastMessageAt).toLocaleDateString(
                              ar ? "ar-TN" : "fr-TN",
                              { month: "short", day: "numeric" },
                            )}
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                        <span className="rounded-md bg-[#EEF2F7] px-1.5 py-0.5 text-[11px] font-medium text-[#475569]">
                          {c.child.firstName}
                          {c.child.age !== null ? (
                            <span dir="ltr"> ({c.child.age})</span>
                          ) : null}
                        </span>
                        {c.counterparty.specialty && (
                          <span className="truncate text-[11px] text-[#2559D6]">
                            {c.counterparty.specialty}
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <p className="truncate text-xs text-[#68758A]">
                          {c.lastMessagePreview ||
                            (ar ? "بدء المحادثة..." : "Nouvel échange...")}
                        </p>

                        {c.unreadCount > 0 && (
                          <span
                            dir="ltr"
                            className="flex-none grid h-5 min-w-5 px-1 place-items-center rounded-full bg-[#2559D6] text-[10px] font-bold text-white tabular-nums"
                          >
                            {c.unreadCount}
                          </span>
                        )}

                        {c.status === "READ_ONLY" && (
                          <span
                            title={ar ? "المتابعة منتهية" : "Suivi clôturé"}
                            className="flex-none text-[#68758A]"
                          >
                            <Lock size={12} aria-hidden="true" />
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Pane: Active Thread */}
        <main
          className={`md:col-span-8 lg:col-span-8 flex flex-col h-full min-h-0 bg-white ${
            selectedId ? "flex" : "hidden md:flex"
          }`}
        >
          {selectedConversation ? (
            <>
              {/* Thread Header */}
              <div className="shrink-0 p-3 sm:p-3.5 border-b border-[#DFE5EE] bg-white flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {/* Mobile Back Button */}
                  <button
                    type="button"
                    onClick={handleBackToList}
                    className="md:hidden inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-[#0B172A] hover:bg-[#F6F8FB] active:scale-[0.97] transition-all"
                    aria-label={ar ? "العودة إلى قائمة المحادثات" : "Retour aux discussions"}
                  >
                    <DirectionalIcon icon={ArrowLeft} size={18} />
                  </button>

                  {selectedConversation.counterparty.avatarUrl ? (
                    <Image
                      src={selectedConversation.counterparty.avatarUrl}
                      alt={selectedConversation.counterparty.name}
                      width={38}
                      height={38}
                      className="h-9 w-9 rounded-full object-cover border border-[#DFE5EE] flex-none"
                    />
                  ) : (
                    <div className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-[#EEF4FF] text-xs font-bold text-[#2559D6]">
                      {selectedConversation.counterparty.name.charAt(0).toUpperCase()}
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <strong className="truncate text-sm font-semibold text-[#0B172A]">
                        {selectedConversation.counterparty.name}
                      </strong>
                      {selectedConversation.counterparty.specialty && (
                        <span className="hidden sm:inline-block text-xs text-[#2559D6]">
                          ({selectedConversation.counterparty.specialty})
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-[#68758A]">
                      <span>{ar ? "متابعة:" : "Suivi :"}</span>
                      <strong className="text-[#0B172A]">
                        {selectedConversation.child.firstName}
                      </strong>
                      {selectedConversation.child.age !== null && (
                        <span>
                          (<span dir="ltr">{selectedConversation.child.age}</span> {ar ? "سنوات" : "ans"})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedConversation.status === "READ_ONLY" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#F6F8FB] border border-[#DFE5EE] px-2.5 py-0.5 text-[11px] font-medium text-[#475569]">
                      <Lock size={11} aria-hidden="true" />
                      {ar ? "للقراءة فقط" : "Lecture seule"}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] px-2.5 py-0.5 text-[11px] font-medium text-[#14765A]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#14765A]" />
                      {ar ? "نشط" : "Actif"}
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={handleManualRefresh}
                    disabled={refreshing}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] text-[#68758A] hover:bg-[#F6F8FB] active:scale-[0.97] transition-all"
                    aria-label={ar ? "تحديث الرسائل" : "Actualiser les messages"}
                    title={ar ? "تحديث" : "Actualiser"}
                  >
                    <RotateCw
                      size={16}
                      className={refreshing ? "motion-safe:animate-spin text-[#2559D6]" : ""}
                    />
                  </button>
                </div>
              </div>

              {/* Read-Only Banner */}
              {selectedConversation.status === "READ_ONLY" && (
                <div className="shrink-0 bg-[#F6F8FB] border-b border-[#DFE5EE] p-2.5 text-center text-xs text-[#475569] flex items-center justify-center gap-1.5">
                  <Lock size={13} className="flex-none text-[#68758A]" aria-hidden="true" />
                  <span>
                    {ar
                      ? "تم إنهاء علاقة المتابعة هذه. المحادثة محفوظة في الأرشيف للقراءة فقط لضمان التوثيق."
                      : "Cette relation de suivi est clôturée. La messagerie est archivée en lecture seule pour la traçabilité."}
                  </span>
                </div>
              )}

              {/* Messages Area */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 bg-[#F6F8FB]">
                {loadingMessages ? (
                  <SpaceListSkeleton rows={3} withFilterBar={false} columns={1} />
                ) : messages.length === 0 ? (
                  <div className="flex h-full items-center justify-center">
                    <EmptyState
                      locale={locale}
                      icon={MessageSquare}
                      compact
                      title={ar ? "بداية المحادثة الآمنة" : "Espace d'échange confidentiel"}
                      description={
                        ar
                          ? "يمكنكم هنا تبادل الملاحظات والتقدم التربوي لطفلكم بكل أمان."
                          : "Échangez vos observations et le suivi pédagogique de l'enfant en toute sécurité."
                      }
                    />
                  </div>
                ) : (
                  messages.map((m) => {
                    const timeStr = new Date(m.createdAt).toLocaleTimeString(
                      ar ? "ar-TN" : "fr-TN",
                      { hour: "2-digit", minute: "2-digit" },
                    );

                    return (
                      <div
                        key={m.id}
                        className={`flex flex-col ${
                          m.isMine ? "items-end" : "items-start"
                        }`}
                      >
                        <div
                          className={`max-w-[85%] sm:max-w-[70%] rounded-[14px] p-3.5 text-sm leading-relaxed ${
                            m.isMine
                              ? "bg-[#2559D6] text-white rounded-ee-none"
                              : "bg-white border border-[#DFE5EE] text-[#0B172A] rounded-es-none"
                          }`}
                        >
                          <p className="whitespace-pre-wrap break-words">{m.content}</p>

                          <div
                            className={`mt-1.5 flex items-center justify-end gap-1 text-[10px] tabular-nums ${
                              m.isMine ? "text-white/75" : "text-[#68758A]"
                            }`}
                          >
                            <span dir="ltr">{timeStr}</span>
                            {m.isMine && (
                              <span>
                                {m.status === "READ" ? (
                                  <CheckCheck size={13} className="text-blue-200" aria-hidden="true" />
                                ) : (
                                  <Check size={13} aria-hidden="true" />
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <div className="shrink-0 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[#DFE5EE] bg-white">
                {selectedConversation.status === "READ_ONLY" ? (
                  <div className="rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] p-3 text-center text-xs text-[#475569] flex items-center justify-center gap-2">
                    <Lock size={14} aria-hidden="true" />
                    <span>
                      {ar
                        ? "المحادثة مغلقة ولا يمكن إرسال رسائل جديدة."
                        : "Cette discussion est archivée. Les nouveaux messages sont désactivés."}
                    </span>
                  </div>
                ) : (
                  <form onSubmit={handleSend} className="space-y-1.5">
                    <div className="relative rounded-[10px] border border-[#DFE5EE] bg-[#F6F8FB] focus-within:border-[#2559D6] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#2559D6]/15">
                      <textarea
                        ref={textareaRef}
                        rows={2}
                        value={inputText}
                        onChange={(e) => setInputText(e.target.value)}
                        onKeyDown={handleKeyDown}
                        maxLength={4000}
                        aria-label={ar ? "رسالتك" : "Votre message"}
                        placeholder={
                          ar
                            ? "اكتب رسالتك هنا..."
                            : "Écrivez votre message..."
                        }
                        className="w-full resize-none border-0 bg-transparent p-3 text-sm text-[#0B172A] placeholder:text-[#68758A] focus:outline-none"
                      />

                      <div className="flex items-center justify-between border-t border-[#DFE5EE] px-3 py-1.5">
                        <span className="text-[11px] text-[#68758A] tabular-nums" dir="ltr">
                          {inputText.length}/4000
                        </span>

                        <button
                          type="submit"
                          disabled={!inputText.trim() || sending}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] bg-[#2559D6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1745B8] active:scale-[0.97] disabled:opacity-40 transition-all duration-150"
                        >
                          <DirectionalIcon icon={Send} size={13} />
                          <span>{ar ? "إرسال" : "Envoyer"}</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </div>
            </>
          ) : (
            <div className="flex h-full items-center justify-center p-6">
              <EmptyState
                locale={locale}
                icon={MessageSquare}
                title={ar ? "مساحة الرسائل الآمنة" : "Messagerie sécurisée"}
                description={
                  ar
                    ? "اختر محادثة من القائمة للتواصل المباشر والآمن مع أولياء الأمور أو المختصين."
                    : "Sélectionnez une discussion dans la liste pour démarrer vos échanges professionnels et bienveillants."
                }
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
