import { NextResponse } from "next/server";
import { getAdminSessionFor } from "@/server/auth/admin";
import {
  ANALYTICS_METRIC_DEFINITIONS,
  analyticsFilterQuerySchema,
  resolveAnalyticsWindow,
} from "@/modules/analytics/domain/filters";
import {
  authorizeAdminAnalyticsAccess,
  listAuthorizedAnalyticsOrganizations,
} from "@/server/services/admin-analytics-auth";
import {
  getCrossDomainAnalyticsOverview,
  getCrossDomainCohortAnalytics,
  getCrossDomainFunnelAnalytics,
  getCrossDomainUsageAnalytics,
} from "@/server/queries/admin-cross-domain-analytics";

export type AnalyticsApiSection = "overview" | "funnel" | "cohorts" | "usage";

const NO_STORE_HEADERS = {
  "Cache-Control": "private, no-store",
} as const;

export async function handleAdminAnalyticsRequest(
  request: Request,
  section: AnalyticsApiSection,
): Promise<NextResponse> {
  const session = await getAdminSessionFor("overview.read");
  if (!session) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: NO_STORE_HEADERS });
  }

  const url = new URL(request.url);
  const rawParams = Object.fromEntries(url.searchParams);
  const parsed = analyticsFilterQuerySchema.safeParse(rawParams);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "INVALID_INPUT", issues: parsed.error.flatten() },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  let auth;
  try {
    auth = await authorizeAdminAnalyticsAccess({
      userId: session.user.id,
      platformRole: String(session.user.role),
      adminStaffRoles: session.adminStaffRoles,
      requestedOrganizationId: parsed.data.organizationId,
    });
  } catch {
    return NextResponse.json(
      { error: "ANALYTICS_UNAVAILABLE" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  if (!auth.allowed) {
    return NextResponse.json(
      { error: auth.status === 404 ? "NOT_FOUND" : "FORBIDDEN" },
      { status: auth.status, headers: NO_STORE_HEADERS },
    );
  }

  const window = resolveAnalyticsWindow(parsed.data);
  const queryScope = { scope: auth.scope, organizationId: auth.organizationId };
  const baseEnvelope = {
    scope: auth.scope,
    organization:
      auth.scope === "organization"
        ? {
            id: auth.organizationId,
            name: auth.organizationName,
            status: auth.organizationStatus,
            actorRole: auth.actorOrgRole,
          }
        : null,
    window: {
      period: window.period,
      timezone: window.timezone,
      fromDate: window.fromDate,
      toDate: window.toDate,
      exclusiveEndDate: window.exclusiveEndDate,
      dayCount: window.dayCount,
      startIso: window.startIso,
      endIso: window.endIso,
      intervalSemantics: window.intervalSemantics,
    },
    definitions: ANALYTICS_METRIC_DEFINITIONS,
  };

  try {
    if (section === "funnel") {
      const funnel = await getCrossDomainFunnelAnalytics(queryScope, window, {
        stagePage: parsed.data.stagePage,
      });
      return NextResponse.json({ ...baseEnvelope, funnel }, { headers: NO_STORE_HEADERS });
    }
    if (section === "cohorts") {
      const cohorts = await getCrossDomainCohortAnalytics(queryScope, window);
      return NextResponse.json({ ...baseEnvelope, cohorts }, { headers: NO_STORE_HEADERS });
    }
    if (section === "usage") {
      const usage = await getCrossDomainUsageAnalytics(queryScope, window);
      return NextResponse.json({ ...baseEnvelope, usage }, { headers: NO_STORE_HEADERS });
    }

    const [overview, authorizedOrganizations] = await Promise.all([
      getCrossDomainAnalyticsOverview(queryScope, window, {
        stagePage: parsed.data.stagePage,
      }),
      listAuthorizedAnalyticsOrganizations({
        userId: session.user.id,
        platformRole: String(session.user.role),
        adminStaffRoles: session.adminStaffRoles,
        search: parsed.data.orgQ,
        page: parsed.data.orgPage,
      }),
    ]);

    return NextResponse.json(
      {
        ...baseEnvelope,
        authorizedOrganizations,
        ...overview,
      },
      { headers: NO_STORE_HEADERS },
    );
  } catch {
    return NextResponse.json(
      { error: "ANALYTICS_UNAVAILABLE" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }
}
