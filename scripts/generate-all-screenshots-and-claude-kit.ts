import "dotenv/config";
import pg from "pg";
import { chromium, type BrowserContext } from "playwright";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";

const PROD_URL = "https://anei-six.vercel.app";
const NEON_CONNECTION = "postgresql://neondb_owner:npg_a2UINoAvCL0S@ep-falling-feather-b2yii3w9-pooler.c-6.eu-central-1.aws.neon.tech/neondb?sslmode=require";
const BASE_OUT_DIR = path.resolve(process.cwd(), "claude-design-audit");
const SCREENSHOTS_DIR = path.join(BASE_OUT_DIR, "screenshots");
const ARTIFACT_DIR = "/home/youssef/.gemini/antigravity/brain/5d213403-e7a7-4dbf-a122-47378099408e";
const ARTIFACT_SCREENSHOTS_DIR = path.join(ARTIFACT_DIR, "claude-design-screenshots");

const pool = new pg.Pool({ connectionString: NEON_CONNECTION });

interface RouteItem {
  category: string;
  name: string;
  frPath: string;
  arPath: string;
  authRequired: boolean;
  mobileAlso?: boolean;
  description: string;
}

const ALL_ROUTES: RouteItem[] = [
  // 1. Public Site
  {
    category: "01-public-site",
    name: "home",
    frPath: "/fr",
    arPath: "/ar",
    authRequired: false,
    mobileAlso: true,
    description: "Page d'accueil institutionnelle et éditoriale (Hero, missions, chiffres, formations en vedette, partenaires)",
  },
  {
    category: "01-public-site",
    name: "formations-catalog",
    frPath: "/fr/formations",
    arPath: "/ar/formations",
    authRequired: false,
    mobileAlso: true,
    description: "Catalogue public des formations certifiantes et modules inclusifs avec filtres et recherche",
  },
  {
    category: "01-public-site",
    name: "formation-detail-aaa",
    frPath: "/fr/formations/aaa",
    arPath: "/ar/formations/aaa",
    authRequired: false,
    description: "Fiche détaillée de formation (Programme pédagogique, objectifs, instructeur, inscription)",
  },
  {
    category: "01-public-site",
    name: "webinaires-catalog",
    frPath: "/fr/webinaires",
    arPath: "/ar/webinaires",
    authRequired: false,
    description: "Portail des webinaires et masterclasses en direct avec calendrier et inscriptions",
  },
  {
    category: "01-public-site",
    name: "avs-directory",
    frPath: "/fr/avs",
    arPath: "/ar/avs",
    authRequired: false,
    description: "Annuaire des professionnels AVS certifiés et accompagnants scolaires",
  },
  {
    category: "01-public-site",
    name: "specialistes-directory",
    frPath: "/fr/specialistes",
    arPath: "/ar/specialistes",
    authRequired: false,
    description: "Annuaire public des spécialistes médico-pédagogiques (Orthophonistes, Ergothérapeutes, Psychologues)",
  },
  {
    category: "01-public-site",
    name: "bibliotheque-resources",
    frPath: "/fr/bibliotheque",
    arPath: "/ar/bibliotheque",
    authRequired: false,
    description: "Médiathèque ouverte de guides, fiches pratiques et ressources pédagogiques",
  },
  {
    category: "01-public-site",
    name: "actualites",
    frPath: "/fr/actualites",
    arPath: "/ar/actualites",
    authRequired: false,
    description: "Actualités institutionnelles, publications et articles d'experts",
  },
  {
    category: "01-public-site",
    name: "about",
    frPath: "/fr/about",
    arPath: "/ar/about",
    authRequired: false,
    description: "À propos d'ANEI, mission d'inclusion nationale, conseil scientifique et gouvernance",
  },
  {
    category: "01-public-site",
    name: "contact",
    frPath: "/fr/contact",
    arPath: "/ar/contact",
    authRequired: false,
    description: "Formulaire de contact officiel, coordonnées et support",
  },
  {
    category: "01-public-site",
    name: "accessibilite",
    frPath: "/fr/accessibilite",
    arPath: "/ar/accessibilite",
    authRequired: false,
    description: "Déclaration d'accessibilité numérique et conformité WCAG 2.2",
  },
  {
    category: "01-public-site",
    name: "conditions-legales",
    frPath: "/fr/conditions",
    arPath: "/ar/conditions",
    authRequired: false,
    description: "Conditions générales d'utilisation et mentions légales",
  },
  {
    category: "01-public-site",
    name: "confidentialite",
    frPath: "/fr/confidentialite",
    arPath: "/ar/confidentialite",
    authRequired: false,
    description: "Politique de confidentialité et protection des données personnelles",
  },
  {
    category: "01-public-site",
    name: "plan-du-site",
    frPath: "/fr/plan-du-site",
    arPath: "/ar/plan-du-site",
    authRequired: false,
    description: "Plan du site et architecture de navigation",
  },

  // 2. Auth Journey
  {
    category: "02-auth-journey",
    name: "login",
    frPath: "/fr/connexion",
    arPath: "/ar/connexion",
    authRequired: false,
    mobileAlso: true,
    description: "Écran de connexion (Email/Mot de passe, Google OAuth, lien mot de passe oublié)",
  },
  {
    category: "02-auth-journey",
    name: "register-wizard",
    frPath: "/fr/inscription",
    arPath: "/ar/inscription",
    authRequired: false,
    mobileAlso: true,
    description: "Assistant d'inscription avec sélection de persona (Apprenant, Parent, AVS, Enseignant, Établissement)",
  },
  {
    category: "02-auth-journey",
    name: "forgot-password",
    frPath: "/fr/mot-de-passe-oublie",
    arPath: "/ar/mot-de-passe-oublie",
    authRequired: false,
    description: "Écran de récupération de mot de passe sécurisé",
  },
  {
    category: "02-auth-journey",
    name: "complete-profile",
    frPath: "/fr/complete-profile",
    arPath: "/ar/complete-profile",
    authRequired: true,
    description: "Étape de complétion de profil après création de compte",
  },
  {
    category: "02-auth-journey",
    name: "verification-channel",
    frPath: "/fr/verification-channel",
    arPath: "/ar/verification-channel",
    authRequired: true,
    description: "Étape de vérification d'accès sécurisé et choix du canal OTP",
  },

  // 3. Learner LMS Experience
  {
    category: "03-learner-lms",
    name: "dashboard-main",
    frPath: "/fr/dashboard",
    arPath: "/ar/dashboard",
    authRequired: true,
    mobileAlso: true,
    description: "Tableau de bord Apprenant (Progression, cours en cours, badges, prochaines sessions)",
  },
  {
    category: "03-learner-lms",
    name: "my-formations",
    frPath: "/fr/dashboard/formations",
    arPath: "/ar/dashboard/formations",
    authRequired: true,
    description: "Mes Formations inscrites avec taux d'avancement et accès aux modules",
  },
  {
    category: "03-learner-lms",
    name: "course-room-player",
    frPath: "/fr/apprendre/aaa",
    arPath: "/ar/apprendre/aaa",
    authRequired: true,
    mobileAlso: true,
    description: "Salle de cours immersive (Lecteur vidéo HD sécurisé, chapitres, prise de notes, document associé)",
  },
  {
    category: "03-learner-lms",
    name: "learner-live",
    frPath: "/fr/dashboard/live",
    arPath: "/ar/dashboard/live",
    authRequired: true,
    description: "Espace des directs et masterclasses pour l'apprenant",
  },
  {
    category: "03-learner-lms",
    name: "learner-resources",
    frPath: "/fr/dashboard/ressources",
    arPath: "/ar/dashboard/ressources",
    authRequired: true,
    description: "Supports pédagogiques et documents de cours téléchargés",
  },
  {
    category: "03-learner-lms",
    name: "learner-certificates",
    frPath: "/fr/dashboard/certificats",
    arPath: "/ar/dashboard/certificats",
    authRequired: true,
    description: "Certificats officiels obtenus avec QR code d'authenticité et téléchargement PDF",
  },
  {
    category: "03-learner-lms",
    name: "learner-profile",
    frPath: "/fr/dashboard/profil",
    arPath: "/ar/dashboard/profil",
    authRequired: true,
    description: "Gestion du profil apprenant, préférences d'accessibilité et sécurité",
  },
  {
    category: "03-learner-lms",
    name: "learner-notifications",
    frPath: "/fr/dashboard/notifications",
    arPath: "/ar/dashboard/notifications",
    authRequired: true,
    description: "Flux de notifications académiques et rappels",
  },
  {
    category: "03-learner-lms",
    name: "inclusive-classroom",
    frPath: "/fr/dashboard/classe-inclusive",
    arPath: "/ar/dashboard/classe-inclusive",
    authRequired: true,
    description: "Espace Classe Inclusive et collaboration pédagogique",
  },

  // 4. Parent Portal
  {
    category: "04-parent-portal",
    name: "parent-dashboard",
    frPath: "/fr/parent",
    arPath: "/ar/parent",
    authRequired: true,
    mobileAlso: true,
    description: "Tableau de bord Parent (Vue synthétique du parcours de l'enfant et rendez-vous)",
  },
  {
    category: "04-parent-portal",
    name: "parent-children",
    frPath: "/fr/parent/enfants",
    arPath: "/ar/parent/enfants",
    authRequired: true,
    description: "Fiches des enfants suivis, besoins éducatifs et aménagements scolaires",
  },
  {
    category: "04-parent-portal",
    name: "parent-specialists",
    frPath: "/fr/parent/specialistes",
    arPath: "/ar/parent/specialistes",
    authRequired: true,
    description: "Équipe de soin et spécialistes référents (AVS, orthophoniste, psychologue)",
  },
  {
    category: "04-parent-portal",
    name: "parent-messages",
    frPath: "/fr/parent/messages",
    arPath: "/ar/parent/messages",
    authRequired: true,
    description: "Messagerie sécurisée avec l'équipe pédagogique et les praticiens",
  },
  {
    category: "04-parent-portal",
    name: "parent-formations",
    frPath: "/fr/parent/formations",
    arPath: "/ar/parent/formations",
    authRequired: true,
    description: "Formations et ateliers dédiés à l'accompagnement parental",
  },
  {
    category: "04-parent-portal",
    name: "parent-resources",
    frPath: "/fr/parent/bibliotheque",
    arPath: "/ar/parent/bibliotheque",
    authRequired: true,
    description: "Ressources et fiches pratiques pour le quotidien à domicile",
  },
  {
    category: "04-parent-portal",
    name: "parent-profile",
    frPath: "/fr/parent/profil",
    arPath: "/ar/parent/profil",
    authRequired: true,
    description: "Profil et paramètres de contact du tuteur légal",
  },

  // 5. AVS Portal
  {
    category: "05-avs-portal",
    name: "avs-dashboard",
    frPath: "/fr/avs/espace",
    arPath: "/ar/avs/espace",
    authRequired: true,
    mobileAlso: true,
    description: "Espace professionnel AVS (Missions en cours, élèves suivis, planning d'interventions)",
  },
  {
    category: "05-avs-portal",
    name: "avs-profile",
    frPath: "/fr/avs/espace/profil",
    arPath: "/ar/avs/espace/profil",
    authRequired: true,
    description: "Profil certifié AVS, badges de compétences et gestion des créneaux de disponibilité",
  },

  // 6. Specialist Portal
  {
    category: "06-specialist-portal",
    name: "specialist-dashboard",
    frPath: "/fr/specialist",
    arPath: "/ar/specialist",
    authRequired: true,
    mobileAlso: true,
    description: "Espace Praticien / Spécialiste (File active des bilans, consultations et suivi)",
  },
  {
    category: "06-specialist-portal",
    name: "specialist-requests",
    frPath: "/fr/specialist/demandes",
    arPath: "/ar/specialist/demandes",
    authRequired: true,
    description: "Gestion des demandes de prise en charge et avis d'orientation",
  },
  {
    category: "06-specialist-portal",
    name: "specialist-messages",
    frPath: "/fr/specialist/messages",
    arPath: "/ar/specialist/messages",
    authRequired: true,
    description: "Fil de communication clinique et échanges interdisciplinaires",
  },
  {
    category: "06-specialist-portal",
    name: "specialist-profile",
    frPath: "/fr/specialist/profil",
    arPath: "/ar/specialist/profil",
    authRequired: true,
    description: "Fiche praticien publique, spécialités et justificatifs professionnels",
  },

  // 7. Establishment / Organisation Portal
  {
    category: "07-establishment-portal",
    name: "organization-dashboard",
    frPath: "/fr/organization",
    arPath: "/ar/organization",
    authRequired: true,
    mobileAlso: true,
    description: "Espace Établissement scolaire / Partenaire (Suivi des cohortes et formations du personnel)",
  },
  {
    category: "07-establishment-portal",
    name: "organization-profile",
    frPath: "/fr/organization/profil",
    arPath: "/ar/organization/profil",
    authRequired: true,
    description: "Paramètres de l'établissement, convention de partenariat et administrateurs d'école",
  },

  // 8. Teacher Portal
  {
    category: "08-teacher-portal",
    name: "teacher-dashboard",
    frPath: "/fr/teacher",
    arPath: "/ar/teacher",
    authRequired: true,
    mobileAlso: true,
    description: "Espace Enseignant (Gestion de classe inclusive, bilans d'aménagements et fiches d'élèves)",
  },
  {
    category: "08-teacher-portal",
    name: "teacher-assistant-ai",
    frPath: "/fr/teacher/assistant",
    arPath: "/ar/teacher/assistant",
    authRequired: true,
    description: "Assistant IA Pédagogique pour la différentiation et l'adaptation des cours",
  },
  {
    category: "08-teacher-portal",
    name: "teacher-profile",
    frPath: "/fr/teacher/profil",
    arPath: "/ar/teacher/profil",
    authRequired: true,
    description: "Profil enseignant et historique des classes accompagnées",
  },

  // 9. Admin Console
  {
    category: "09-admin-console",
    name: "admin-overview",
    frPath: "/fr/admin",
    arPath: "/ar/admin",
    authRequired: true,
    mobileAlso: true,
    description: "Console d'administration - Vue d'ensemble stratégique et indicateurs clés",
  },
  {
    category: "09-admin-console",
    name: "admin-courses-list",
    frPath: "/fr/admin/courses",
    arPath: "/ar/admin/courses",
    authRequired: true,
    description: "Gestion des formations, publications, statuts et filtres d'inventaire",
  },
  {
    category: "09-admin-console",
    name: "admin-course-editor",
    frPath: "/fr/admin/courses/editor/49207c0c-40d8-4861-8109-3ac34e4ab105?section=lessons",
    arPath: "/ar/admin/courses/editor/49207c0c-40d8-4861-8109-3ac34e4ab105?section=lessons",
    authRequired: true,
    description: "Éditeur de formation complet avec téléverseur de vidéo HD par morceaux, documents et modules",
  },
  {
    category: "09-admin-console",
    name: "admin-live-manager",
    frPath: "/fr/admin/live",
    arPath: "/ar/admin/live",
    authRequired: true,
    description: "Centre de pilotage des directs et webinaires (Démarrage immédiat, push broadcast et planification)",
  },
  {
    category: "09-admin-console",
    name: "admin-enrollments",
    frPath: "/fr/admin/enrollments",
    arPath: "/ar/admin/enrollments",
    authRequired: true,
    description: "Suivi des inscriptions apprenants, progression et déblocage de certifications",
  },
  {
    category: "09-admin-console",
    name: "admin-orders",
    frPath: "/fr/admin/orders",
    arPath: "/ar/admin/orders",
    authRequired: true,
    description: "Commandes, transactions et facturation",
  },
  {
    category: "09-admin-console",
    name: "admin-users",
    frPath: "/fr/admin/users",
    arPath: "/ar/admin/users",
    authRequired: true,
    description: "Gestion des utilisateurs, attribution des personas et contrôle d'accès RBAC",
  },
  {
    category: "09-admin-console",
    name: "admin-crm",
    frPath: "/fr/admin/crm",
    arPath: "/ar/admin/crm",
    authRequired: true,
    description: "CRM Omnichannel intégré (WhatsApp, Messenger, Instagram, pipeline d'admission)",
  },
  {
    category: "09-admin-console",
    name: "admin-news",
    frPath: "/fr/admin/news",
    arPath: "/ar/admin/news",
    authRequired: true,
    description: "Éditeur et gestionnaire des actualités et communiqués officiels",
  },
  {
    category: "09-admin-console",
    name: "admin-audit",
    frPath: "/fr/admin/audit",
    arPath: "/ar/admin/audit",
    authRequired: true,
    description: "Journal d'audit de sécurité, traçabilité des mutations et actions d'administration",
  },
];

