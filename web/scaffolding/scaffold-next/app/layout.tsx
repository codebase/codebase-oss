import "styles/tailwind.css"
import type { Metadata } from "next"
import Link from "next/link"

/** Shown in the header and as the tab-title suffix. */
const APP_NAME = "Starter"

export const metadata: Metadata = {
  title: { default: APP_NAME, template: `%s · ${APP_NAME}` },
  description: "A new project.",
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh">
        <header className="bg-background/95 sticky top-0 z-10 border-b backdrop-blur">
          <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
            <Link href="/" className="font-semibold tracking-tight">
              {APP_NAME}
            </Link>
            <nav aria-label="Primary" className="flex items-center gap-1 text-sm">
              <Link
                href="/"
                className="text-muted-foreground hover:bg-muted hover:text-foreground rounded-md px-3 py-2"
              >
                Overview
              </Link>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  )
}
