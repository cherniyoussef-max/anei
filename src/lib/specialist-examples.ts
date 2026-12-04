import type { SpecialistCategoryKey } from "@/lib/specialist-categories";

type Example = {
  slug: string;
  category: SpecialistCategoryKey;
  governorate: { fr: string; ar: string };
  title: { fr: string; ar: string; en: string };
  description: { fr: string; ar: string; en: string };
  modes: ("IN_PERSON" | "ONLINE_VISIO")[];
};

export const SPECIALIST_EXAMPLES: Example[] = [
  {
    slug: "exemple-orthophonie",
    category: "ORTHOPHONISTE",
    governorate: { fr: "Tunis", ar: "تونس" },
    title: { fr: "Première rencontre en orthophonie", ar: "لقاء أول في تقويم النطق", en: "A first speech therapy appointment" },
    description: { fr: "Un exemple de premier échange autour de la communication à l’école, avec les observations de la famille et de l’équipe éducative.", ar: "مثال على لقاء أول حول التواصل في المدرسة، انطلاقًا من ملاحظات الأسرة والفريق التربوي.", en: "An example of a first conversation about communication at school, drawing on observations from the family and teaching team." },
    modes: ["IN_PERSON", "ONLINE_VISIO"],
  },
  {
    slug: "exemple-psychologie",
    category: "PSYCHOLOGUE",
    governorate: { fr: "Ariana", ar: "أريانة" },
    title: { fr: "Entretien de soutien psychologique", ar: "لقاء للدعم النفسي", en: "A psychological support appointment" },
    description: { fr: "Un exemple d’entretien pour décrire les difficultés rencontrées à l’école et préparer les questions à poser au spécialiste.", ar: "مثال على لقاء لعرض الصعوبات في المدرسة وتحضير الأسئلة التي ترغب الأسرة في طرحها على الأخصائي.", en: "An example appointment to discuss difficulties at school and prepare questions for the specialist." },
    modes: ["IN_PERSON", "ONLINE_VISIO"],
  },
  {
    slug: "exemple-psychomotricite",
    category: "PSYCHOMOTRICIEN",
    governorate: { fr: "Sousse", ar: "سوسة" },
    title: { fr: "Rencontre autour des gestes et du mouvement", ar: "لقاء حول الحركة والمهارات الحركية", en: "An appointment about movement skills" },
    description: { fr: "Un exemple de rendez-vous en cabinet pour présenter des situations concrètes, comme l’écriture ou les jeux en classe.", ar: "مثال على موعد حضوري لعرض مواقف مثل الكتابة أو المشاركة في الألعاب داخل القسم.", en: "An example in-person appointment to discuss everyday situations such as writing or games in class." },
    modes: ["IN_PERSON"],
  },
  {
    slug: "exemple-ergotherapie",
    category: "ERGOTHERAPEUTE",
    governorate: { fr: "Sfax", ar: "صفاقس" },
    title: { fr: "Échange sur l’autonomie en classe", ar: "لقاء حول الاستقلالية داخل القسم", en: "An appointment about classroom independence" },
    description: { fr: "Un exemple de consultation pour parler de l’utilisation du matériel scolaire et des aménagements déjà essayés.", ar: "مثال على استشارة للحديث عن استعمال الأدوات المدرسية والتعديلات التي جُرّبت سابقًا.", en: "An example consultation about using school materials and adaptations that have already been tried." },
    modes: ["IN_PERSON", "ONLINE_VISIO"],
  },
];

export function getSpecialistExample(slug: string) {
  return SPECIALIST_EXAMPLES.find((example) => example.slug === slug);
}
