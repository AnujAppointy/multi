import Link from "next/link";
import { Bot, Cable, KeyRound, MessageSquareText, Network, Radar, ShieldCheck } from "lucide-react";

const nav = [
  { href: "/", label: "Awareness", icon: Radar },
  { href: "/workbench", label: "Workbench", icon: MessageSquareText },
  { href: "/#map", label: "Live Map", icon: Network }
];

const advancedNav = [
  { href: "/onboarding", label: "Onboarding", icon: Cable },
  { href: "/plugins", label: "Plugins", icon: Bot },
  { href: "/settings/permissions", label: "Permissions", icon: ShieldCheck }
];

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Link className="brand" href="/">
          <span className="brand-mark">
            <KeyRound size={19} />
          </span>
          <span>
            <h1 className="brand-title">Multigents</h1>
            <p className="brand-subtitle">Agent neighborhood</p>
          </span>
        </Link>
        <nav className="nav">
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href}>
                <Icon size={17} />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <details className="nav-advanced">
          <summary>Advanced</summary>
          <nav className="nav">
            {advancedNav.map((item) => {
              const Icon = item.icon;
              return (
                <Link key={item.href} href={item.href}>
                  <Icon size={17} />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </details>
      </aside>
      <main className="shell-main">{children}</main>
    </div>
  );
}