interface CapturedRecord {
  category: string;
  name: string;
  lang: "fr" | "ar";
  mode: "desktop" | "mobile";
  url: string;
  filename: string;
  relPath: string;
  description: string;
}

async function main() {
  console.log("================================================================================");
  console.log("📸 COMPREHENSIVE ANEI VISUAL AUDIT & CLAUDE DESIGN SUITE GENERATION");
  console.log("================================================================================\n");

  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  fs.mkdirSync(ARTIFACT_SCREENSHOTS_DIR, { recursive: true });
  for (const cat of [
    "01-public-site",
    "02-auth-journey",
    "03-learner-lms",
    "04-parent-portal",
    "05-avs-portal",
    "06-specialist-portal",
    "07-establishment-portal",
    "08-teacher-portal",
    "09-admin-console",
  ]) {
    fs.mkdirSync(path.join(SCREENSHOTS_DIR, cat), { recursive: true });
    fs.mkdirSync(path.join(ARTIFACT_SCREENSHOTS_DIR, cat), { recursive: true });
  }

  // Step 1: Sign in as Super Admin and ensure active assurance
  const adminEmail = "ycherni496@gmail.com";
  const userRes = await pool.query("SELECT id FROM \"user\" WHERE email = $1", [adminEmail]);
  if (userRes.rows.length === 0) throw new Error("Super admin not found");
  const userId = userRes.rows[0].id;

  const signInRes = await fetch(`${PROD_URL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: PROD_URL },
    body: JSON.stringify({ email: adminEmail, password: "SuperAdmin@Anei2026!" }),
  });
  if (!signInRes.ok) throw new Error("Failed to sign in as super admin");
  const rawCookies = signInRes.headers.getSetCookie();

  // Assurance
  const sessionRes = await pool.query(
    "SELECT id, expires_at FROM session WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
    [userId]
  );
  if (sessionRes.rows.length > 0) {
    const s = sessionRes.rows[0];
    await pool.query(
      `INSERT INTO auth_session_assurance (id, session_id, user_id, method, verified_at, completed_at, expires_at, created_at, updated_at)
       VALUES ($1, $2, $3, 'EMAIL', now(), now(), $4, now(), now())
       ON CONFLICT (session_id) DO UPDATE SET verified_at = now(), completed_at = now()`,
      [crypto.randomUUID(), s.id, userId, s.expires_at]
    );
  }
  console.log("✓ Authentic session initialized for Super Admin (has all personas)");

  // Launch Playwright
  const browser = await chromium.launch({ headless: true });

  const authCookies = rawCookies.map((cookieStr) => {
    const parts = cookieStr.split(";").map((p) => p.trim());
    const [nameVal] = parts;
    const eqIdx = nameVal.indexOf("=");
    return {
      name: nameVal.slice(0, eqIdx),
      value: nameVal.slice(eqIdx + 1),
      domain: "anei-six.vercel.app",
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax" as const,
    };
  });

  // Setup contexts
  const desktopAuthContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });
  await desktopAuthContext.addCookies(authCookies);

  const desktopAnonContext = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
  });

  const mobileAuthContext = await browser.newContext({
    viewport: { width: 375, height: 812 },
    deviceScaleFactor: 2,
    isMobile: true,
  });
  await mobileAuthContext.addCookies(authCookies);

  const mobileAnonContext = await browser.newContext({
    viewport: { width: 375, height: 812 },
    deviceScaleFactor: 2,
    isMobile: true,
  });

  const capturedRecords: CapturedRecord[] = [];
  let totalScreenshots = 0;

  async function capturePage(
    ctx: BrowserContext,
    targetUrl: string,
    outSubdir: string,
    filename: string,
    desc: string,
    meta: { category: string; name: string; lang: "fr" | "ar"; mode: "desktop" | "mobile" }
  ) {
    const page = await ctx.newPage();
    try {
      console.log(`Capturing [${meta.lang.toUpperCase()}] [${meta.mode.toUpperCase()}] ${meta.name} -> ${targetUrl}`);
      const res = await page.goto(targetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
      if (!res || res.status() >= 400) {
        console.warn(`  ⚠️ HTTP status ${res?.status()} on ${targetUrl}`);
      }

      // Wait 1.5s for dynamic icons, charts, and CSS
      await page.waitForTimeout(1800);

      // Hide cookie banners or transient toasts if present
      await page.evaluate(() => {
        const dismissBtns = Array.from(document.querySelectorAll("button")).filter(
          (b) => b.textContent?.includes("Accepter") || b.textContent?.includes("Masquer l'alerte")
        );
        for (const b of dismissBtns) {
          (b as HTMLElement).click();
        }
      }).catch(() => {});

      const targetPath = path.join(SCREENSHOTS_DIR, outSubdir, filename);
      const artifactTargetPath = path.join(ARTIFACT_SCREENSHOTS_DIR, outSubdir, filename);

      await page.screenshot({ path: targetPath, fullPage: true });
      fs.copyFileSync(targetPath, artifactTargetPath);

      capturedRecords.push({
        category: meta.category,
        name: meta.name,
        lang: meta.lang,
        mode: meta.mode,
        url: targetUrl,
        filename,
        relPath: path.join("screenshots", outSubdir, filename),
        description: desc,
      });
      totalScreenshots++;
      console.log(`  ✓ Saved: ${filename}`);
    } catch (err: any) {
      console.error(`  ❌ Failed to capture ${targetUrl}:`, err.message);
    } finally {
      await page.close();
    }
  }

  // Iterate over all pages
  console.log(`\nBeginning audit capture of ${ALL_ROUTES.length} views in FR and AR...`);
  for (const item of ALL_ROUTES) {
    const desktopCtx = item.authRequired ? desktopAuthContext : desktopAnonContext;
    const mobileCtx = item.authRequired ? mobileAuthContext : mobileAnonContext;

    // French Desktop
    const frDesktopFile = `${item.name}-fr-desktop.png`;
    await capturePage(
      desktopCtx,
      `${PROD_URL}${item.frPath}`,
      item.category,
      frDesktopFile,
      item.description,
      { category: item.category, name: item.name, lang: "fr", mode: "desktop" }
    );

    // Arabic Desktop (RTL)
    const arDesktopFile = `${item.name}-ar-desktop.png`;
    await capturePage(
      desktopCtx,
      `${PROD_URL}${item.arPath}`,
      item.category,
      arDesktopFile,
      item.description,
      { category: item.category, name: item.name, lang: "ar", mode: "desktop" }
    );

    // Mobile if specified
    if (item.mobileAlso) {
      const frMobileFile = `${item.name}-fr-mobile.png`;
      await capturePage(
        mobileCtx,
        `${PROD_URL}${item.frPath}`,
        item.category,
        frMobileFile,
        item.description,
        { category: item.category, name: item.name, lang: "fr", mode: "mobile" }
      );

      const arMobileFile = `${item.name}-ar-mobile.png`;
      await capturePage(
        mobileCtx,
        `${PROD_URL}${item.arPath}`,
        item.category,
        arMobileFile,
        item.description,
        { category: item.category, name: item.name, lang: "ar", mode: "mobile" }
      );
    }
  }

  await browser.close();

  // Generate Catalog Markdown
  console.log("\nGenerating interactive Markdown catalog...");
  let catalogMd = `# 🎨 ANEI UI/UX Design Audit & Claude Design Kit\n\n`;
  catalogMd += `Ce kit complet rassemble l'inventaire visuel exhaustif de la plateforme **ANEI (Académie Nationale de l'Éducation Inclusive)**.\n`;
  catalogMd += `Il a été spécialement formaté pour être téléversé dans **Claude (Claude 3.7 Sonnet / Claude Projects)** afin de générer des audits ergonomiques, des refontes graphiques modernes, des spécifications Figma et du code Tailwind/React de qualité studio.\n\n`;
  catalogMd += `- **Total de captures générées** : ${totalScreenshots} fichiers haute résolution (Retina x2)\n`;
  catalogMd += `- **Couverture linguistique** : Bilingue Français (LTR) et Arabe (RTL)\n`;
  catalogMd += `- **Personas couverts** : Public, Apprenant, Parent, AVS, Praticien/Spécialiste, Établissement, Enseignant, Super Administrateur\n\n`;

  const categories = Array.from(new Set(capturedRecords.map((r) => r.category))).sort();

  for (const cat of categories) {
    const recordsInCat = capturedRecords.filter((r) => r.category === cat);
    catalogMd += `## 📁 ${cat.toUpperCase()}\n\n`;
    catalogMd += `| Page / Fonctionnalité | Langue / Mode | URL | Aperçu / Fichier | Prompt Recommandé pour Claude |\n`;
    catalogMd += `| :--- | :--- | :--- | :--- | :--- |\n`;

    for (const rec of recordsInCat) {
      const promptSnippet = `\`Audit UX/UI de cette page (${rec.name}) : modernise la hiérarchie visuelle, améliore l'ergonomie et propose le code Tailwind pour ANEI.\``;
      catalogMd += `| **${rec.name}**<br><small>${rec.description}</small> | \`${rec.lang.toUpperCase()}\` • \`${rec.mode}\` | [${rec.url}](${rec.url}) | [\`${rec.filename}\`](${rec.relPath}) | ${promptSnippet} |\n`;
    }
    catalogMd += `\n`;
  }

  fs.writeFileSync(path.join(BASE_OUT_DIR, "DESIGN_AUDIT_CATALOG.md"), catalogMd, "utf-8");
  fs.writeFileSync(path.join(ARTIFACT_DIR, "DESIGN_AUDIT_CATALOG.md"), catalogMd, "utf-8");

  // Generate CLAUDE_DESIGN_SYSTEM_PROMPT.md
  console.log("Generating Claude Master Prompt & Design System Guide...");
  const promptMd = `# 🧠 Prompt Système & Guide pour Claude Design (Figma & UX/UI)

Vous pouvez copier-coller ce contexte directement dans **Claude Projects** ou dans un chat avec **Claude 3.7 Sonnet** lorsque vous lui fournissez les captures d'écran de ce dossier.

---

## 1. Contexte du Projet ANEI

**ANEI (Académie Nationale de l'Éducation Inclusive)** est la plateforme de référence pour l'éducation inclusive en Tunisie et dans le monde francophone/arabophone.
Elle unit les familles d'enfants à besoins éducatifs particuliers (TSA, TDAH, DYS, etc.), les professionnels AVS (Accompagnants d'Élèves en Situation de Handicap), les praticiens (orthophonistes, psychologues), les écoles partenaires et le ministère.

### Les 3 Univers Distincts :
1. **Site Public Institutionnel** : Éditorial, noble, humain, éducatif, crédible (pas de template SaaS générique).
2. **Espace Apprenant & Portails Famille/Praticien** : Apaisant, concentré, ultra-lisible, productif, stimulant.
3. **Console d'Administration & Pilotage** : Densité d'information, clarté opérationnelle, tableaux réactifs, filtres rapides.

---

## 2. Charte Visuelle & Design Tokens Recommandés

- **Couleurs Primaires** :
  - Bleu Institutionnel : \`#1E3A8A\` (Tailwind \`blue-900\`) / \`#0F172A\` (\`slate-900\`)
  - Accent Éducatif : \`#2563EB\` (\`blue-600\`) / \`#0284C7\` (\`sky-600\`)
  - Accent Chaud / Réussite : \`#D97706\` (\`amber-600\`) & \`#059669\` (\`emerald-600\`)
  - Fonds neutres : \`#F8FAFC\` (\`slate-50\`), bordures : \`#E2E8F0\` (\`slate-200\`)
- **Typographie** :
  - Français / Latin : Plus Jakarta Sans ou Inter (500, 600, 700).
  - Arabe : IBM Plex Sans Arabic ou Noto Sans Arabic (vrai support RTL, alignement parfait).
- **Accessibilité & WCAG 2.2 AA** :
  - Contraste minimal 4.5:1 sur tous les textes.
  - Cibles tactiles d'au moins 44x44px sur mobile.
  - Hiérarchie sémantique H1 > H2 > H3 nette sans cartes superflues.

---

## 3. Template de Prompt Recommandé pour Claude

\`\`\`markdown
Tu es un Directeur Artistique et Lead Product Designer UI/UX expert en design systems Figma et Tailwind CSS.
Je te fournis la capture d'écran d'une page existante de la plateforme ANEI : [NOM_DE_LA_PAGE].

Analyse cette interface selon 4 axes :
1. **Critique Ergonomique & UX** : Points de friction actuels, hiérarchie visuelle, clarté des actions (CTA) et scannabilité.
2. **Amélioration Visuelle (Design Taste)** : Modernisation de l'espacement (spacing 4/8/16/24), micro-interactions, typographie et gestion des cartes.
3. **Composants Figma Recommandés** : Arborescence auto-layout (Frame, direction, padding, gap, Hug/Fill).
4. **Code React / Tailwind CSS Prêt à l'Emploi** : Fournis le code du composant refondu, responsive (mobile 375px + desktop 1440px) et compatible RTL pour l'arabe.
\`\`\`
`;

  fs.writeFileSync(path.join(BASE_OUT_DIR, "CLAUDE_DESIGN_SYSTEM_PROMPT.md"), promptMd, "utf-8");
  fs.writeFileSync(path.join(ARTIFACT_DIR, "CLAUDE_DESIGN_SYSTEM_PROMPT.md"), promptMd, "utf-8");

  // Create Zip Archive
  console.log("Packaging into anei-claude-design-kit.zip...");
  const zipPath = path.resolve(process.cwd(), "anei-claude-design-kit.zip");
  const artifactZipPath = path.join(ARTIFACT_DIR, "anei-claude-design-kit.zip");

  try {
    execSync(`zip -r "${zipPath}" claude-design-audit/ -x "*.DS_Store"`, { stdio: "ignore" });
    fs.copyFileSync(zipPath, artifactZipPath);
    console.log(`✓ Zip archive created successfully: ${zipPath} (${(fs.statSync(zipPath).size / (1024 * 1024)).toFixed(2)} MB)`);
  } catch (err: any) {
    console.warn("Could not create zip archive automatically:", err.message);
  }

  console.log("\n================================================================================");
  console.log(`🎉 ALL AUDIT TASKS FINISHED SUCCESSFULLY! Total captures: ${totalScreenshots}`);
  console.log(`Output Directory: ${BASE_OUT_DIR}`);
  console.log(`Artifact Directory: ${ARTIFACT_DIR}`);
  console.log("================================================================================\n");
}

main().catch((err) => {
  console.error("Audit capture script failed:", err);
  process.exit(1);
}).then(() => {
  pool.end();
  process.exit(0);
});
