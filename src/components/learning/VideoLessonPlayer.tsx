"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import confetti from "canvas-confetti";
import { ArrowRight, Award, X, RotateCcw, CheckCircle2, BookOpen } from "lucide-react";
import { clearNextLessonVideoAutoplay, hasPendingNextLessonAutoplay, triggerHapticTick } from "./useLessonVideoControls";
import { formatTime } from "./player/playback";
import { PlayerFrame } from "./player/PlayerFrame";
import { useCaptions } from "./player/useCaptions";
import { usePlayback, type CaptionSource, type MediaActions, type PlayerOptions, type Selection } from "./player/usePlayback";
import {
  LessonPlaybackTelemetry,
  type ServerProgressSnapshot,
  type TelemetryErrorInfo,
} from "./lesson-playback-telemetry";
import type { TranscriptCue } from "@/lib/lesson-transcript";
import type { Locale } from "@/types";
import type { LearnerCheckpoint } from "@/server/services/video-checkpoints";

export type PlayerChapter = {
  id: string;
  titleFr: string;
  titleAr: string;
  startSeconds: number;
  position: number;
};

type Props = PlayerOptions & {
  captionTracks?: CaptionSource[];
  /** Set by StreamLessonPlayer only: HLS wiring, shared telemetry and quality/audio choices. */
  stream?: {
    attach: (element: HTMLVideoElement | null) => void;
    telemetry: LessonPlaybackTelemetry;
    quality: Selection;
    audio: Selection;
    retry: () => void;
    onError: () => void;
    onPosition: (time: number) => void;
  };
  lessonId: string;
  videoUrl?: string;
  title: string;
  initialSeconds: number;
  initialWatchedSeconds?: number;
  initiallyCompleted: boolean;
  locale: Locale;
  checkpoints?: LearnerCheckpoint[];
  chapters?: PlayerChapter[];
  nextLessonHref?: string;
  nextLessonTitle?: string;
  previousLessonHref?: string;
  assessmentHref?: string;
  hideMetaBar?: boolean;
  transcript?: { language: string; cues: TranscriptCue[] } | null;
  practiceHref?: string;
  onVideoEnded?: () => void;
  onSkipVideo?: () => void;
};

