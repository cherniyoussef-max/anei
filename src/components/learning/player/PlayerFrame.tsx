import {
  useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject,
} from "react";
import { useRouter } from "next/navigation";
import {
  ChevronsRight, Expand, Gauge, ListOrdered, ListVideo, LoaderCircle, LockKeyhole, Maximize,
  CheckCircle2, Minimize, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, Scan, Settings2, SkipForward,
  Subtitles, Sun, Volume2, VolumeX, X,
} from "lucide-react";
import type { Locale } from "@/types";
import { PlayerDoubleTapRipple } from "../PlayerDoubleTapRipple";
import { VideoEndOverlay } from "../VideoEndOverlay";
import {
  hasSeenDoubleTapHint, isEditableKeyboardTarget, isInteractiveControlTarget, isTouchCapableDevice,
  markDoubleTapHintSeen, requestNextLessonVideoAutoplay, triggerHapticTick,
} from "../useLessonVideoControls";
import { clamp, episodeModules, formatTime, isSafeLessonHref, saveNumber, shortcut, stepSpeed } from "./playback";
import { PlayerPanel, panelTitles, translate, type Panel } from "./PlayerPanel";
import { Timeline, type Mark } from "./Timeline";
import { useGestures } from "./useGestures";
import type { MediaActions, PlaybackState, PlayerOptions, Selection } from "./usePlayback";
import styles from "./player.module.css";

const IDLE_MS = 3000;

type Props = PlayerOptions & {
  children: ReactNode;
  state: PlaybackState;
  media: MediaActions;
  /** The native media element; omitted for iframe (YouTube) players. */
  video?: RefObject<HTMLVideoElement | null>;
  lessonId: string;
  title: string;
  locale: Locale;
  completed?: boolean;
  saveError?: boolean;
  inactive?: boolean;
  marks?: Mark[];
  captions?: Selection;
  audio?: Selection;
  quality?: Selection;
  onSizeChange?: (size: number) => void;
  nextLessonHref?: string;
  nextLessonTitle?: string;
  previousLessonHref?: string;
  assessmentHref?: string;
  onSkipVideo?: () => void;
  practiceHref?: string;
};

const noopSubscribe = () => () => {};
const hoverQuery = "(hover: hover)";
const subscribeHover = (notify: () => void) => {
  const query = window.matchMedia(hoverQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const canHover = () => window.matchMedia(hoverQuery).matches;
const pipSupported = () => Boolean(typeof document !== "undefined" && document.pictureInPictureEnabled);
const transcriptPresent = () => Boolean(document.getElementById("transcript"));

export function BufferIndicator({ locale }: { locale: Locale }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 300);
    return () => clearTimeout(timer);
  }, []);
  return visible ? <span className={styles.spinner} role="status">
    <LoaderCircle size={32} aria-hidden />
    <span className="sr-only">{translate(locale)("Chargement…", "جارٍ التحميل…", "Loading…")}</span>
  </span> : null;
}

function Unlock({ label, unlock, dir }: { label: string; unlock: () => void; dir: "rtl" | "ltr" }) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [pressing, setPressing] = useState(false);
  function cancel() { clearTimeout(timer.current); timer.current = undefined; setPressing(false); }
  function start() {
    if (timer.current) return;
    setPressing(true);
    timer.current = setTimeout(() => { timer.current = undefined; triggerHapticTick(); unlock(); }, 650);
  }
  useEffect(() => () => clearTimeout(timer.current), []);
  return <button type="button" className={styles.unlock} aria-label={label} title={label} data-pressing={pressing} dir={dir}
    onPointerDown={event => { event.stopPropagation(); event.currentTarget.setPointerCapture(event.pointerId); start(); }}
    onPointerUp={cancel} onPointerCancel={cancel} onLostPointerCapture={cancel} onBlur={cancel}
    onContextMenu={event => event.preventDefault()}
    onKeyDown={event => { if (!event.repeat && (event.key === " " || event.key === "Enter")) { event.preventDefault(); start(); } }}
    onKeyUp={cancel}>
    <LockKeyhole size={20} aria-hidden /><span>{label}</span>
  </button>;
}

