import { AppShell } from "@/components/AppShell";
import { PermissionConsole } from "@/components/PermissionConsole";
import { getSnapshot } from "@/lib/repository";

export default async function PermissionsPage() {
  const snapshot = await getSnapshot();

  return (
    <AppShell>
      <header className="topbar">
        <div>
          <p className="eyebrow">Owner-first control</p>
          <h1 className="page-title">Permissions</h1>
        </div>
      </header>
      <PermissionConsole initialSnapshot={snapshot} />
    </AppShell>
  );
}
