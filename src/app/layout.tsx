import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Multigents",
  description: "A live coordination layer for developer-owned AI agents."
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
