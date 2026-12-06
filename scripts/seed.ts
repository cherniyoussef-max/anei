import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { auth } from "../src/server/auth";
import { db, pool } from "../src/server/db";
import { avsProfiles as avsSeed, courses as courseSeed, newsItems as newsSeed, resources as resourceSeed, webinars as webinarSeed } from "../src/lib/data";
import { account, avsBookingRequests, avsProfiles, certificates, courseModules, courses, enrollments, lessonProgress, lessons, newsPosts, notifications, orders, personaMembership, purchases, resources, user, userProfile, webinarRegistrations, webinars } from "../src/server/db/schema";

if (process.env.NODE_ENV === "production") {
  throw new Error("Refusing demo seed in production. Use scripts/create-super-admin.ts for initial privileged access.");
}
if (process.env.SEED_DEMO_DATA === "false") {
  throw new Error("SEED_DEMO_DATA=false; demo data generation is disabled.");
}

const tndToMillimes=(value:number)=>Math.round(value*1000);
const durationMinutes=(value:string)=>Math.round(Number.parseFloat(value.replace(",","."))*60);
const videoUrls=["/demo/inclusion-intro.mp4","/demo/avs-practice.mp4","/demo/classroom-tools.mp4"];

async function upsertUser(input:{name:string;email:string;password:string;role:"USER"|"ADMIN"|"SUPER_ADMIN";profileType:"learner"|"teacher"|"avs"|"parent"|"specialist"|"institution"}){
  let [existing]=await db.select().from(user).where(eq(user.email,input.email)).limit(1);
  if(!existing){
    await auth.api.signUpEmail({body:{name:input.name,email:input.email,password:input.password,locale:"fr",profileType:input.profileType}});
    [existing]=await db.select().from(user).where(eq(user.email,input.email)).limit(1);
  }
  if(!existing)throw new Error(`Could not create ${input.email}`);
  const [credentialAccount] = await db.select({ id: account.id }).from(account).where(and(eq(account.userId, existing.id), eq(account.providerId, "credential"))).limit(1);
  if (credentialAccount) {
    const context = await auth.$context;
    const passwordHash = await context.password.hash(input.password);
    await context.internalAdapter.updatePassword(existing.id, passwordHash);
  }
  const [updated]=await db.update(user).set({role:input.role,emailVerified:true,profileType:input.profileType,updatedAt:new Date()}).where(eq(user.id,existing.id)).returning();
  return updated;
}