export function VideoLessonPlayer({
  lessonId, learnerId, courseTitle, modules, captionTracks, stream,
  videoUrl,
  title,
  initialSeconds,
  initialWatchedSeconds,
  initiallyCompleted,
  locale,
  checkpoints = [],
  chapters = [],
  nextLessonHref,
  nextLessonTitle,
  previousLessonHref,
  assessmentHref,
  hideMetaBar = false,
  transcript,
  practiceHref,
  onVideoEnded,
  onSkipVideo,
}: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const attachStream = stream?.attach;
  const setVideo = useCallback((element: HTMLVideoElement | null) => {
    video.current = element;
    attachStream?.(element);
  }, [attachStream]);
  const [sync] = useState(() => stream?.telemetry ?? new LessonPlaybackTelemetry(lessonId));
  const telemetry = useRef(sync);
  const state = usePlayback(lessonId, learnerId);
  const { stage: stageCtx, duration, setError, setBuffering, ready, clock, setAutoMuted } = state;
  const captions = useCaptions(video, transcript);
  const effectiveNextHref = nextLessonHref || assessmentHref;
  const autoplayAttempted = useRef(false);
  const retryStream = stream?.retry;
  const router = useRouter();
  const ar = locale === "ar";
  const en = locale === "en";

  const [completed, setCompleted] = useState(initiallyCompleted);
  const completedRef = useRef(initiallyCompleted);
  const courseCelebratedRef = useRef(false);
  const [acceptedWatchedSeconds, setAcceptedWatchedSeconds] = useState(initialWatchedSeconds ?? 0);
  const [saving, setSaving] = useState(false);
  const [progressError, setProgressError] = useState(false);
  const [progressErrorInfo, setProgressErrorInfo] = useState<TelemetryErrorInfo | null>(null);
  const [checkpointError, setCheckpointError] = useState(false);
  const [checkpointState, setCheckpointState] = useState(checkpoints);
  const [quizSelected, setQuizSelected] = useState<string | null>(null);
  const [reflectionText, setReflectionText] = useState("");
  const [responding, setResponding] = useState(false);
  const [postVideo, setPostVideo] = useState<{
    started: boolean;
    queue: LearnerCheckpoint[];
    index: number;
    score: number;
    total: number;
    done: boolean;
  }>({ started: false, queue: [], index: 0, score: 0, total: 0, done: false });
  const [courseComplete, setCourseComplete] = useState<{ certificateCode: string | null } | null>(null);

  const applyServerSnapshot = useCallback(
    (result: ServerProgressSnapshot) => {
      setAcceptedWatchedSeconds(Math.floor(result.acceptedBudgetMs / 1000));
      if (result.lessonCompleted && !completedRef.current) {
        completedRef.current = true;
        setCompleted(true);
        router.refresh();
      }
      if (result.courseCompleted && !courseCelebratedRef.current) {
        courseCelebratedRef.current = true;
        setCourseComplete({ certificateCode: result.certificateCode ?? null });
        confetti({ disableForReducedMotion: true, particleCount: 200, spread: 100, origin: { y: 0.5 } });
      }
    },
    [router]
  );

  useEffect(() => {
    sync.revive();
    sync.setUpdateListener((state) => {
      setSaving(state.saving);
      setProgressError(state.error);
      setProgressErrorInfo(state.errorInfo);
      if (state.snapshot) {
        applyServerSnapshot(state.snapshot);
      }
    });
    return () => {
      sync.setUpdateListener(undefined);
      sync.dispose();
    };
  }, [applyServerSnapshot, sync]);

  // Apply server-confirmed progress state (retaining failed saves for automatic retry)
  const applyProgressRequest = useCallback(
    async (request: Promise<ServerProgressSnapshot | null> | null): Promise<ServerProgressSnapshot | null> => {
      if (!request) return null;
      try {
        const result = await request;
        if (result) {
          applyServerSnapshot(result);
        }
        return result;
      } catch {
        return null;
      }
    },
    [applyServerSnapshot]
  );

  const media = useMemo<MediaActions>(() => ({
    play() {
      void video.current?.play().catch((reason: unknown) => {
        if (!(reason instanceof DOMException && reason.name === "AbortError")) setError(true);
      });
    },
    pause() { video.current?.pause(); },
    seek(seconds) {
      const element = video.current;
      if (!element) return;
      if (!completedRef.current) void applyProgressRequest(sync.beginSeek());
      element.currentTime = seconds;
    },
    setRate(value) {
      if (video.current) {
        video.current.defaultPlaybackRate = value;
        video.current.playbackRate = value;
      }
    },
    setVolume(value) {
      if (!video.current) return;
      video.current.volume = value;
      video.current.muted = false;
    },
    setMuted(value) { if (video.current) video.current.muted = value; },
    retry() {
      setError(false);
      setBuffering(true);
      if (retryStream) retryStream();
      else video.current?.load();
    },
  }), [applyProgressRequest, retryStream, setBuffering, setError, sync]);

  const ordered = useMemo(() => [...chapters].sort((a, b) => a.startSeconds - b.startSeconds), [chapters]);
  const chapterTitle = stageCtx?.setCurrentChapterTitle;
  useEffect(() => {
    if (!chapterTitle || !ordered.length) return;
    let last: PlayerChapter | undefined;
    const update = () => {
      const chapter = ordered.findLast(c => c.startSeconds <= clock.read()) ?? ordered[0];
      if (last === chapter) return;
      last = chapter;
      chapterTitle(ar ? chapter.titleAr : chapter.titleFr);
    };
    update();
    return clock.subscribe(update);
  }, [ar, chapterTitle, clock, ordered]);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    function restore() {
      if (!element || element.readyState < 1 || !Number.isFinite(element.duration) || element.duration <= 0) return;
      ready(element.duration, initialSeconds, {
        ...media,
        seek(seconds) {
          sync.suppressInitialRestoreSeek();
          element.currentTime = seconds;
        },
      });
      if (!autoplayAttempted.current && hasPendingNextLessonAutoplay()) {
        autoplayAttempted.current = true;
        clearNextLessonVideoAutoplay();
        void element.play().catch(() => {
          if (video.current !== element) return;
          // Browsers block unmuted autoplay without a gesture: play muted and offer sound.
          element.muted = true;
          setAutoMuted(true);
          void element.play().catch(() => setAutoMuted(false));
        });
      }
    }
    restore();
    element.addEventListener("loadedmetadata", restore);
    element.addEventListener("durationchange", restore);
    return () => {
      element.removeEventListener("loadedmetadata", restore);
      element.removeEventListener("durationchange", restore);
    };
  }, [initialSeconds, media, ready, setAutoMuted, sync]);

  const { dismissEnd } = state;
  useEffect(() => {
    function seek(event: Event) {
      const seconds = (event as CustomEvent<{ seconds?: number }>).detail?.seconds;
      if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) return;
      dismissEnd();
      media.seek(Math.min(seconds, duration || seconds));
      if (retryStream) video.current?.scrollIntoView({ block: "nearest" });
      else media.play();
    }
    window.addEventListener("anei:seek-video", seek);
    return () => window.removeEventListener("anei:seek-video", seek);
  }, [dismissEnd, duration, media, retryStream]);

  function replayVideo() {
    dismissEnd();
    setPostVideo(prev => ({ ...prev, started: false }));
    media.seek(0);
    media.play();
  }

  async function onEnded() {
    state.finish(checkpointState.length === 0);
    onVideoEnded?.();
    if (checkpointState.length > 0) {
      setPostVideo({
        started: true,
        queue: checkpointState,
        index: 0,
        score: 0,
        total: checkpointState.filter((cp) => cp.kind === "QUIZ").length,
        done: false,
      });
    }
    const saved = !completed
      ? await applyProgressRequest(telemetry.current.onEnded(video.current?.currentTime ?? duration ?? 0))
      : null;
    if (checkpointState.length === 0 && saved?.lessonCompleted) {
      confetti({ disableForReducedMotion: true, particleCount: 140, spread: 75, origin: { y: 0.6 } });
    }
  }

  // Post-video quiz response
  async function respondToPostVideo(payload: { selectedOptionId?: string; responseText?: string }) {
    const current = postVideo.queue[postVideo.index];
    if (!current || responding) return;
    setResponding(true);
    setCheckpointError(false);
    const response = await fetch(`/api/lessons/${lessonId}/checkpoints/${current.id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).catch(() => null);
    const body = response?.ok
      ? ((await response.json().catch(() => null)) as { correct?: boolean | null } | null)
      : null;
    setResponding(false);
    if (!response?.ok || !body) { setCheckpointError(true); return; }

    triggerHapticTick();
    const delta = current.kind === "QUIZ" && body?.correct ? 1 : 0;
    const nextIndex = postVideo.index + 1;

    setCheckpointState((prev) =>
      prev.map((cp) => (cp.id === current.id ? { ...cp, answered: true, correct: body?.correct ?? null } : cp))
    );

    if (nextIndex >= postVideo.queue.length) {
      setPostVideo((state) => ({ ...state, score: state.score + delta, done: true }));
      const saved = !completed
        ? await applyProgressRequest(telemetry.current.onCompleteAction(video.current?.currentTime ?? duration ?? 0))
        : null;
      if (saved?.lessonCompleted) {
        confetti({ disableForReducedMotion: true, particleCount: 160, spread: 85, origin: { y: 0.55 } });
      }
    } else {
      setPostVideo((state) => ({ ...state, index: nextIndex, score: state.score + delta }));
    }
    setQuizSelected(null);
    setReflectionText("");
  }

  const marks = [
    ...ordered.map((ch, index) => ({
      id: ch.id, time: ch.startSeconds, title: ar ? ch.titleAr : ch.titleFr,
      label: (ar ? `الانتقال إلى الفصل ${index + 1}` : en ? `Jump to chapter ${index + 1}` : `Aller au chapitre ${index + 1}`) +
        " · " + formatTime(ch.startSeconds),
    })),
    ...checkpointState.map(cp => ({
      id: cp.id, time: cp.triggerSeconds, title: ar ? cp.promptAr : cp.promptFr,
      checkpoint: true, answered: cp.answered,
    })),
  ];

  return (
    <div className="lesson-player">
      <PlayerFrame state={state} media={media} video={video} title={title} lessonId={lessonId}
        locale={locale} modules={modules} courseTitle={courseTitle} marks={marks} captions={captions}
        completed={completed} saveError={progressError} inactive={postVideo.started || !!courseComplete}
        nextLessonHref={nextLessonHref} nextLessonTitle={nextLessonTitle} previousLessonHref={previousLessonHref}
        assessmentHref={assessmentHref} practiceHref={practiceHref} onSkipVideo={onSkipVideo}
        quality={stream?.quality} audio={stream?.audio}>
        <video
          ref={setVideo} className="lesson-video-media aspect-video w-full" aria-label={title}
          playsInline preload="metadata" src={videoUrl} controlsList="nodownload"
          onVolumeChange={({ currentTarget }) => {
            state.setMuted(currentTarget.muted);
            state.setVolume(currentTarget.volume);
            if (!currentTarget.muted) setAutoMuted(false);
          }}
          onWaiting={() => setBuffering(true)} onPlaying={() => setBuffering(false)}
          onCanPlay={() => setBuffering(false)}
          onError={() => { if (stream) stream.onError(); else setError(true); }}
          onTimeUpdate={({ currentTarget: element }) => {
            const now = element.currentTime;
            stream?.onPosition(now);
            state.progress(now, element.duration, element.paused);
            if (!completed) {
              const req = sync.onTimeUpdate(now, element.seeking, stream ? 30 : 15);
              if (req) void applyProgressRequest(req);
            }
          }}
          onPlay={({ currentTarget }) => {
            state.start();
            if (!completed) void applyProgressRequest(sync.onPlay(currentTarget.currentTime));
          }}
          onSeeking={() => {
            if (state.ended) dismissEnd();
            if (!completed) void applyProgressRequest(sync.onSeeking());
          }}
          onSeeked={({ currentTarget }) => {
            if (!completed) void applyProgressRequest(sync.onSeeked(currentTarget.currentTime, currentTarget.paused));
          }}
          onPause={({ currentTarget }) => {
            state.pause();
            if (!completed && !currentTarget.ended) void applyProgressRequest(sync.onPause(currentTarget.currentTime, false));
          }}
          onEnded={() => void onEnded()}
        >
          {captionTracks?.map(track => <track key={track.src} kind="subtitles" src={track.src}
            srcLang={track.language} label={track.label} />)}
          {ar ? "المتصفح لا يدعم تشغيل الفيديو." : en ? "Your browser does not support video playback."
            : "Votre navigateur ne prend pas en charge la vidéo."}
        </video>
      </PlayerFrame>

        {/* Post-Video Quiz Panel (Quizzes appear after the video completes) */}
        {postVideo.started ? (
          <PostVideoQuizPanel
            locale={locale}
            lessonCompleted={completed}
            queue={postVideo.queue}
            index={postVideo.index}
            score={postVideo.score}
            total={postVideo.total}
            done={postVideo.done}
            responding={responding}
            quizSelected={quizSelected}
            onQuizSelect={setQuizSelected}
            reflectionText={reflectionText}
            onReflectionChange={setReflectionText}
            onSubmit={(current) =>
              respondToPostVideo(
                current.kind === "QUIZ"
                  ? { selectedOptionId: quizSelected ?? undefined }
                  : { responseText: reflectionText }
              )
            }
            onReplayVideo={replayVideo}
            nextHref={practiceHref || effectiveNextHref}
            hasNextLesson={Boolean(nextLessonHref)}
            practiceHref={practiceHref}
            saveError={checkpointError}
            nextStageLabel={
              stageCtx?.hasRecall
                ? ar
                  ? "الانتقال إلى البطاقات"
                  : en
                    ? "Continue to flashcards"
                    : "Continuer vers les cartes"
                : stageCtx?.hasPractice
                  ? ar
                    ? "الانتقال إلى الاختبار"
                    : en
                      ? "Continue to quiz"
                      : "Passer au quiz"
                  : undefined
            }
            onNextStage={
              stageCtx && (stageCtx.hasRecall || stageCtx.hasPractice)
                ? () => {
                    setPostVideo((prev) => ({ ...prev, started: false }));
                    stageCtx.skipVideoToNextStage();
                  }
                : undefined
            }
          />
        ) : null}

      {progressError && progressErrorInfo && !progressErrorInfo.retryable ? (
        <div
          role="alert"
          data-testid={stream ? "stream-progress-non-retryable-alert" : "progress-non-retryable-alert"}
          className="mt-3 flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="space-y-1">
            <p className="font-semibold">
              {progressErrorInfo.status === 401
                ? ar
                  ? "انتهت صلاحية جلستك وتعذّر حفظ التقدّم."
                  : en
                    ? "Your session expired and progress could not be saved."
                    : "Votre session a expiré et la progression n’a pas pu être enregistrée."
                : ar
                  ? "تعذّر قبول دفعة التقدّم الحالية من الخادم. توقّفت المحاولات التلقائية."
                  : en
                    ? "The server rejected this progress batch. Automatic retries are paused."
                    : "Le serveur a refusé cet envoi de progression. Les nouvelles tentatives automatiques sont en pause."}
            </p>
            <p className="text-xs text-red-800">
              {progressErrorInfo.status === 401
                ? ar
                  ? "أعد تسجيل الدخول ثم اضغط على إعادة المحاولة، أو تجاهل الدفعة المحظورة للمتابعة."
                  : en
                    ? "Sign in again then retry saving, or dismiss the blocked batch to continue."
                    : "Reconnectez-vous puis réessayez la sauvegarde, ou ignorez le lot bloqué pour continuer."
                : ar
                  ? "يمكنك إعادة المحاولة يدوياً أو تجاهل الدفعة المحظورة لمتابعة تسجيل المشاهدة."
                  : en
                    ? "You can retry manually or dismiss this blocked batch to resume progress tracking."
                    : "Vous pouvez réessayer manuellement ou ignorer ce lot bloqué pour reprendre le suivi."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {progressErrorInfo.status === 401 ? (
              <Link
                href={`/${locale}/connexion`}
                className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
              >
                {ar ? "تسجيل الدخول" : en ? "Sign in" : "Se reconnecter"}
              </Link>
            ) : null}
            <button
              type="button"
              onClick={() => void telemetry.current.retryManual()}
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg bg-red-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-900"
            >
              {ar ? "إعادة المحاولة" : en ? "Retry save" : "Réessayer la sauvegarde"}
            </button>
            <button
              type="button"
              onClick={() => telemetry.current.discardBlockedBatch()}
              className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-700"
            >
              {ar ? "تجاهل والمتابعة" : en ? "Dismiss & resume" : "Ignorer et continuer"}
            </button>
          </div>
        </div>
      ) : progressError ? (
        <p role="status" className="lesson-playback-message">
          {ar ? "تعذّر حفظ تقدّمك." : en ? "Progress could not be saved." : "La progression n’a pas pu être enregistrée."}
        </p>
      ) : null}

      {/* Completion Modal */}
      {courseComplete ? (
        <CourseCompletionModal
          locale={locale}
          certificateCode={courseComplete.certificateCode}
          onClose={() => setCourseComplete(null)}
        />
      ) : null}

      {/* Meta Bar below player */}
      {!hideMetaBar ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E0D3] bg-[#FCFBF8] p-4">
          <div>
            <h2 className="font-semibold text-[#082D55] text-base">{title}</h2>
            <p className="text-xs text-[#7A7261] mt-0.5">
              {saving
                ? ar
                  ? "جارٍ حفظ التقدم..."
                  : en
                  ? "Saving progress..."
                  : "Enregistrement du parcours..."
                : completed
                ? ar
                  ? "تم إكمال الدرس بنجاح"
                  : en
                  ? "Lesson completed"
                  : "Leçon validée"
                : acceptedWatchedSeconds > 0
                ? ar
                  ? `الوقت المحتسب · ${formatTime(acceptedWatchedSeconds)}`
                  : en
                  ? `Saved watch time · ${formatTime(acceptedWatchedSeconds)}`
                  : `Temps validé · ${formatTime(acceptedWatchedSeconds)}`
                : ar
                ? "يُحفظ التقدم تلقائيًا عند المشاهدة"
                : en
                ? "Progress saves automatically as you watch"
                : "La progression est enregistrée automatiquement"}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {completed ? (
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 size={14} className="text-emerald-600" />
                  <span>{ar ? "مكتمل" : "Terminé"}</span>
                </span>

                {checkpointState.length > 0 && !postVideo.started ? (
                  <button
                    type="button"
                    onClick={() =>
                      setPostVideo({
                        started: true,
                        queue: checkpointState,
                        index: 0,
                        score: 0,
                        total: checkpointState.filter((cp) => cp.kind === "QUIZ").length,
                        done: false,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E7E0D3] bg-white px-3 py-1.5 text-xs font-semibold text-[#082D55] shadow-xs hover:border-[#C9913F]"
                  >
                    <BookOpen size={14} className="text-[#C9913F]" />
                    <span>{ar ? "إعادة الاختبار" : "Revoir le quiz"}</span>
                  </button>
                ) : null}

                {effectiveNextHref ? (
                  <Link
                    href={effectiveNextHref}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#C9913F] bg-[#C9913F] px-4 py-1.5 text-xs font-semibold text-[#082D55] shadow-xs hover:bg-[#e2bd7d]"
                  >
                    <span>
                      {nextLessonHref
                        ? ar
                          ? "الدرس التالي"
                          : "Leçon suivante"
                        : ar
                        ? "بدء التقييم النهائي"
                        : "Passer à l'évaluation"}
                    </span>
                    <ArrowRight size={14} className="rtl:-scale-x-100" />
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// Course completion modal
function CourseCompletionModal({
  locale,
  certificateCode,
  onClose,
}: {
  locale: Locale;
  certificateCode: string | null;
  onClose: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-[#050b18]/90 p-4 text-center backdrop-blur-md"
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={ar ? "إغلاق" : en ? "Close" : "Fermer"}
        className="absolute top-6 end-6 grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
      >
        <X size={18} strokeWidth={1.75} />
      </button>
      <div className="max-w-md">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[#F6F1E7]">
          <Award size={30} strokeWidth={1.75} className="text-[#a9752f]" />
        </span>
        <p className="mt-6 text-3xl font-semibold text-white">
          {ar
            ? "تهانينا! لقد أتممت الدورة بنجاح"
            : en
            ? "Congratulations! Course completed"
            : "Félicitations, formation terminée !"}
        </p>
        <p className="mt-3 text-sm text-white/70">
          {ar
            ? "لقد أكملت جميع دروس هذه الدورة. شهادتك متاحة الآن."
            : en
            ? "You have completed every lesson in this course. Your certificate is now available."
            : "Vous avez terminé toutes les leçons de cette formation. Votre certificat officiel est désormais disponible."}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href={
              certificateCode
                ? `/${locale}/certificats/${certificateCode}`
                : `/${locale}/dashboard/certificats`
            }
            className="inline-flex items-center gap-2 rounded-full border border-white bg-white px-5 py-2.5 text-sm font-semibold text-[#082D55]"
          >
            <Award size={16} strokeWidth={1.75} />
            {ar ? "عرض شهادتي" : en ? "View my certificate" : "Voir mon certificat"}
          </Link>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center gap-2 rounded-full border border-white/30 bg-white/10 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/20"
          >
            {ar ? "متابعة التصفح" : en ? "Keep browsing" : "Continuer"}
          </button>
        </div>
      </div>
    </div>
  );
}

// Post-Video Quiz Panel (Appears after the video completes)
function PostVideoQuizPanel({
  locale,
  lessonCompleted,
  queue,
  index,
  score,
  total,
  done,
  responding,
  quizSelected,
  onQuizSelect,
  reflectionText,
  onReflectionChange,
  onSubmit,
  onReplayVideo,
  nextHref,
  hasNextLesson,
  practiceHref,
  saveError,
  nextStageLabel,
  onNextStage,
}: {
  locale: Locale;
  lessonCompleted: boolean;
  queue: LearnerCheckpoint[];
  index: number;
  score: number;
  total: number;
  done: boolean;
  responding: boolean;
  quizSelected: string | null;
  onQuizSelect: (id: string) => void;
  reflectionText: string;
  onReflectionChange: (value: string) => void;
  onSubmit: (current: LearnerCheckpoint) => void;
  onReplayVideo: () => void;
  nextHref?: string;
  hasNextLesson?: boolean;
  practiceHref?: string;
  saveError: boolean;
  nextStageLabel?: string;
  onNextStage?: () => void;
}) {
  const ar = locale === "ar";
  const en = locale === "en";
  const current = queue[index];
  const percent = total > 0 ? Math.round((score / total) * 100) : 100;

  if (done) {
    return (
      <div className="lesson-checkpoint-panel grid place-items-center bg-[#0b172a] p-4 text-center sm:p-6">
        <div className="max-w-md rounded-3xl border border-white/10 bg-[#082D55]/90 p-8 text-white shadow-2xl">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#C9913F]/20 text-[#C9913F]">
            <CheckCircle2 size={32} />
          </span>
          <h3 className="mt-4 text-2xl font-bold">
            {lessonCompleted
              ? ar
                ? "أحسنت! أكملت الدرس والاختبار"
                : en
                ? "Well done! Lesson & Quiz complete"
                : "Bravo, leçon et quiz validés !"
              : ar
              ? "انتهى الاختبار — أكمل مشاهدة الفيديو لتأكيد الدرس"
              : en
              ? "Quiz finished — finish watching the video to complete this lesson"
              : "Quiz terminé — terminez le visionnage pour valider la leçon"}
          </h3>
          {total > 0 ? (
            <p className="mt-2 text-base font-semibold text-[#e2bd7d]" dir="ltr">
              {ar ? `النتيجة: ${score}/${total} (${percent}%)` : `Score : ${score}/${total} (${percent}%)`}
            </p>
          ) : null}
          <p className="mt-2 text-xs text-white/70">
            {lessonCompleted
              ? ar
                ? "تم تسجيل إنجازك بنجاح. يمكنك الآن الانتقال للخطوة التالية أو إعادة مشاهدة الفيديو."
                : en
                ? "Your completion is saved. Continue to the next step or replay the video."
                : "Vos acquis sont validés. Vous pouvez passer à l'étape suivante ou revoir la vidéo."
              : ar
              ? "يُعتمد إكمال الدرس بعد بلوغ الحد المطلوب للمشاهدة الفعلية للفيديو."
              : en
              ? "Lesson completion unlocks once required active watch time is verified."
              : "La validation de la leçon nécessite d’avoir visionné la durée requise de la vidéo."}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            {onNextStage && nextStageLabel ? (
              <button
                type="button"
                onClick={onNextStage}
                className="inline-flex items-center gap-2 rounded-xl border border-[#C9913F] bg-[#C9913F] px-5 py-2.5 text-sm font-semibold text-[#082D55] shadow-lg transition hover:bg-[#e2bd7d]"
              >
                <span>{nextStageLabel}</span>
                <ArrowRight size={16} className="rtl:-scale-x-100" />
              </button>
            ) : nextHref ? (
              <a
                href={nextHref}
                className="inline-flex items-center gap-2 rounded-xl border border-[#C9913F] bg-[#C9913F] px-5 py-2.5 text-sm font-semibold text-[#082D55] shadow-lg transition hover:bg-[#e2bd7d]"
              >
                <span>
                  {practiceHref ? (ar ? "إلى التدريب" : en ? "Go to practice" : "Passer à l’exercice") : hasNextLesson
                    ? ar
                      ? "الدرس التالي"
                      : "Leçon suivante"
                    : ar
                    ? "بدء التقييم النهائي"
                    : "Passer à l'évaluation"}
                </span>
                <ArrowRight size={16} className="rtl:-scale-x-100" />
              </a>
            ) : null}

            <button
              type="button"
              onClick={onReplayVideo}
              className="inline-flex items-center gap-2 rounded-xl border border-white/20 bg-white/10 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/20"
            >
              <RotateCcw size={15} />
              <span>{ar ? "إعادة مشاهدة الفيديو" : "Revoir la vidéo"}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!current) return null;

  return (
    <div className="lesson-checkpoint-panel grid place-items-center bg-[#0b172a] p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[#E7E0D3] bg-[#FCFBF8] p-6 text-start shadow-2xl my-auto">
        <div className="flex items-center justify-between border-b border-[#E7E0D3] pb-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F6F1E7] px-3 py-1 text-xs font-semibold text-[#a9752f]">
            {ar
              ? `اختبار تثبيت المعارف — سؤال ${index + 1}/${queue.length}`
              : en
              ? `Comprehension check — Question ${index + 1}/${queue.length}`
              : `Quiz de compréhension — Question ${index + 1}/${queue.length}`}
          </span>
          <button
            type="button"
            onClick={onReplayVideo}
            className="text-xs text-[#7A7261] hover:text-[#082D55] underline"
          >
            {ar ? "العودة للفيديو" : "Retour à la vidéo"}
          </button>
        </div>

        <p className="mt-4 text-base font-semibold text-[#082D55] leading-snug">
          {ar ? current.promptAr : current.promptFr}
        </p>

        {saveError && <p role="alert" className="text-sm text-red-800">{ar ? "تعذّر حفظ الإجابة. حاول مجددًا." : "La réponse n’a pas été enregistrée. Réessayez."}</p>}
        {current.kind === "QUIZ" ? (
          <div className="mt-4 flex flex-col gap-2">
            {(current.options ?? []).map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => onQuizSelect(option.id)}
                className={`rounded-xl border px-4 py-2.5 text-start text-sm font-medium transition-all ${
                  quizSelected === option.id
                    ? "border-[#082D55] bg-[#082D55]/5 text-[#082D55] ring-2 ring-[#082D55]/20 font-semibold"
                    : "border-[#E7E0D3] bg-white text-[#3d3a33] hover:border-[#C9913F]"
                }`}
              >
                {ar ? option.textAr : option.textFr}
              </button>
            ))}
            <button
              type="button"
              disabled={!quizSelected || responding}
              onClick={() => onSubmit(current)}
              className="mt-3 inline-flex items-center justify-center gap-2 rounded-xl border border-[#082D55] bg-[#082D55] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#061F3D] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {responding
                ? ar
                  ? "جارٍ الإرسال..."
                  : "Validation..."
                : index + 1 >= queue.length
                ? ar
                  ? "إنهاء الاختبار"
                  : "Terminer le quiz"
                : ar
                ? "السؤال التالي"
                : "Question suivante"}
            </button>
          </div>
        ) : (
          <div className="mt-4">
            <textarea
              value={reflectionText}
              onChange={(event) => onReflectionChange(event.target.value)}
              rows={4}
              placeholder={
                ar
                  ? "اكتب إجابتك أو ملاحظاتك البيداغوجية هنا..."
                  : "Notez vos réflexions ou réponses ici..."
              }
              className="w-full rounded-xl border border-[#E7E0D3] bg-white p-3 text-sm text-[#082D55] focus:border-[#C9913F] focus:outline-none"
            />
            <button
              type="button"
              disabled={!reflectionText.trim() || responding}
              onClick={() => onSubmit(current)}
              className="mt-3 inline-flex items-center justify-center gap-2 rounded-xl border border-[#082D55] bg-[#082D55] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#061F3D] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {responding
                ? ar
                  ? "جارٍ الحفظ..."
                  : "Enregistrement..."
                : index + 1 >= queue.length
                ? ar
                  ? "إنهاء"
                  : "Terminer"
                : ar
                ? "التالي"
                : "Suivant"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
