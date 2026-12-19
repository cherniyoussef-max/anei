import { useEffect } from "react";
import { Check, Keyboard, LockKeyhole, Play } from "lucide-react";
import type { Locale } from "@/types";
import { PlayerSettingsMenu } from "../PlayerSettingsMenu";
import { useAutoplayNextPreference } from "../useLessonVideoControls";
import { episodeState, formatTime, speeds } from "./playback";
import type { PlayerOptions, Selection } from "./usePlayback";
import type { Mark } from "./Timeline";
import styles from "./player.module.css";

export type Panel = "settings" | "audio" | "quality" | "episodes" | "chapters" | "help";
export const translate = (locale: Locale) => (fr: string, ar: string, en: string) =>
  locale === "ar" ? ar : locale === "en" ? en : fr;

export function panelTitles(locale: Locale) {
  const t = translate(locale);
  return {
    settings: t("Paramètres du lecteur", "إعدادات المشغّل", "Player settings"),
    audio: t("Audio et sous-titres", "الصوت والترجمة", "Audio and captions"),
    quality: t("Qualité", "الجودة", "Quality"),
    episodes: t("Leçons", "الدروس", "Lessons"),
    chapters: t("Chapitres", "الفصول", "Chapters"),
    help: t("Raccourcis clavier", "اختصارات لوحة المفاتيح", "Keyboard shortcuts"),
  };
}

function Choices({ selection, off }: { selection: Selection; off?: string }) {
  const options = off ? [{ index: -1, label: off }, ...selection.options] : selection.options;
  return options.map(({ index, label }) => <button key={index} type="button" className={styles.row}
    aria-pressed={selection.selected === index} onClick={() => selection.select(index)}>
    <bdi>{label}</bdi>{index === selection.selected && <Check size={18} aria-hidden />}
  </button>);
}

