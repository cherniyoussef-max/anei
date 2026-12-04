import { db } from "@/server/db";
import {
  user,
  teacherClassrooms,
  teacherClassroomStudents,
  teacherEvaluations,
  partnerEstablishments,
  establishmentEventRegistrations,
  establishmentServiceRequests,
  serviceRequestMessages,
  specialistClassroomTips,
  newsPosts,
} from "@/server/db/schema";
import { and, eq, desc, asc, inArray, isNull, or } from "drizzle-orm";
import {
  computeRecommendedAdaptations,
  DifficultyKey,
} from "@/lib/inclusive-taxonomy";

export interface DemoStudentInit {
  displayName: string;
  difficulties: DifficultyKey[];
  personalNote?: string;
}

type ServiceMessage = typeof serviceRequestMessages.$inferSelect;

const DEFAULT_DEMO_STUDENTS: DemoStudentInit[] = [
  { displayName: "Amine B.", difficulties: ["dys"], personalNote: "Préfère quand les consignes sont lues à voix haute." },
  { displayName: "Salma K.", difficulties: ["tdah", "comp"], personalNote: "Prévoir des étapes découpées et un minuteur visuel." },
  { displayName: "Youssef M.", difficulties: ["vis"], personalNote: "Contraste élevé nécessaire et placement au premier rang." },
  { displayName: "Ines T.", difficulties: ["tsa"], personalNote: "Avertir avant chaque transition, consignes très explicites." },
  { displayName: "Rayan H.", difficulties: ["aud"], personalNote: "Consignes écrites et schémas au tableau." },
  { displayName: "Nour A.", difficulties: [], personalNote: "" },
];

/**
 * Ensures a teacher has a default classroom and returns it with its students.
 */
