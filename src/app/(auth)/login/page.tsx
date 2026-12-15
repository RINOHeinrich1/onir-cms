import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/LoginForm";
import { BrandLogo } from "@/components/layout/BrandLogo";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { LegalFooter } from "@/components/legal/LegalFooter";
import { NO_ORGANIZATION_PATH } from "@/domain/session";
import { getSessionContext } from "@/infrastructure/session/current-user";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Connexion",
};

export default async function LoginPage() {
  const context = await getSessionContext();
  if (context !== null) {
    redirect(
      context.user.mustChangePassword
        ? "/change-password"
        : context.actor.organizationId === null && !context.actor.isSuperAdmin
          ? NO_ORGANIZATION_PATH
          : context.actor.role === "utilisateur_assistant"
            ? "/mes-assistants"
            : "/dashboard",
    );
  }

  const commercial = env("BILLING_ENABLED") === "true";

  return (
    <main className="auth-shell">
      <div className="auth-top">
        <ThemeToggle />
      </div>
      <section className="auth-card">
        <span className="brand brand-logo auth-logo">
          <BrandLogo priority />
        </span>
        <h1>Connexion</h1>
        <p className="hint" style={{ marginBottom: "1.5rem" }}>
          Espace ONIR-CMS
        </p>
        <LoginForm commercial={commercial} />
      </section>
      <LegalFooter className="auth-legal" />
    </main>
  );
}
