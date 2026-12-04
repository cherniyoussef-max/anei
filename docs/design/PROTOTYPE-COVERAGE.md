# ANEI clickable prototype coverage

The original platform-wide reference was the final sequence in the supplied ZIP: `Main.dc.html` and the public, authentication, learner, parent, AVS, specialist, establishment, teacher, and admin folders. It contains 136 artboards backed by 124 distinct screenshots. The separately labeled `ancien/` and `refonte/` folders are earlier explorations. The final HTML presents screenshot images and, on some pages, clickable hotspots. The Next.js app renders its own HTML and uses the existing platform data and actions.

All paths below follow the locale prefix (`/fr` or `/ar`). Desktop and mobile artboards map to the same responsive routes.

| Experience | Final artboards and production paths |
| --- | --- |
| Public | Home `/`, course catalog `/formations`, course detail `/formations/[slug]`, webinars `/webinaires`, library `/bibliotheque`, AVS directory `/avs`, specialist directory `/specialistes`, news `/actualites`, about `/about`, contact `/contact`, sitemap `/plan-du-site`, terms `/conditions`, privacy `/confidentialite`, accessibility `/accessibilite` |
| Authentication | Login `/connexion`, signup `/inscription`, verification method `/verification-channel`, profile completion `/complete-profile`, recovery `/mot-de-passe-oublie` |
| Learner | Overview `/dashboard`, courses `/dashboard/formations`, course player `/apprendre/[slug]`, inclusive classroom `/dashboard/classe-inclusive`, live `/dashboard/live`, resources `/dashboard/ressources`, certificates `/dashboard/certificats`, notifications `/dashboard/notifications`, profile `/dashboard/profil` |
| Parent | Overview `/parent`, children `/parent/enfants`, courses `/parent/formations`, messages `/parent/messages`, profile `/parent/profil`, resources `/parent/bibliotheque`, specialists `/parent/specialistes` |
| AVS | Overview `/avs/espace`, profile `/avs/espace/profil` |
| Specialist | Overview `/specialist`, requests `/specialist/demandes`, messages `/specialist/messages`, profile `/specialist/profil` |
| Organization | Overview `/organization`, profile `/organization/profil` |
| Teacher | Overview `/teacher`, profile `/teacher/profil`, assistant `/teacher/assistant` |
| Admin | Overview `/admin`, users `/admin/users`, courses `/admin/courses`, course editor `/admin/courses/editor/[id]`, enrollments `/admin/enrollments`, orders `/admin/orders`, CRM `/admin/crm`, live manager `/admin/live`, news `/admin/news`, audit `/admin/audit` |

The admin overview image repeats on the desktop learner overview, learner profile, verification method, profile completion, and audit artboards. It also repeats on the mobile learner overview. These routes use their own working layouts and content.

The existing admin audit entry redirects to the overview. The CRM entry redirects to the WhatsApp workspace and the learner live entry redirects to the live-session index.

The public homepage and authentication screens already shared much of the reference composition. This pass brings the homepage proportions, live-webinar banner, navigation, and mobile signup actions closer to the reference. The reference webinar, course, article, person, and dashboard counts describe captured data states. Production uses current records and displays the banner when an actual broadcast is active.

## Extracted folder verification

The extracted folder matched the ZIP file by file. Playwright loaded all 159 HTML artboards, including the 23 public alternatives, and followed the homepage hotspot into the catalog. The two earlier public designs have different hero compositions and navigation. The final bilingual artboards remain the references for the signed-in areas.

Using the rendered references, the follow-up reduces the mobile homepage’s top spacing, restores the desktop photograph and headline proportions, fits the Arabic live banner into a single mobile row, and gives the learner lesson toolbar one next action. The existing homepage palette, rounded controls, and image treatment follow the supplied design.


## Selected public references

The latest public revision follows `ancien/Accueil.dc.html` for the homepage, and `refonte/Formations.dc.html` and `refonte/Formation.dc.html` for the learning catalog and detail. The corresponding `refonte` pages guide the shared public navigation, warm surfaces and editorial typography for resources, AVS, specialists, webinars, news, about and contact. Arabic uses the same layouts with mirrored direction and the platform’s Arabic type family. The supplied prototype photos are served as optimized local assets. Published courses, filters, prices, enrollment and the displayed live webinar come from ANEI.
