import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Analyst Agents — Multi-Agent Analytics Assistant",
  description:
    "Ask business questions in plain English over the LATAM Open Lakehouse Gold schema. Orchestrator, SQL, Chart, and Reviewer agents verify every number before streaming.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased min-h-screen bg-slate-950 text-slate-100">
        {children}
      </body>
    </html>
  );
}
