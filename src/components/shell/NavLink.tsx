"use client";

import Link, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";

function PendingMarker() {
  const { pending } = useLinkStatus();
  return pending ? <span hidden data-nav-pending /> : null;
}

/** Let Next own pending state, including interruptions and modified clicks. */
export function NavLink({ children, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link {...props} data-nav-link>
      {children}
      <PendingMarker />
    </Link>
  );
}
