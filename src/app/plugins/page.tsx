import { AppShell } from "@/components/AppShell";
import { ProviderPluginsConsole } from "@/components/ProviderPluginsConsole";
import { getSnapshot } from "@/lib/repository";

export default async function PluginsPage() {
  const snapshot = await getSnapshot();

  return (
    <AppShell>
      <header className="topbar">
        <div>
          <p className="eyebrow">Provider auth, CLI keys, API keys</p>
          <h1 className="page-title">Provider Plugins</h1>
        </div>
      </header>
      <ProviderPluginsConsole initialSnapshot={snapshot} />
    </AppShell>
  );
}