export function PlayerPanel({ panel, locale, trigger, close, help, rate, changeRate, captions, audio, quality, size,
  changeSize, transcript, modules, lessonId, navigate, marks, seek, toggleCaptions }: PlayerOptions & {
  panel: Panel; locale: Locale; trigger: HTMLElement | null; close: () => void; help: () => void;
  rate: number; changeRate: (rate: number) => void; captions?: Selection; audio?: Selection; quality?: Selection;
  size: number; changeSize: (n: number) => void; transcript?: () => void;
  lessonId: string; navigate: (href: string) => void; marks: Mark[]; seek: (time: number) => void;
  toggleCaptions: () => void;
}) {
  const [autoplay, setAutoplay] = useAutoplayNextPreference();
  useEffect(() => {
    if (panel !== "episodes") return;
    const frame = requestAnimationFrame(() => document
      .querySelector('[data-player-settings-sheet] [aria-current="true"]')?.scrollIntoView({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [panel]);
  const t = translate(locale);
  const titles = panelTitles(locale);
  const cc = t("Sous-titres", "الترجمة النصية", "Captions");
  const speed = t("Vitesse de lecture", "سرعة التشغيل", "Playback speed");
  const shortcuts = [
    [t("Espace / K", "مسافة / K", "Space / K"), t("Lecture ou pause", "تشغيل أو إيقاف مؤقت", "Play or pause")],
    ["J / L", t("Reculer ou avancer de 10 s", "رجوع أو تقديم 10 ثوانٍ", "Seek 10 s")],
    ["← / →", t("Reculer ou avancer de 5 s", "رجوع أو تقديم 5 ثوانٍ", "Seek 5 s")],
    ["↑ / ↓", t("Volume", "الصوت", "Volume")],
    ["M", t("Couper ou rétablir le son", "كتم الصوت أو تشغيله", "Mute or unmute")],
    ["F", t("Plein écran", "ملء الشاشة", "Full screen")],
    ["C", cc], ["< / >", speed], ["0 – 9", t("Aller à 0 – 90 %", "الانتقال إلى ٠ – ٩٠٪", "Jump to 0 – 90%")],
    ["N", t("Ajouter une note", "إضافة ملاحظة", "Add note")],
    ["Shift + N", t("Étape suivante", "الخطوة التالية", "Next step")], ["?", titles.help],
  ];
  return <PlayerSettingsMenu key={panel} title={titles[panel]} locale={locale} trigger={trigger} onClose={close}>
    {panel === "settings" && <>
      <strong>{speed}</strong>
      <div className={styles.grid} role="group" aria-label={speed} dir="ltr">
        {speeds.map(value => <button type="button" className="lesson-player-speed-chip" key={value}
          onClick={() => changeRate(value)} aria-pressed={rate === value}>{value}×</button>)}
      </div>
      {!!captions?.options.length && <button type="button" className={styles.row} role="switch"
        data-settings-captions-toggle aria-checked={captions.selected !== -1} onClick={toggleCaptions}>
        {cc}<span className={styles.switch} />
      </button>}
      <button type="button" className={styles.row} role="switch" data-settings-autoplay-toggle
        aria-checked={autoplay} onClick={() => setAutoplay(!autoplay)}>
        {t("Enchaînement automatique", "الانتقال التلقائي", "Autoplay next")}<span className={styles.switch} />
      </button>
      <button type="button" className={styles.row} onClick={help}>{titles.help}<Keyboard size={18} aria-hidden /></button>
    </>}
    {panel === "help" && shortcuts.map(([key, label]) => <div key={key} className={styles.row}>
      <span>{label}</span><kbd dir="ltr">{key}</kbd>
    </div>)}
    {panel === "quality" && quality && <Choices selection={quality} off={t("Auto", "تلقائية", "Auto")} />}
    {panel === "audio" && <>
      {!!audio?.options.length && <><strong>{t("Audio", "الصوت", "Audio")}</strong><Choices selection={audio} /></>}
      {!!captions?.options.length && <>
        <strong>{cc}</strong>
        <Choices selection={captions} off={t("Désactivés", "إيقاف", "Off")} />
        <strong>{t("Taille du texte", "حجم النص", "Text size")}</strong>
        <div className={styles.grid} dir="ltr">
          {["S", "M", "L"].map((label, i) => <button type="button" key={label}
            aria-pressed={size === i} onClick={() => changeSize(i)}>{label}</button>)}
        </div>
      </>}
      {transcript && <button type="button" className={styles.row} onClick={transcript}>
        {t("Transcription", "النص المزامن", "Transcript")}
      </button>}
    </>}
    {panel === "chapters" && <div data-player-chapters-menu>
      {marks.filter(mark => !mark.checkpoint).map((mark, index) => <button type="button" key={mark.id}
        className={styles.row} onClick={() => { seek(mark.time); close(); }}>
        <span>{index + 1}. {mark.title}</span><time dir="ltr">{formatTime(mark.time)}</time>
      </button>)}
    </div>}
    {panel === "episodes" && modules?.map((module, index) => <section key={index} aria-label={module.title}>
      <h3 dir="auto">{module.title}</h3>
      {module.lessons.map(lesson => {
        const { current, locked, playable } = episodeState(lesson, lessonId);
        const status = current ? t("En cours", "قيد المشاهدة", "Now playing") :
          locked ? t("Verrouillée", "مغلق", "Locked") : lesson.completed ? t("Terminée", "مكتمل", "Completed") : "";
        return <button key={lesson.id} type="button" className={`${styles.row} ${styles.episode}`}
          disabled={!playable} aria-current={current ? "true" : undefined} data-completed={lesson.completed || undefined}
          onClick={() => { if (playable && lesson.href) navigate(lesson.href); }}>
          <span className={styles.episodeIcon} aria-hidden>
            {current ? <Play size={14} fill="currentColor" /> : locked ? <LockKeyhole size={15} /> :
              lesson.completed ? <Check size={16} /> : null}
          </span>
          <span className={styles.episodeTitle} dir="auto">{lesson.title}</span>
          {status && <span className="sr-only">{status}</span>}
        </button>;
      })}
    </section>)}
  </PlayerSettingsMenu>;
}
