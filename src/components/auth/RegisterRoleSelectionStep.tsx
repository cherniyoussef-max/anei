"use client";

import Image from "next/image";
import type { Locale } from "@/types";
import { GoogleMark } from "@/components/auth/GoogleMark";
import type { ProfileTypeChoice, ProfileTypeItem } from "@/components/auth/RegisterWizard";
import { DirectionalIcon } from "@/components/ui/Icon";
import { ArrowRight, Check } from "lucide-react";

interface RegisterRoleSelectionStepProps {
  locale: Locale;
  selectedRole: ProfileTypeChoice;
  onSelectRole: (role: ProfileTypeChoice) => void;
  onContinue: () => void;
  profiles: ProfileTypeItem[];
  googleConfigured?: boolean;
  onGoogleSignIn: () => void;
  googleLoading?: boolean;
  loading?: boolean;
}

export function RegisterRoleSelectionStep({
  locale, selectedRole, onSelectRole, onContinue, profiles,
  googleConfigured = false, onGoogleSignIn, googleLoading = false, loading = false,
}: RegisterRoleSelectionStepProps) {
  const ar = locale === "ar";
  const selected = profiles.find(profile => profile.id === selectedRole);

  return (
    <div className="anei-auth-selection">
      <fieldset className="anei-auth-role-grid">
        <legend className="sr-only">{ar ? "نوع الحساب" : "Type de profil"}</legend>
        {profiles.map(profile => {
          const Icon = profile.icon;
          const id = `register-profile-${profile.id}`;
          return (
            <label className="anei-auth-role" data-role={profile.id} key={profile.id}>
              <input className="sr-only" type="radio" name="register-profile" value={profile.id}
                checked={selectedRole === profile.id} onChange={() => onSelectRole(profile.id)}
                aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} />
              <span className="anei-auth-role-media">
                <Image src={profile.image} alt="" fill sizes="(max-width: 600px) 112px, (max-width: 950px) 44vw, 340px" />
              </span>
              <span className="anei-auth-role-body">
                <span className="anei-auth-role-icon"><Icon size={19} strokeWidth={1.7} aria-hidden="true" /></span>
                <span className="anei-auth-role-title" id={`${id}-title`}>{ar ? profile.titleAr : profile.titleFr}</span>
                <span className="anei-auth-role-description" id={`${id}-description`}>{ar ? profile.descriptionAr : profile.descriptionFr}</span>
              </span>
              <span className="anei-auth-role-indicator" aria-hidden="true"><Check size={15} strokeWidth={2.4} /></span>
            </label>
          );
        })}
      </fieldset>

      <div className="anei-auth-selection-actions">
        {googleConfigured && (
          <button type="button" className="anei-auth-google" onClick={onGoogleSignIn} disabled={loading || googleLoading}>
            <GoogleMark size={18} />
            {googleLoading ? ar ? "جارٍ الاتصال…" : "Connexion en cours…"
              : ar ? "التسجيل باستخدام Google" : "S’inscrire avec Google"}
          </button>
        )}
        <div className="anei-auth-selection-continue">
          <span aria-live="polite">{selected && (ar ? selected.titleAr : selected.titleFr)}</span>
          <button type="button" className="anei-auth-primary" onClick={onContinue} disabled={loading || googleLoading}>
            {ar ? "متابعة" : "Continuer"}
            <DirectionalIcon icon={ArrowRight} size={17} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
