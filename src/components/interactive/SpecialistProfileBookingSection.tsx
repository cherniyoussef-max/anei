import type { ComponentProps } from "react";
import { AvsProfileBookingSection } from "@/components/interactive/AvsProfileBookingSection";

type Booking = ComponentProps<typeof AvsProfileBookingSection>;

export function SpecialistProfileBookingSection(props: Booking) {
  return <AvsProfileBookingSection {...props} />;
}
