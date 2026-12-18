import { splitBidiRuns } from "@/lib/bidi";

export function BidiText({ text, rtl = false }: { text: string; rtl?: boolean }) {
  if (!rtl || !text) {
    return <>{text}</>;
  }

  const runs = splitBidiRuns(text);
  return (
    <>
      {runs.map((run, idx) =>
        run.dir === "ltr" ? (
          <bdi key={`${idx}-${run.text}`} dir="ltr">
            {run.text}
          </bdi>
        ) : (
          <span key={`${idx}-${run.text}`}>{run.text}</span>
        ),
      )}
    </>
  );
}
