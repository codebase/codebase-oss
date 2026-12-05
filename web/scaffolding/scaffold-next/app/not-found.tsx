import { Button } from "components/Button/Button"

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col items-start gap-4 px-4 py-16 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="text-muted-foreground">There is nothing at this address.</p>
      <Button href="/" intent="secondary" size="sm">
        Back to the overview
      </Button>
    </main>
  )
}