export async function getOrCreateTeacherClassroom(teacherUserId: string) {
  let [classroom] = await db
    .select()
    .from(teacherClassrooms)
    .where(eq(teacherClassrooms.teacherUserId, teacherUserId))
    .limit(1)
    .catch(() => [null]);

  if (!classroom) {
    // Verify user exists in database before inserting to prevent FK constraint failures
    const [existingUser] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, teacherUserId))
      .limit(1)
      .catch(() => [null]);

    if (existingUser) {
      try {
        const [created] = await db
          .insert(teacherClassrooms)
          .values({
            teacherUserId,
            className: "Ma classe inclusive (4ème)",
            palettePreset: "Classique",
          })
          .returning();
        classroom = created;

        // Seed initial students
        for (const s of DEFAULT_DEMO_STUDENTS) {
          const adaptations = computeRecommendedAdaptations(s.difficulties);
          await db.insert(teacherClassroomStudents).values({
            classroomId: classroom.id,
            teacherUserId,
            displayName: s.displayName,
            difficulties: s.difficulties,
            adaptations,
            personalNote: s.personalNote || "",
            downloadStatus: "A_TELECHARGER",
          });
        }
      } catch (insertErr) {
        console.warn("[getOrCreateTeacherClassroom] Could not persist new classroom:", insertErr);
      }
    }
  }

  const now = new Date();
  const safeClassroom = classroom || {
    id: `demo-classroom-${teacherUserId ? teacherUserId.slice(0, 8) : "default"}`,
    teacherUserId: teacherUserId || "demo-teacher",
    className: "Ma classe inclusive (4ème)",
    palettePreset: "Classique",
    customColorsJson: null,
    createdAt: now,
    updatedAt: now,
  };

  let students = classroom
    ? await db
        .select()
        .from(teacherClassroomStudents)
        .where(eq(teacherClassroomStudents.classroomId, classroom.id))
        .orderBy(asc(teacherClassroomStudents.createdAt))
        .catch(() => [])
    : [];

  if (students.length === 0) {
    students = DEFAULT_DEMO_STUDENTS.map((s, idx) => ({
      id: `demo-student-${idx}`,
      classroomId: safeClassroom.id,
      teacherUserId: safeClassroom.teacherUserId,
      displayName: s.displayName,
      difficulties: s.difficulties,
      adaptations: computeRecommendedAdaptations(s.difficulties),
      personalNote: s.personalNote || "",
      downloadStatus: "A_TELECHARGER",
      createdAt: now,
      updatedAt: now,
    }));
  }

  const tips = await db
    .select()
    .from(specialistClassroomTips)
    .where(eq(specialistClassroomTips.isPublished, true))
    .orderBy(desc(specialistClassroomTips.createdAt))
    .catch(() => []);

  let evaluation: typeof teacherEvaluations.$inferSelect | null = null;
  if (classroom) {
    const evalRows = await db
      .select()
      .from(teacherEvaluations)
      .where(eq(teacherEvaluations.classroomId, classroom.id))
      .orderBy(desc(teacherEvaluations.updatedAt))
      .limit(1)
      .catch(() => []);
    evaluation = evalRows[0] || null;

    if (!evaluation) {
      try {
        const [created] = await db
          .insert(teacherEvaluations)
          .values({
            classroomId: classroom.id,
            teacherUserId,
            title: "Évaluation de français : lecture et compréhension",
            durationMinutes: 45,
            questionsJson: [
              {
                full: "Lis attentivement le texte, puis relève trois verbes conjugués au passé composé dans les deux premiers paragraphes.",
                simple: "Lis le texte. Trouve 3 verbes au passé composé.",
                icon: "1",
              },
              {
                full: "Explique avec tes propres mots pourquoi le personnage principal décide de quitter son village à l'aube.",
                simple: "Pourquoi le personnage quitte-t-il son village ? Écris 1 phrase simple.",
                icon: "2",
              },
              {
                full: "Recopie la phrase correcte parmi les propositions suivantes et justifie ton choix grammatical.",
                simple: "Choisis la phrase correcte. Entoure ton choix.",
                icon: "3",
              },
              {
                full: "Rédige un court paragraphe de cinq lignes décrivant ton lieu préféré en utilisant au moins deux adjectifs qualificatifs.",
                simple: "Décris ton lieu préféré. Écris 3 phrases courtes.",
                icon: "4",
              },
            ],
          })
          .returning();
        evaluation = created;
      } catch (evalErr) {
        console.warn("[getOrCreateTeacherClassroom] Could not insert default evaluation:", evalErr);
      }
    }
  }

  if (!evaluation) {
    evaluation = {
      id: `demo-eval-${safeClassroom.id}`,
      classroomId: safeClassroom.id,
      teacherUserId: safeClassroom.teacherUserId,
      title: "Évaluation de français : lecture et compréhension",
      durationMinutes: 45,
      questionsJson: [
        {
          full: "Lis attentivement le texte, puis relève trois verbes conjugués au passé composé dans les deux premiers paragraphes.",
          simple: "Lis le texte. Trouve 3 verbes au passé composé.",
          icon: "1",
        },
        {
          full: "Explique avec tes propres mots pourquoi le personnage principal décide de quitter son village à l'aube.",
          simple: "Pourquoi le personnage quitte-t-il son village ? Écris 1 phrase simple.",
          icon: "2",
        },
        {
          full: "Recopie la phrase correcte parmi les propositions suivantes et justifie ton choix grammatical.",
          simple: "Choisis la phrase correcte. Entoure ton choix.",
          icon: "3",
        },
        {
          full: "Rédige un court paragraphe de cinq lignes décrivant ton lieu préféré en utilisant au moins deux adjectifs qualificatifs.",
          simple: "Décris ton lieu préféré. Écris 3 phrases courtes.",
          icon: "4",
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
  }

  return {
    classroom: safeClassroom,
    students,
    tips,
    evaluation,
  };
}

/**
 * Ensures a partner establishment exists for this manager (or returns demo default)
 */
export async function getOrCreatePartnerEstablishment(managerUserId: string) {
  let [est] = await db
    .select()
    .from(partnerEstablishments)
    .where(eq(partnerEstablishments.managerUserId, managerUserId))
    .limit(1)
    .catch(() => [null]);

  const now = new Date();

  if (!est) {
    // Verify manager user exists before inserting to prevent FK constraint failures
    const [existingUser] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, managerUserId))
      .limit(1)
      .catch(() => [null]);

    if (existingUser) {
      try {
        const [created] = await db
          .insert(partnerEstablishments)
          .values({
            managerUserId,
            name: "Collège Ibn Khaldoun",
            level: "Collège",
            region: "Tunis",
            studentCount: 480,
            needsBreakdownJson: { dys: 12, tdah: 8, vis: 2, aud: 1, tsa: 5, comp: 14 },
            existingResourcesJson: ["salle"],
            constraintsJson: ["mat", "forme"],
            partnershipStage: 2,
          })
          .returning();
        est = created;

        // Seed initial requests with UNIQUE reference codes per establishment
        const codePrefix = est.id.slice(0, 4).toUpperCase();
        const r1 = await db
          .insert(establishmentServiceRequests)
          .values({
            referenceCode: `D-2026-${codePrefix}-014`,
            establishmentId: est.id,
            serviceType: "form",
            urgency: "Normale",
            concernedCount: 12,
            situationDescription: "Formation sur l'accueil des élèves avec TDAH en classe ordinaire.",
            stage: 2,
          })
          .returning()
          .catch(() => []);

        if (r1.length > 0) {
          await db.insert(serviceRequestMessages).values({
            requestId: r1[0].id,
            senderRole: "Académie",
            senderName: "Conseiller Académique",
            body: "Demande reçue. Un formateur spécialisé est en cours d'affectation pour votre établissement.",
          }).catch(() => null);
        }

        const r2 = await db
          .insert(establishmentServiceRequests)
          .values({
            referenceCode: `D-2026-${codePrefix}-011`,
            establishmentId: est.id,
            serviceType: "cons",
            urgency: "Urgente",
            concernedCount: 1,
            situationDescription: "Conseil personnalisé pour un élève de 6e qui refuse d'écrire.",
            stage: 3,
            scheduledRdvJson: { d: "14/10/2026", h: "10h", mo: "En ligne" },
          })
          .returning()
          .catch(() => []);

        if (r2.length > 0) {
          await db.insert(serviceRequestMessages).values([
            {
              requestId: r2[0].id,
              senderRole: "Académie",
              senderName: "Dr. Amel Bouazizi",
              body: "Rendez-vous proposé le 14/10 à 10h en visio-conférence.",
            },
            {
              requestId: r2[0].id,
              senderRole: "Établissement",
              senderName: "Direction Collège",
              body: "Parfait, nous confirmons la présence du professeur principal et de la coordinatrice.",
            },
          ]).catch(() => null);
        }

        const r3 = await db
          .insert(establishmentServiceRequests)
          .values({
            referenceCode: `D-2026-${codePrefix}-007`,
            establishmentId: est.id,
            serviceType: "mat",
            urgency: "Normale",
            concernedCount: 3,
            situationDescription: "Prêt de 3 loupes électroniques et d'un clavier adapté.",
            stage: 4,
          })
          .returning()
          .catch(() => []);

        if (r3.length > 0) {
          await db.insert(serviceRequestMessages).values({
            requestId: r3[0].id,
            senderRole: "Académie",
            senderName: "Pôle Matériel Adapté",
            body: "Matériel remis le 20/09. Merci de le retourner en fin d'année scolaire après inventaire.",
          }).catch(() => null);
        }
      } catch (insertErr) {
        console.warn("[getOrCreatePartnerEstablishment] Could not insert establishment:", insertErr);
      }
    }
  }

  const safeEstablishment = est || {
    id: `demo-establishment-${managerUserId ? managerUserId.slice(0, 8) : "default"}`,
    managerUserId: managerUserId || "demo-manager",
    name: "Collège Ibn Khaldoun",
    level: "Collège",
    region: "Tunis",
    studentCount: 480,
    needsBreakdownJson: { dys: 12, tdah: 8, vis: 2, aud: 1, tsa: 5, comp: 14 },
    existingResourcesJson: ["salle"],
    constraintsJson: ["mat", "forme"],
    partnershipStage: 2,
    conventionSignedAt: null,
    selfEvalAnswersJson: null,
    selfEvalScorePercent: null,
    createdAt: now,
    updatedAt: now,
  };

  // Fetch requests & messages
  let requests = est
    ? await db
        .select()
        .from(establishmentServiceRequests)
        .where(eq(establishmentServiceRequests.establishmentId, est.id))
        .orderBy(desc(establishmentServiceRequests.createdAt))
        .catch(() => [])
    : [];

  // Group messages by requestId
  const allMessages = est
    ? await db
        .select()
        .from(serviceRequestMessages)
        .orderBy(asc(serviceRequestMessages.createdAt))
        .catch(() => [])
    : [];

  const messagesByRequestId = allMessages.reduce<Record<string, ServiceMessage[]>>((acc, msg) => {
    if (!acc[msg.requestId]) acc[msg.requestId] = [];
    acc[msg.requestId].push(msg);
    return acc;
  }, {});

  const registrations = est
    ? await db
        .select({ eventId: establishmentEventRegistrations.eventId })
        .from(establishmentEventRegistrations)
        .where(eq(establishmentEventRegistrations.establishmentId, est.id))
        .catch(() => [])
    : [];

  const realNews = await db
    .select({
      id: newsPosts.id,
      slug: newsPosts.slug,
      title: newsPosts.titleFr,
      titleAr: newsPosts.titleAr,
      category: newsPosts.category,
      isFeatured: newsPosts.isFeatured,
      publishedAt: newsPosts.publishedAt,
      createdAt: newsPosts.createdAt,
    })
    .from(newsPosts)
    .where(eq(newsPosts.published, true))
    .orderBy(desc(newsPosts.isFeatured), desc(newsPosts.publishedAt), desc(newsPosts.createdAt))
    .limit(8)
    .catch(() => []);

  const fallbackEvents = [
    {
      id: "ev-autisme-2026",
      type: "Formation",
      title: "Accueillir un élève autiste en classe ordinaire",
      date: "20/10/2026 · En ligne",
    },
    {
      id: "ev-projets-2026",
      type: "Appel à projets",
      title: "Équipements pour salles de ressources et bibliothèques inclusives",
      date: "Date limite : 15/11/2026",
    },
    {
      id: "ev-journee-2026",
      type: "Événement",
      title: "Journée nationale de l'éducation inclusive",
      date: "03/12/2026 · Tunis",
    },
    {
      id: "ev-examens-2026",
      type: "Formation",
      title: "Aménager les évaluations et examens d'État",
      date: "05/11/2026 · Sur site établissement",
    },
  ];

  const newsItems = realNews.length > 0
    ? realNews.map((n) => ({
        id: n.id,
        type: n.category === "FORMATION" ? "Formation certifiante" : n.category || "Actualité",
        title: n.title,
        date: n.publishedAt ? new Date(n.publishedAt).toLocaleDateString("fr-FR") : "En ligne",
      }))
    : fallbackEvents;

  // If no requests were persisted, provide fallback demo requests
  if (requests.length === 0) {
    requests = [
      {
        id: "demo-req-1",
        referenceCode: "D-2026-DEMO-014",
        establishmentId: safeEstablishment.id,
        assignedSpecialistUserId: null,
        serviceType: "form",
        urgency: "Normale",
        concernedCount: 12,
        situationDescription: "Formation sur l'accueil des élèves avec TDAH en classe ordinaire.",
        stage: 2,
        scheduledRdvJson: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "demo-req-2",
        referenceCode: "D-2026-DEMO-011",
        establishmentId: safeEstablishment.id,
        assignedSpecialistUserId: null,
        serviceType: "cons",
        urgency: "Urgente",
        concernedCount: 1,
        situationDescription: "Conseil personnalisé pour un élève de 6e qui refuse d'écrire.",
        stage: 3,
        scheduledRdvJson: { d: "14/10/2026", h: "10h", mo: "En ligne" },
        createdAt: now,
        updatedAt: now,
      },
    ];
  }

  return {
    establishment: safeEstablishment,
    requests: requests.map((r) => ({
      ...r,
      messages: messagesByRequestId[r.id] || [],
    })),
    registeredEventIds: registrations.map((r) => r.eventId),
    newsItems,
  };
}