export function PlayerFrame({ children, state, media, video, lessonId, title, locale, completed, saveError,
  inactive, marks = [], captions, audio, quality, onSizeChange, nextLessonHref, nextLessonTitle,
  previousLessonHref, assessmentHref, practiceHref, onSkipVideo, modules, courseTitle }: Props) {
  const { playing, stage, clock, duration, muted, volume, rate, near, resumed, ended, active, error } = state;
  const t = translate(locale);
  const titles = panelTitles(locale);
  const router = useRouter();
  const root = useRef<HTMLDivElement>(null);
  const [menuState, setMenu] = useState<{ panel: Panel; trigger: HTMLElement | null } | null>(null);
  const [lockedState, setLocked] = useState(false);
  const [fill, setFill] = useState(false);
  const [localFullscreen, setLocalFullscreen] = useState(false);
  const [size, setSize] = useState(1);
  const [hidden, setHidden] = useState(false);
  const [activity, setActivity] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hint, setHint] = useState(false);
  const [pipError, setPipError] = useState(false);
  const lastWake = useRef(0);
  const pipAvailable = useSyncExternalStore(noopSubscribe, pipSupported, () => false);
  const hover = useSyncExternalStore(subscribeHover, canHover, () => true);
  const hasTranscript = useSyncExternalStore(noopSubscribe, transcriptPresent, () => false);
  const pip = Boolean(video && pipAvailable);
  const fullscreen = stage?.isFullscreen ?? localFullscreen;
  const managed = Boolean(stage && fullscreen);
  const intro = managed && Boolean(stage?.fsIntroActive);
  // Iframe providers need the first play to be a real tap inside their frame
  // (mobile autoplay policies), so their own start button stays reachable.
  const handoff = !video && !state.started;
  const next = nextLessonHref || assessmentHref;
  const canAdvance = Boolean(stage?.nextStageAfterVideo || next);
  const canSkip = Boolean(stage?.nextStageAfterVideo || practiceHref || onSkipVideo);
  const showEnd = active && ended && canAdvance && !inactive && !error;
  // Menus and the lock only make sense while the video itself is interactive.
  const live = active && !error && !ended && !inactive;
  const menu = live ? menuState : null;
  const locked = live && lockedState;
  const blocked = Boolean(locked || inactive || showEnd || error || menu || !active || handoff);
  const keepVisible = !playing || focused || dragging || Boolean(menu);

  // Re-show the controls whenever the reasons to keep them visible change.
  const [prevKeep, setPrevKeep] = useState(keepVisible);
  if (prevKeep !== keepVisible) {
    setPrevKeep(keepVisible);
    setHidden(false);
  }
  const invisible = !keepVisible && (managed ? Boolean(stage?.videoOverlayHidden) : hidden);

  // Inline on touch screens controls only hide on a tap (a hidden control
  // cannot be reached there); in full screen, or with a mouse, they also hide
  // after 3 s without input.
  const idleHide = fullscreen || hover;
  useEffect(() => {
    if (keepVisible || hidden || managed || !idleHide) return;
    const timer = setTimeout(() => setHidden(true), IDLE_MS);
    return () => clearTimeout(timer);
  }, [activity, hidden, idleHide, keepVisible, managed]);

  const close = useCallback(() => setMenu(null), []);
  const open = (panel: Panel, trigger: Element | null = document.activeElement) =>
    setMenu(current => current?.panel === panel ? null
      : { panel, trigger: trigger instanceof HTMLElement ? trigger : root.current });

  // Mouse moves arrive at 60 Hz; only re-render when something changes.
  const wake = useCallback(() => {
    const now = Date.now();
    if (!hidden && now - lastWake.current < 500) return;
    lastWake.current = now;
    setHidden(false);
    setActivity(n => n + 1);
  }, [hidden]);

  useEffect(() => {
    const sync = () => setLocalFullscreen(Boolean(root.current) && document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  useEffect(() => {
    if (!fullscreen || !active || !isTouchCapableDevice()) return;
    const orientation = screen.orientation as ScreenOrientation & { lock?: (v: "landscape") => Promise<void> };
    if (!orientation?.lock) return;
    let disposed = false;
    let acquired = false;
    void orientation.lock("landscape").then(() => {
      acquired = true;
      if (disposed) orientation.unlock();
    }).catch(() => {});
    return () => { disposed = true; if (acquired) orientation.unlock(); };
  }, [active, fullscreen]);

  useEffect(() => {
    if (!active) media.pause();
  }, [active, media]);

  const reportPlaying = useEffectEvent(() => stage?.reportVideoPlaying(false));
  useEffect(() => () => reportPlaying(), []);

  const lockOverlay = stage?.setVideoOverlayLock;
  useEffect(() => {
    lockOverlay?.("player-gesture", dragging || !!inactive);
    return () => lockOverlay?.("player-gesture", false);
  }, [dragging, inactive, lockOverlay]);

  function dismissHint() {
    setHint(false);
    markDoubleTapHintSeen();
  }
  useEffect(() => {
    if (!playing || !isTouchCapableDevice() || hasSeenDoubleTapHint()) return;
    const show = setTimeout(() => setHint(true), 400);
    const hide = setTimeout(() => { setHint(false); markDoubleTapHintSeen(); }, 4400);
    return () => { clearTimeout(show); clearTimeout(hide); setHint(false); };
  }, [playing]);

  function seek(time: number) {
    if (!duration) return;
    const target = clamp(time, duration);
    state.dismissEnd();
    clock.update(target);
    media.seek(target);
    wake();
  }
  function playPause() {
    if (playing) media.pause();
    else {
      if (ended || (duration && clock.read() >= duration)) seek(0);
      media.play();
    }
  }
  function changeRate(value: number) {
    media.setRate(value);
    state.setRate(value);
    saveNumber(state.keys.speed, value);
  }
  function unmute() {
    state.setAutoMuted(false);
    media.setMuted(false);
  }
  function toggleFullscreen() {
    if (stage) { void stage.toggleFullscreen(); return; }
    if (fullscreen) { void document.exitFullscreen().catch(() => {}); return; }
    const element = root.current;
    if (element?.requestFullscreen && document.fullscreenEnabled !== false) {
      void element.requestFullscreen().catch(() => {});
      return;
    }
    // iPhone Safari only allows the media element itself to go full screen.
    (video?.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
  }
  async function showTranscript() {
    close();
    media.pause();
    if (managed) await stage?.exitFullscreen({ restoreFocus: false });
    else if (fullscreen) await document.exitFullscreen().catch(() => {});
    const disclosure = document.getElementById("transcript");
    if (disclosure instanceof HTMLDetailsElement) disclosure.open = true;
    disclosure?.querySelector("summary")?.focus();
    disclosure?.scrollIntoView({ block: "start" });
  }
  function toggleCaptions() {
    if (captions?.options.length) captions.select(captions.selected === -1 ? captions.options[0].index : -1);
    else if (hasTranscript) void showTranscript();
  }
  function navigate(href: string) {
    if (!isSafeLessonHref(href)) return;
    close();
    media.pause();
    requestNextLessonVideoAutoplay();
    router.push(href);
  }
  function advance() {
    media.pause();
    state.dismissEnd();
    if (stage) stage.skipVideoToNextStage();
    else if (practiceHref) {
      const practice = document.getElementById(practiceHref.slice(1));
      practice?.focus();
      practice?.scrollIntoView({ block: "start" });
    } else if (next) navigate(next);
  }

  const gestures = useGestures(state, media, blocked, delta => seek(clock.read() + delta), touch => {
    if (touch && playing) {
      if (managed) stage?.toggleVideoOverlay();
      else if (hidden) wake();
      else setHidden(true);
    } else playPause();
  }, dismissHint, fullscreen);

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (!active || inactive || error || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
    const target = event.target;
    if (isEditableKeyboardTarget(target) || !(target instanceof HTMLElement)) return;
    if (!root.current?.contains(target) && !(stage && target === document.body)) return;
    if (menu || locked || (event.key === " " && isInteractiveControlTarget(target))) return;
    if (event.shiftKey && /^[np]$/i.test(event.key)) {
      if (!stage) {
        const href = event.key.toLowerCase() === "n" ? nextLessonHref : previousLessonHref;
        if (href) navigate(href);
      }
      return;
    }
    const command = shortcut(event.key);
    // The course room owns F (it decides between stage and native full screen).
    if (!command || (command.action === "fullscreen" && stage)) return;
    if (showEnd && !["play", "seek", "jump"].includes(command.action)) return;
    if (command.action === "seek" && event.key.startsWith("Arrow") &&
      target.closest('[role="tab"], [role="slider"], input[type="range"]')) return;
    event.preventDefault();
    wake();
    stage?.wakeVideoOverlay();
    switch (command.action) {
      case "play": playPause(); break;
      case "seek": seek(clock.read() + command.seconds); break;
      case "jump": seek(duration * command.fraction); break;
      case "volume": media.setVolume(clamp((muted ? 0 : volume) + command.delta)); break;
      case "mute": if (muted) unmute(); else media.setMuted(true); break;
      case "captions": toggleCaptions(); break;
      case "speed": changeRate(stepSpeed(rate, command.direction)); break;
      case "fullscreen": toggleFullscreen(); break;
      case "help": open("help", root.current); break;
      case "note": window.dispatchEvent(new CustomEvent("anei:add-note-shortcut")); break;
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKey(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const skipLabel = t("Passer la vidéo", "تجاوز الفيديو", "Skip video");
  const nextLabel = t("Leçon suivante", "الدرس التالي", "Next lesson");
  const sound = muted ? t("Activer le son", "تشغيل الصوت", "Unmute") : t("Couper le son", "كتم الصوت", "Mute");
  const fullLabel = fullscreen ? t("Quitter le plein écran", "الخروج من ملء الشاشة", "Exit full screen") :
    t("Plein écran", "ملء الشاشة", "Full screen");
  const fitLabel = fill ? t("Ajuster", "احتواء", "Fit") : t("Remplir", "ملء", "Fill");
  const brightness = t("Luminosité", "السطوع", "Brightness");
  const nextTitle = stage?.nextStageAfterVideo === "recall" ? t("Cartes", "البطاقات", "Flashcards") :
    stage?.nextStageAfterVideo === "quiz" ? t("Quiz", "الاختبار", "Quiz") :
    nextLessonTitle || (nextLessonHref ? nextLabel : t("Évaluation finale", "التقييم النهائي", "Final assessment"));
  const showAudio = Boolean(captions?.options.length || audio?.options.length || hasTranscript);
  // Like the timeline marks, the chapter list needs the media duration (client only).
  const showChapters = duration > 0 && marks.some(mark => !mark.checkpoint);
  const holding = gestures.feedback === "hold";
  // Up-next toast in the last 10 s (while playing, or always when the next step
  // is another stage of this lesson); its countdown auto-advances unless cancelled.
  const showPreview = active && !blocked && !state.dismissed && near && canAdvance &&
    (playing || Boolean(stage?.nextStageAfterVideo));
  const volumeLabel = t("Volume", "الصوت", "Volume");
  const lessonModules = episodeModules({
    modules, lessonId, title, completed, courseTitle, fallbackTitle: titles.episodes, nextLessonHref, nextLessonTitle,
  });
  const showChrome = !locked && !inactive && !showEnd && !error && !intro && !handoff;
  const doneBadge = completed && !managed ? <span className={styles.done}>
    <CheckCircle2 size={14} aria-hidden />{t("Leçon terminée", "تم إكمال الدرس", "Completed")}
  </span> : null;

  // The player keeps a physical LTR layout in every locale (timeline, ±10 s
  // sides, gestures); text inside it still follows its own direction.
  const textDir = locale === "ar" ? "rtl" : "ltr";
  // bidi-ok: fast-forward points the way the (always LTR) timeline runs.
  const fastIcon = <ChevronsRight size={18} aria-hidden />;
  return <div ref={root} tabIndex={0} role="group" aria-label={title} lang={locale}
    dir="ltr"
    className={`lesson-video-stage ${styles.frame}`}
    data-fill={fullscreen && fill} data-full={fullscreen} data-locked={locked} data-size={size}
    data-handoff={handoff} data-controls={invisible || !showChrome ? "hidden" : "visible"}
    onMouseMove={wake} onPointerDown={event => {
      if (locked) event.stopPropagation();
      else wake();
    }}
    onFocus={event => { if (event.target.matches(":focus-visible")) { setFocused(true); wake(); stage?.wakeVideoOverlay(); } }}
    onBlur={() => setFocused(false)}
  >
    <div className={styles.surface} {...gestures.bindings} inert={locked}>
      {children}
    </div>
    <div className={styles.dim} style={{ opacity: (1 - gestures.brightness) * 0.85 }} />
    <PlayerDoubleTapRipple ripple={gestures.ripple} />
    {locked && <Unlock dir={textDir} label={t("Maintenir pour déverrouiller", "اضغط مطوّلاً لإلغاء القفل", "Hold to unlock")}
      unlock={() => { setLocked(false); wake(); stage?.wakeVideoOverlay(); }} />}
    {holding && <span className={styles.fast} role="status" dir="ltr">2× {fastIcon}</span>}
    {gestures.feedback === "volume" && <span className={styles.volume} role="status" dir="ltr">
      <Volume2 size={18} aria-hidden />{Math.round((muted ? 0 : volume) * 100)}%
    </span>}
    {state.autoMuted && muted && !locked && !error && <button type="button" className={styles.sound}
      data-testid="video-tap-for-sound" onClick={unmute} dir={textDir}>
      <VolumeX size={18} aria-hidden />{t("Activer le son", "تشغيل الصوت", "Tap for sound")}
    </button>}
    {showChrome && <>
      <div className={styles.chrome} data-hidden={invisible || holding}
        onFocus={() => { wake(); stage?.wakeVideoOverlay(); }}>
        <div className={styles.top} data-managed={managed}>
          {!managed && <div className={styles.title} dir={textDir}>
            {resumed !== null ? <div className={`lesson-resume-pill ${styles.resume}`} data-testid="video-resume-pill" role="status">
              <span>{t("Reprise à", "استئناف من", "Resumed at")} <bdi dir="ltr">{formatTime(resumed)}</bdi></span>
              <button type="button" onClick={() => { seek(0); media.play(); }}>
                {t("Depuis le début", "من البداية", "From the start")}
              </button>
            </div> : <>{courseTitle && <small dir="auto">{courseTitle}</small>}<strong dir="auto">{title}</strong>{doneBadge}</>}
          </div>}
          {!managed && canSkip && <button type="button" data-player-skip-video aria-label={skipLabel} title={skipLabel}
            onClick={() => { onSkipVideo?.(); advance(); }}><SkipForward size={18} /><span>{skipLabel}</span></button>}
          {pip && <button type="button" title={t("Image dans l’image", "صورة داخل صورة", "Picture in picture")}
            aria-label={t("Image dans l’image", "صورة داخل صورة", "Picture in picture")}
            onClick={async () => {
              setPipError(false);
              try {
                if (document.pictureInPictureElement) await document.exitPictureInPicture();
                else await video?.current?.requestPictureInPicture();
              } catch { setPipError(true); }
            }}><PictureInPicture2 size={20} /></button>}
          <button type="button" title={t("Verrouiller les commandes", "قفل عناصر التحكم", "Lock controls")}
            aria-label={t("Verrouiller les commandes", "قفل عناصر التحكم", "Lock controls")}
            onClick={() => { dismissHint(); close(); setLocked(true); }}><LockKeyhole size={18} /></button>
        </div>
        <div className={styles.center} data-testid="fs-center-controls" dir="ltr">
          <button type="button" data-player-seek-back onClick={() => seek(clock.read() - 10)}
            aria-label={t("Reculer de 10 secondes", "الرجوع 10 ثوانٍ", "Rewind 10 seconds")}><RotateCcw /><b>10</b></button>
          <button type="button" className={styles.play} onClick={playPause}
            aria-label={playing ? t("Pause", "إيقاف مؤقت", "Pause") : t("Lire la vidéo", "تشغيل الفيديو", "Play video")}>
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </button>
          <button type="button" data-player-seek-forward onClick={() => seek(clock.read() + 10)}
            aria-label={t("Avancer de 10 secondes", "التقديم 10 ثوانٍ", "Forward 10 seconds")}><RotateCw /><b>10</b></button>
        </div>
        <div className={`lesson-video-hud ${styles.bottom}`}>
          <Timeline clock={clock} duration={duration} marks={marks} seek={seek} onDrag={setDragging}
            label={t("Barre de progression", "شريط التقدم", "Progress bar")} />
          <div className={styles.actions}>
            <button type="button" aria-label={sound} title={sound}
              onClick={() => { if (muted) unmute(); else media.setMuted(true); }}>{muted || !volume ? <VolumeX /> : <Volume2 />}</button>
            <input type="range" aria-label={volumeLabel} className={styles.volumeSlider} dir="ltr"
              min={0} max={1} step={0.05} value={muted ? 0 : volume}
              onChange={event => { state.setAutoMuted(false); media.setVolume(Number(event.target.value)); }} />
            <span className={styles.spacer} />
            <button type="button" data-player-settings-toggle aria-label={titles.settings} title={titles.settings}
              aria-haspopup="dialog" aria-expanded={menu?.panel === "settings"} onClick={e => open("settings", e.currentTarget)}>
              <Gauge /><bdi>{rate}×</bdi>
            </button>
            {fullscreen && video && <button type="button" onClick={() => setFill(!fill)} aria-label={fitLabel} title={fitLabel}
              aria-pressed={fill}>
              {fill ? <Scan /> : <Expand />}<span>{fitLabel}</span>
            </button>}
            {lessonModules && <button type="button" aria-label={titles.episodes} title={titles.episodes}
              aria-haspopup="dialog" aria-expanded={menu?.panel === "episodes"}
              onClick={e => open("episodes", e.currentTarget)}><ListVideo /><span>{titles.episodes}</span></button>}
            {showChapters && <button type="button" aria-label={titles.chapters} title={titles.chapters}
              aria-haspopup="dialog" aria-expanded={menu?.panel === "chapters"}
              onClick={e => open("chapters", e.currentTarget)}><ListOrdered /></button>}
            {showAudio && <button type="button" data-player-captions-toggle aria-label={titles.audio} title={titles.audio}
              aria-haspopup="dialog" aria-expanded={menu?.panel === "audio"}
              onClick={e => open("audio", e.currentTarget)}><Subtitles /><span>{titles.audio}</span></button>}
            {quality && quality.options.length > 1 && <button type="button" aria-label={titles.quality} title={titles.quality}
              aria-haspopup="dialog" aria-expanded={menu?.panel === "quality"}
              onClick={e => open("quality", e.currentTarget)}><Settings2 /><span>{titles.quality}</span></button>}
            {nextLessonHref && <button type="button" aria-label={nextLabel} title={nextLessonTitle || nextLabel}
              onClick={() => navigate(nextLessonHref)}><SkipForward /><span>{nextLabel}</span></button>}
            <button type="button" data-player-fullscreen-toggle onClick={toggleFullscreen} aria-label={fullLabel} title={fullLabel}>
              {fullscreen ? <Minimize /> : <Maximize />}
            </button>
          </div>
        </div>
      </div>
      {(gestures.feedback === "brightness" || (fullscreen && !invisible && !holding)) &&
        <label className={styles.brightness} data-active={gestures.feedback === "brightness"}>
          <Sun size={16} aria-hidden /><input type="range" min={0.15} max={1} step={0.01} aria-label={brightness} dir="ltr"
            value={gestures.brightness} onChange={e => gestures.setBrightness(Number(e.target.value))} />
        </label>}
      {hint && playing && !invisible && !gestures.feedback && !menu && <div className={styles.hint} data-testid="video-doubletap-hint" data-raised={showPreview || undefined} role="status" dir={textDir}>
        {t("Deux appuis de chaque côté pour avancer ou reculer de 10 s", "انقر مرتين على أحد الجانبين للتقديم أو الرجوع 10 ثوانٍ", "Double-tap either side to seek 10 s")}
        <button type="button" data-testid="video-doubletap-hint-dismiss" onClick={dismissHint}
          aria-label={t("Fermer", "إغلاق", "Close")}><X size={16} /></button>
      </div>}
      {pipError && <button className={styles.hint} type="button" onClick={() => setPipError(false)}>
        {t("Image dans l’image indisponible", "تعذّر تشغيل صورة داخل صورة", "Picture in picture unavailable")}<X size={16} aria-hidden />
      </button>}
      {menu && <PlayerPanel {...menu} locale={locale} close={close} rate={rate} changeRate={changeRate}
        help={() => open("help", menu.trigger)} captions={captions} audio={audio} quality={quality} toggleCaptions={toggleCaptions}
        size={size} changeSize={n => { setSize(n); onSizeChange?.(n); }} modules={lessonModules} lessonId={lessonId}
        navigate={navigate} marks={marks} seek={seek} transcript={hasTranscript ? showTranscript : undefined} />}
    </>}
    {!showChrome && inactive && doneBadge && <div className={styles.doneFloat} dir={textDir}>{doneBadge}</div>}
    {state.buffering && !error && <BufferIndicator locale={locale} />}
    {error && <div className={styles.error} role="alert" dir={textDir}>
      {t("Lecture impossible pour le moment.", "تعذّر تشغيل الفيديو حاليًا.", "Video unavailable.")}
      <button type="button" onClick={media.retry}><RotateCcw size={18} aria-hidden />{t("Réessayer", "أعد المحاولة", "Retry")}</button>
    </div>}
    <VideoEndOverlay locale={locale} mode={showEnd ? "ended" : showPreview ? "up-next" : null}
      upNextTitle={nextTitle} completed={completed} interactionTick={stage?.videoInteractionTick}
      durationMinutes={!stage?.nextStageAfterVideo ? stage?.nextLessonDurationMinutes : undefined}
      thumbnailUrl={!stage?.nextStageAfterVideo ? stage?.nextLessonThumbnail : undefined}
      countdownDisabled={showEnd || state.cancelled || saveError || (!stage?.nextStageAfterVideo && completed === false)}
      onCountdownCancelled={() => state.setCancelled(true)}
      onContinue={advance} onReplay={() => { seek(0); media.play(); }}
      onCancel={() => {
        state.setCancelled(true);
        if (showEnd) state.dismissEnd();
        else state.setDismissed(true);
      }} />
  </div>;
}
