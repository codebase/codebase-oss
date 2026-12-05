import { Checklist } from "@/components/checklist";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemeToggle } from "@/components/theme-toggle";

/** Shown in the header; the browser tab title lives in index.html. */
const APP_NAME = "Starter";

function App() {
  return (
    <ThemeProvider defaultTheme="system" storageKey="theme">
      <header className="sticky top-0 z-10 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
          <a href="#overview" className="font-semibold tracking-tight">
            {APP_NAME}
          </a>
          <ThemeToggle />
        </div>
      </header>
      <main id="overview" className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="text-muted-foreground">Work in progress across the team.</p>
        </div>
        <Checklist />
      </main>
    </ThemeProvider>
  );
}

export default App;
