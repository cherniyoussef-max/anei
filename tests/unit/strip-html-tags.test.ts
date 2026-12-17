import test from "node:test";
import assert from "node:assert/strict";
import { stripHtmlTags } from "@/lib/security/plain-text";
import { parseLessonTranscript } from "@/lib/lesson-transcript";
import { newsBodyText } from "@/lib/news-editorial";

test("stripHtmlTags removes nested and split tags that a single regex pass leaves behind", () => {
  for (const input of ["<<script>script>alert(1)<</script>/script>", "<scr<script>ipt>alert(1)</script>", "<img src=x onerror=alert(1)>"]) {
    const out = stripHtmlTags(input);
    assert.equal(/<\s*\/?\s*[a-z!]/i.test(out), false, `tag survived in ${JSON.stringify(out)} from ${JSON.stringify(input)}`);
    assert.equal(out.toLowerCase().includes("<script"), false);
  }
});

test("stripHtmlTags keeps plain text, comparisons, quotes and Arabic", () => {
  assert.equal(stripHtmlTags("a < b et c > d"), "a < b et c > d");
  assert.equal(stripHtmlTags("L'enfant dit \"bonjour\" & sourit"), "L'enfant dit \"bonjour\" & sourit");
  assert.equal(stripHtmlTags("<b>مرحبا</b> بكم"), "مرحبا بكم");
});

test("lesson transcripts drop cue markup, including nested tags", () => {
  const cues = parseLessonTranscript(
    "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Formatrice><<b>b>Bienvenue</b> dans le module\n",
  );
  assert.equal(cues.length, 1);
  assert.equal(cues[0].text.includes("<"), false);
  assert.match(cues[0].text, /Bienvenue dans le module/);
});

test("news bodies keep paragraph breaks and lose every tag", () => {
  const text = newsBodyText("<p>Premier <strong>paragraphe</strong></p><p><<script>script>x</script></p>");
  assert.equal(/<\s*\/?\s*[a-z!]/i.test(text), false);
  assert.match(text, /Premier paragraphe\n\n/);
});
