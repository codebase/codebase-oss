import type { Metadata } from "next"
import { Button } from "components/Button/Button"
import { Checklist } from "components/Checklist/Checklist"

export const metadata: Metadata = {
  title: "Overview",
}

export default function Page() {
  return (
    <main id="main" className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="text-muted-foreground">Work in progress across the team.</p>
        </div>
        <Button href="#new-item" size="sm">
          New item
        </Button>
      </div>
      <Checklist />
    </main>
  )
}
