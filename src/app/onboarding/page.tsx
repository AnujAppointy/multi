import { AppShell } from "@/components/AppShell";
import { OnboardingForm } from "@/components/OnboardingForm";
import { getSnapshot } from "@/lib/repository";

export default async function OnboardingPage() {
  const snapshot = await getSnapshot();

  return (
    <AppShell>
      <header className="topbar">
        <div>
          <p className="eyebrow">Provider tokens, CLI keys, webhooks</p>
          <h1 className="page-title">Onboard Agent</h1>
        </div>
      </header>
      <OnboardingForm plugins={snapshot.plugins} providerConnections={snapshot.providerConnections} users={snapshot.users} />
    </AppShell>
  );
}
