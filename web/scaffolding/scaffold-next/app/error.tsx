"use client"

import { Button } from "components/Button/Button"

/** App Router error boundary for the root segment. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col items-start gap-4 px-4 py-16 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="text-muted-foreground">{error.message || "The page could not be rendered."}</p>
      <Button onClick={reset} size="sm">
        Try again
      </Button>
    </main>
  )
}
