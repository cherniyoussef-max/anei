import {
  Award,
  BookOpen,
  Building2,
  CalendarDays,
  Contact,
  FileCheck2,
  GraduationCap,
  IdCard,
  Inbox,
  LayoutDashboard,
  MessageSquare,
  Route,
  Stethoscope,
  UserCheck,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import type { SpaceIconName } from "@/modules/personas/domain/navigation";

const ICON_MAP: Record<SpaceIconName, LucideIcon> = {
  LayoutDashboard,
  Users,
  Contact,
  UserCheck,
  Inbox,
  MessageSquare,
  GraduationCap,
  BookOpen,
  CalendarDays,
  FileCheck2,
  IdCard,
  Award,
  Video,
  Route,
  Stethoscope,
  Building2,
};

export function SpaceNavIcon({
  name,
  size = 19,
  strokeWidth = 1.8,
  className = "",
}: {
  name: SpaceIconName;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const IconComp = ICON_MAP[name] ?? LayoutDashboard;
  return <IconComp size={size} strokeWidth={strokeWidth} className={className} aria-hidden="true" />;
}
