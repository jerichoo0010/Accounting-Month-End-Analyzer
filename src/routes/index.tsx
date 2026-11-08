import { createFileRoute } from "@tanstack/react-router";
import { SessionProvider } from "@/components/session-provider";
import { AppShell } from "@/components/app-shell";
import { PageRouter } from "@/components/page-router";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "CloseFlow AI — Month-End Close" },
      {
        name: "description",
        content:
          "AI-assisted month-end accounting close: document analysis, adjusting journal entries, flagged items, and draft financial statements.",
      },
      { property: "og:title", content: "CloseFlow AI — Month-End Close" },
      {
        property: "og:description",
        content:
          "AI-assisted month-end accounting close: document analysis, adjusting journal entries, flagged items, and draft financial statements.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Index,
});

function Index() {
  return (
    <SessionProvider>
      <AppShell>
        <PageRouter />
      </AppShell>
    </SessionProvider>
  );
}