/**
 * Returns full workspace data for the Specialist view.
 */
export async function getSpecialistWorkspaceData(specialistUserId: string) {
  const requests = await db
    .select({
      id: establishmentServiceRequests.id,
      referenceCode: establishmentServiceRequests.referenceCode,
      establishmentId: establishmentServiceRequests.establishmentId,
      assignedSpecialistUserId: establishmentServiceRequests.assignedSpecialistUserId,
      serviceType: establishmentServiceRequests.serviceType,
      urgency: establishmentServiceRequests.urgency,
      concernedCount: establishmentServiceRequests.concernedCount,
      situationDescription: establishmentServiceRequests.situationDescription,
      stage: establishmentServiceRequests.stage,
      scheduledRdvJson: establishmentServiceRequests.scheduledRdvJson,
      createdAt: establishmentServiceRequests.createdAt,
      updatedAt: establishmentServiceRequests.updatedAt,
      establishmentName: partnerEstablishments.name,
      establishmentLevel: partnerEstablishments.level,
      establishmentRegion: partnerEstablishments.region,
    })
    .from(establishmentServiceRequests)
    .leftJoin(
      partnerEstablishments,
      eq(establishmentServiceRequests.establishmentId, partnerEstablishments.id)
    )
    .where(or(
      eq(establishmentServiceRequests.assignedSpecialistUserId, specialistUserId),
      and(isNull(establishmentServiceRequests.assignedSpecialistUserId), eq(establishmentServiceRequests.stage, 1)),
    ))
    .orderBy(desc(establishmentServiceRequests.createdAt))
    .limit(100)
    .catch(() => []);

  const assigned = requests.filter(request => request.assignedSpecialistUserId === specialistUserId);
  const [messages, establishments, tips] = await Promise.all([
    assigned.length ? db.select().from(serviceRequestMessages)
      .where(inArray(serviceRequestMessages.requestId, assigned.map(request => request.id)))
      .orderBy(asc(serviceRequestMessages.createdAt)) : [],
    assigned.length ? db.select().from(partnerEstablishments)
      .where(inArray(partnerEstablishments.id, assigned.map(request => request.establishmentId))) : [],
    db.select().from(specialistClassroomTips)
      .where(or(eq(specialistClassroomTips.isPublished, true), eq(specialistClassroomTips.authorSpecialistUserId, specialistUserId)))
      .orderBy(desc(specialistClassroomTips.createdAt)).limit(100),
  ]);
  const byRequest = new Map<string, ServiceMessage[]>();
  for (const message of messages) {
    const thread = byRequest.get(message.requestId) ?? [];
    thread.push(message);
    byRequest.set(message.requestId, thread);
  }
  return {
    establishments,
    requests: requests.map(request => {
      if (request.assignedSpecialistUserId === specialistUserId) return { ...request, messages: byRequest.get(request.id) ?? [] };
      return {
        ...request, establishmentId: "", establishmentName: null, establishmentLevel: null,
        establishmentRegion: null, situationDescription: "", scheduledRdvJson: null, messages: [],
      };
    }),
    tips,
  };
}