async function main(){
  console.log("Seeding ANEI...");
  const admin=await upsertUser({name:"Admin ANEI",email:"admin@anei.local",password:"DemoAdmin!!2026",role:"SUPER_ADMIN",profileType:"institution"});
  const learner=await upsertUser({name:"Amal Mansouri",email:"learner@anei.local",password:"DemoLearner!2026",role:"USER",profileType:"learner"});
  const avsUser=await upsertUser({name:"Salma Karray",email:"avs@anei.local",password:"DemoAvs!2026Tunisie",role:"USER",profileType:"avs"});
  const parentUser=await upsertUser({name:"Sonia Ben Salem",email:"parent@anei.local",password:"DemoParent!!2026",role:"USER",profileType:"parent"});
  const profileNow = new Date();
  for (const profile of [
    { userId: admin.id, firstName: "Admin", lastName: "ANEI", phoneNumber: "+21620000001", requestedPersona: "ORGANIZATION" },
    { userId: learner.id, firstName: "Amal", lastName: "Mansouri", phoneNumber: "+21620000002", requestedPersona: "STUDENT" },
    { userId: avsUser.id, firstName: "Salma", lastName: "Karray", phoneNumber: "+21698123456", requestedPersona: "AVS" },
    { userId: parentUser.id, firstName: "Sonia", lastName: "Ben Salem", phoneNumber: "+21650111222", requestedPersona: "PARENT" },
  ] as const) {
    await db.insert(userProfile).values({
      ...profile,
      birthYear: 1990,
      country: "Tunisie",
      governorate: "Tunis",
      city: "Tunis",
      preferredLocale: "fr",
      educationLevel: "Formation professionnelle",
      institutionName: "ANEI",
      onboardingCompletedAt: profileNow,
      termsAcceptedAt: profileNow,
      privacyAcceptedAt: profileNow,
      updatedAt: profileNow,
    }).onConflictDoUpdate({ target: userProfile.userId, set: { onboardingCompletedAt: profileNow, updatedAt: profileNow } });
  }

  await db.insert(personaMembership).values({ userId: learner.id, persona: "STUDENT", status: "ACTIVE", isPrimary: true }).onConflictDoUpdate({ target: [personaMembership.userId, personaMembership.persona], set: { status: "ACTIVE", isPrimary: true } });
  await db.insert(personaMembership).values({ userId: avsUser.id, persona: "AVS", status: "ACTIVE", isPrimary: true }).onConflictDoUpdate({ target: [personaMembership.userId, personaMembership.persona], set: { status: "ACTIVE", isPrimary: true } });
  await db.insert(personaMembership).values({ userId: parentUser.id, persona: "PARENT", status: "ACTIVE", isPrimary: true }).onConflictDoUpdate({ target: [personaMembership.userId, personaMembership.persona], set: { status: "ACTIVE", isPrimary: true } });


  const courseRows=[];
  for(const [index,item] of courseSeed.slice(0, 2).entries()){
    const values={slug:item.slug,titleFr:item.title.fr,titleAr:item.title.ar,summaryFr:item.description.fr,summaryAr:item.description.ar,descriptionFr:`${item.description.fr} Ce parcours combine apports structurés, démonstrations vidéo, activités pratiques et ressources téléchargeables.`,descriptionAr:`${item.description.ar} يجمع هذا المسار بين محتوى منظم وفيديوهات تطبيقية وأنشطة وموارد.`,category:item.category,level:item.level,mode:item.mode,trainerName:item.trainer,durationMinutes:durationMinutes(item.duration),priceMillimes:tndToMillimes(item.price),startAt:new Date(`${item.startDate}T09:00:00+01:00`),published:true,featured:index<2,objectives:item.objectives};
    const [row]=await db.insert(courses).values(values).onConflictDoUpdate({target:courses.slug,set:{...values,updatedAt:new Date()}}).returning();courseRows.push(row);
    const moduleData=[
      {position:1,titleFr:"Fondations et observation",titleAr:"الأسس والملاحظة",descriptionFr:"Comprendre le contexte et observer avec méthode.",descriptionAr:"فهم السياق واعتماد ملاحظة منهجية."},
      {position:2,titleFr:"Pratique et coopération",titleAr:"الممارسة والتعاون",descriptionFr:"Adapter, évaluer et coordonner l’accompagnement.",descriptionAr:"تكييف الممارسة والتقييم وتنسيق المرافقة."},
    ];
    const moduleRows=[];
    for(const moduleItem of moduleData){const [moduleRow]=await db.insert(courseModules).values({courseId:row.id,...moduleItem}).onConflictDoUpdate({target:[courseModules.courseId,courseModules.position],set:moduleItem}).returning();moduleRows.push(moduleRow)}
    const lessonData=[
      {position:1,moduleId:moduleRows[0].id,titleFr:"Comprendre le cadre et les besoins",titleAr:"فهم الإطار والاحتياجات",descriptionFr:"Repères essentiels et vocabulaire partagé.",descriptionAr:"مفاهيم أساسية ولغة مشتركة.",durationSeconds:240,preview:true},
      {position:2,moduleId:moduleRows[0].id,titleFr:"Observer et décider",titleAr:"الملاحظة واتخاذ القرار",descriptionFr:"Méthodes d’observation et analyse de situations.",descriptionAr:"أساليب الملاحظة وتحليل الحالات.",durationSeconds:260,preview:false},
      {position:3,moduleId:moduleRows[1].id,titleFr:"Adapter la pratique",titleAr:"تكييف الممارسة",descriptionFr:"Outils directement réutilisables dans le contexte professionnel.",descriptionAr:"أدوات قابلة للاستخدام مباشرة في السياق المهني.",durationSeconds:300,preview:false},
      {position:4,moduleId:moduleRows[1].id,titleFr:"Évaluer et coopérer",titleAr:"التقييم والتعاون",descriptionFr:"Suivi de progression, communication et coordination.",descriptionAr:"متابعة التقدم والتواصل والتنسيق.",durationSeconds:220,preview:false},
    ];
    for(const lesson of lessonData){await db.insert(lessons).values({courseId:row.id,...lesson,videoUrl:videoUrls[(index+lesson.position-1)%videoUrls.length]}).onConflictDoUpdate({target:[lessons.courseId,lessons.position],set:{...lesson,videoUrl:videoUrls[(index+lesson.position-1)%videoUrls.length]}})}
  }

  const resourceRows=[];
  for(const [index,item] of resourceSeed.slice(0, 2).entries()){
    const slug=["guide-pratique-avs","grille-observation-classe","kit-ecole-inclusive","cooperation-famille-ecole"][index];
    const values={slug,titleFr:item.title.fr,titleAr:item.title.ar,descriptionFr:item.description.fr,descriptionAr:item.description.ar,audienceFr:item.audience.fr,audienceAr:item.audience.ar,type:item.type,priceMillimes:tndToMillimes(item.price),published:true};
    const [row]=await db.insert(resources).values(values).onConflictDoUpdate({target:resources.slug,set:values}).returning();resourceRows.push(row);
  }

  const webinarRows=[];
  for(const [index,item] of webinarSeed.entries()){
    const slug=["ecole-inclusive-action","fonctions-executives","cooperer-familles"][index];
    const values={slug,titleFr:item.title.fr,titleAr:item.title.ar,descriptionFr:item.description.fr,descriptionAr:item.description.ar,trainerName:item.trainer,startsAt:new Date(`${item.date}T${item.time}:00+01:00`),durationMinutes:75,meetingUrl:null,replayUrl:item.status==="replay"?"/demo/inclusion-intro.mp4":null,published:true};
    const [row]=await db.insert(webinars).values(values).onConflictDoUpdate({target:webinars.slug,set:values}).returning();webinarRows.push(row);
  }

  let salmaProfileId: string | null = null;
  for(const item of avsSeed){
    const slug = item.slug ?? item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const values = {
      displayName: item.name,
      slug,
      userId: item.name === "Salma Karray" ? avsUser.id : null,
      cityFr: item.city.fr,
      cityAr: item.city.ar,
      governorateFr: item.governorate?.fr ?? "Tunis",
      governorateAr: item.governorate?.ar ?? "تونس",
      specialtyFr: item.specialty.fr,
      specialtyAr: item.specialty.ar,
      availabilityFr: item.availability.fr,
      availabilityAr: item.availability.ar,
      interventionDomains: item.interventionDomains ?? ["Accompagnement scolaire général"],
      pedagogicalMethods: item.pedagogicalMethods ?? ["Guidance personnalisée"],
      schoolsCoveredFr: item.schoolsCovered?.fr ?? "Écoles primaires et collèges partenaires",
      schoolsCoveredAr: item.schoolsCovered?.ar ?? "المدارس الابتدائية والإعدادية الشريكة",
      hourlyRateMillimes: (item.hourlyRateTnd ?? 25) * 1000,
      experienceYears: item.experienceYears ?? 4,
      rating: 50,
      reviewCount: 0,
      phone: item.phone ?? "+216 71 000 000",
      email: item.email ?? "contact@anei.tn",
      addressFr: `${item.city.fr}, Tunisie`,
      addressAr: `${item.city.ar}، تونس`,
      bioFr: item.bio?.fr ?? "Professionnel certifié formé aux pratiques d’accompagnement inclusif.",
      bioAr: item.bio?.ar ?? "مختص مكوّن في ممارسات المرافقة الدامجة والتربية المختصة.",
      certified: item.certified,
      visible: true,
      updatedAt: new Date(),
    };
    const [found] = await db.select().from(avsProfiles).where(eq(avsProfiles.displayName, item.name)).limit(1);
    let profId: string;
    if (!found) {
      const [inserted] = await db.insert(avsProfiles).values(values).returning();
      profId = inserted.id;
    } else {
      const [updated] = await db.update(avsProfiles).set(values).where(eq(avsProfiles.id, found.id)).returning();
      profId = updated.id;
    }
    if (item.name === "Salma Karray") salmaProfileId = profId;
  }

  // Seed verified specialists in avsProfiles with directoryType = "SPECIALIST"
  const specialistSeed = [
    {
      displayName: "Dr. Amina Trabelsi",
      slug: "dr-amina-trabelsi",
      category: "orthophoniste",
      cityFr: "Tunis (El Menzah)",
      cityAr: "تونس (المنزه)",
      governorateFr: "Tunis",
      governorateAr: "تونس",
      specialtyFr: "Troubles du langage oral et écrit, bégaiement et dyslexie",
      specialtyAr: "اضطرابات اللغة الشفوية والكتابية، التأتأة وصعوبات القراءة (ديسلكسيا)",
      workplaceName: "Cabinet d'Orthophonie El Menzah",
      workplaceAddress: "Avenue Louis Braille, El Menzah 6, Tunis",
      universityDegree: "Master professionnel en Orthophonie — ISTMT Tunis",
      licenseOrOrderNumber: "ORD-TN-2022-014",
      inPersonPriceMillimes: 50000,
      onlineVisioPriceMillimes: 45000,
      consultationDurationMinutes: 45,
      phone: "+216 71 840 200",
      email: "contact@anei.tn",
      availabilityFr: "Lundi au Vendredi · Sur rendez-vous",
      availabilityAr: "الإثنين إلى الجمعة · بموعد مسبق",
      bioFr: "Orthophoniste clinicienne agréée spécialisée dans l'évaluation et la rééducation des troubles du neurodéveloppement chez l'enfant scolarisé.",
      bioAr: "أخصائية تقويم نطق معتمدة ومختصة في التشخيص وإعادة التأهيل لاضطرابات النمو العصبي لدى الأطفال المتمدرسين.",
      certified: true,
      visible: true,
      directoryType: "SPECIALIST",
    },
    {
      displayName: "Dr. Karim Mansour",
      slug: "dr-karim-mansour",
      category: "psychologue",
      cityFr: "Sousse (Sahloul)",
      cityAr: "سوسة (سهلول)",
      governorateFr: "Sousse",
      governorateAr: "سوسة",
      specialtyFr: "Neuropsychologie & Bilan des fonctions exécutives (TDAH)",
      specialtyAr: "علم النفس العصبي وتقييم الوظائف التنفيذية (تشتت الانتباه وفرط الحركة)",
      workplaceName: "Centre de Consultation Neuropsychologique du Sahel",
      workplaceAddress: "Boulevard 14 Janvier, Sahloul, Sousse",
      universityDegree: "Doctorat en Psychologie Cognitive et Neurodéveloppement",
      licenseOrOrderNumber: "ORD-TN-2021-088",
      inPersonPriceMillimes: 60000,
      onlineVisioPriceMillimes: 50000,
      consultationDurationMinutes: 50,
      phone: "+216 73 360 250",
      email: "sahel@anei.tn",
      availabilityFr: "Mardi, Jeudi, Samedi matin",
      availabilityAr: "الثلاثاء، الخميس، السبت صباحاً",
      bioFr: "Neuropsychologue clinicien agréé, expert en bilans psychométriques et guidance parentale pour enfants avec TDAH et TSA.",
      bioAr: "أخصائي نفسي عصبي معتمد، خبير في التقييمات المعرفية والإرشاد الوالدي لأطفال التوحد وفرط الحركة.",
      certified: true,
      visible: true,
      directoryType: "SPECIALIST",
    },
    {
      displayName: "Sonia Gharbi",
      slug: "sonia-gharbi",
      category: "psychomotricien",
      cityFr: "Sfax (Nouvelle Médina)",
      cityAr: "صفاقس (المدينة الجديدة)",
      governorateFr: "Sfax",
      governorateAr: "صفاقس",
      specialtyFr: "Rééducation psychomotrice & Troubles praxiques (Dyspraxie)",
      specialtyAr: "إعادة التأهيل الحركي النفسي واضطرابات التناسق الحركي (ديسبراكسيا)",
      workplaceName: "Cabinet de Psychomotricité Sfax Sud",
      workplaceAddress: "Route El Ain Km 1.5, Sfax",
      universityDegree: "Licence Appliquée en Psychomotricité — ESSTST",
      licenseOrOrderNumber: "ORD-TN-2023-042",
      inPersonPriceMillimes: 45000,
      onlineVisioPriceMillimes: 40000,
      consultationDurationMinutes: 45,
      phone: "+216 74 420 350",
      email: "sud@anei.tn",
      availabilityFr: "Lundi au Vendredi",
      availabilityAr: "الإثنين إلى الجمعة",
      bioFr: "Psychomotricienne diplômée d'État accompagnant les élèves dans la maîtrise du schéma corporel, de l'écriture et de l'organisation spatio-temporelle.",
      bioAr: "أخصائية علاج حركي نفسي حاصلة على شهادة وطنية ترافق التلاميذ في التحكم الحركي، مهارات الكتابة والتنظيم المكاني.",
      certified: true,
      visible: true,
      directoryType: "SPECIALIST",
    },
  ];

  for (const item of specialistSeed) {
    const [found] = await db.select().from(avsProfiles).where(eq(avsProfiles.displayName, item.displayName)).limit(1);
    const specValues = {
      ...item,
      rating: 50,
      reviewCount: 0,
      addressFr: `${item.cityFr}, Tunisie`,
      addressAr: `${item.cityAr}، تونس`,
      updatedAt: new Date(),
    };
    if (!found) {
      await db.insert(avsProfiles).values(specValues);
    } else {
      await db.update(avsProfiles).set(specValues).where(eq(avsProfiles.id, found.id));
    }
  }

  if (salmaProfileId) {
    const existingReq = await db.select().from(avsBookingRequests).where(eq(avsBookingRequests.avsProfileId, salmaProfileId)).limit(1);
    if (!existingReq.length) {
      await db.insert(avsBookingRequests).values({
        avsProfileId: salmaProfileId,
        parentUserId: parentUser.id,
        parentName: "Sonia Ben Salem",
        parentEmail: "parent@anei.local",
        parentPhone: "+216 50 111 222",
        childName: "Youssef Ben Salem",
        childAge: 7,
        schoolName: "École Primaire Mutuelleville",
        needDescription: "Recherche d'un accompagnement en classe (CP) pour un enfant avec troubles du spectre de l'autisme (TSA). Besoin de soutien sur la communication et la structuration des activités.",
        interventionDomain: "Autisme (TSA)",
        requestedDate: "2026-10-15",
        requestedTimeSlot: "10:00 - 11:00",
        meetingType: "IN_PERSON",
        status: "PENDING",
        notes: "Premier entretien de cadrage avec la famille et l'équipe pédagogique.",
      });
    }
  }

  for(const item of newsSeed){const slug=`actualite-${item.id}`;const values={slug,tagFr:item.tag.fr,tagAr:item.tag.ar,titleFr:item.title.fr,titleAr:item.title.ar,excerptFr:item.excerpt.fr,excerptAr:item.excerpt.ar,contentFr:`${item.excerpt.fr}\n\nCette actualité de démonstration est administrable depuis le back-office ANEI. Remplacez ce contenu par le texte éditorial validé avant publication.`,contentAr:`${item.excerpt.ar}\n\nيمكن إدارة هذا الخبر التجريبي من لوحة تحكم ANEI. استبدل هذا المحتوى بالنص التحريري المعتمد قبل النشر.`,published:true,publishedAt:new Date(`${item.date}T09:00:00+01:00`)};await db.insert(newsPosts).values(values).onConflictDoUpdate({target:newsPosts.slug,set:{...values,updatedAt:new Date()}})}

  const [enrollmentA]=await db.insert(enrollments).values({userId:learner.id,courseId:courseRows[0].id,progressPercent:50,status:"active"}).onConflictDoUpdate({target:[enrollments.userId,enrollments.courseId],set:{progressPercent:50,status:"active",completedAt:null}}).returning();
  const [enrollmentB]=await db.insert(enrollments).values({userId:learner.id,courseId:courseRows[1].id,progressPercent:100,status:"completed",completedAt:new Date()}).onConflictDoUpdate({target:[enrollments.userId,enrollments.courseId],set:{progressPercent:100,status:"completed",completedAt:new Date()}}).returning();
  const completedLessons=await db.select().from(lessons).where(eq(lessons.courseId,courseRows[1].id));for(const lesson of completedLessons){await db.insert(lessonProgress).values({enrollmentId:enrollmentB.id,lessonId:lesson.id,watchedSeconds:lesson.durationSeconds,completed:true}).onConflictDoUpdate({target:[lessonProgress.enrollmentId,lessonProgress.lessonId],set:{watchedSeconds:lesson.durationSeconds,completed:true,updatedAt:new Date()}})}
  const partialLessons=await db.select().from(lessons).where(eq(lessons.courseId,courseRows[0].id)).limit(2);for(const lesson of partialLessons){await db.insert(lessonProgress).values({enrollmentId:enrollmentA.id,lessonId:lesson.id,watchedSeconds:lesson.durationSeconds,completed:true}).onConflictDoNothing({target:[lessonProgress.enrollmentId,lessonProgress.lessonId]})}

  const certCode="ANEI-DEMO-2026-001";const [cert]=await db.select().from(certificates).where(eq(certificates.code,certCode)).limit(1);if(!cert)await db.insert(certificates).values({userId:learner.id,courseId:courseRows[1].id,code:certCode});
  const idem="seed-resource-purchase";let [order]=await db.select().from(orders).where(and(eq(orders.userId,learner.id),eq(orders.idempotencyKey,idem))).limit(1);if(!order){[order]=await db.insert(orders).values({userId:learner.id,itemType:"resource",itemId:resourceRows[0].id,itemLabel:resourceRows[0].titleFr,amountMillimes:resourceRows[0].priceMillimes,status:"paid",provider:"mock",idempotencyKey:idem}).returning()}if(order){await db.insert(purchases).values({userId:learner.id,orderId:order.id,resourceId:resourceRows[0].id}).onConflictDoNothing({target:[purchases.userId,purchases.resourceId]})}
  if(webinarRows[0])await db.insert(webinarRegistrations).values({webinarId:webinarRows[0].id,userId:learner.id}).onConflictDoNothing({target:[webinarRegistrations.webinarId,webinarRegistrations.userId]});
  const [welcome]=await db.select().from(notifications).where(and(eq(notifications.userId,learner.id),eq(notifications.type,"welcome"))).limit(1);if(!welcome)await db.insert(notifications).values({userId:learner.id,type:"welcome",title:"Bienvenue sur ANEI",body:"Votre environnement de démonstration est prêt.",href:"/fr/dashboard"});
  console.log(`Seed complete. Admin: ${admin.email}; learner: ${learner.email}`);
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(async()=>{await pool.end()});
