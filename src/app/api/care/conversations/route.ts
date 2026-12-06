import { NextResponse } from "next/server";
import { getFreshSession } from "@/server/auth/session";
import { getCareConversationsForUser } from "@/server/queries/care-messaging";

export async function GET() {
  const session = await getFreshSession();
  if (!session) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }

  const conversations = await getCareConversationsForUser(session.user.id);
  return NextResponse.json({ conversations });
}
