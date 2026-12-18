"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";

export function FooterNavAccordion({
  id,
  heading,
  links,
}: {
  id: string;
  heading: string;
  links: ReadonlyArray<{ href: string; label: string }>;
}) {
  const [open, setOpen] = useState(false);
  const listId = `${id}-list`;

  return (
    <nav aria-labelledby={id} className="anei-footer-nav-group">
      <h2 id={id} className="anei-footer-nav-heading">
        <button
          type="button"
          className="anei-footer-accordion-btn"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span>{heading}</span>
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={`anei-footer-accordion-chevron ${open ? "is-open" : ""}`}
          />
        </button>
        <span className="anei-footer-desktop-heading">{heading}</span>
      </h2>
      <ul id={listId} className={`anei-footer-links anei-footer-group-list ${open ? "is-open" : ""}`}>
        {links.map((item) => (
          <li key={item.href}>
            <Link href={item.href}>{item.label}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
