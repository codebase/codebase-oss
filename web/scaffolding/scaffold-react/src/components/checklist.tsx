import { useState } from "react";

import { Button } from "@/components/ui/button";

type Item = { id: number; title: string; done: boolean };

const SEED: Item[] = [
  { id: 1, title: "Write the onboarding checklist", done: false },
  { id: 2, title: "Review the pricing page copy", done: false },
  { id: 3, title: "Rotate the staging credentials", done: true },
];

/**
 * Example feature built from the shipped primitives: tokenised surfaces,
 * the Button component, native form controls and local state. Replace it
 * with the product's first real screen.
 */
export function Checklist() {
  const [items, setItems] = useState<Item[]>(SEED);
  const [draft, setDraft] = useState("");
  const remaining = items.filter((item) => !item.done).length;

  const add = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = draft.trim();
    if (!title) return;
    setItems((prev) => [...prev, { id: Date.now(), title, done: false }]);
    setDraft("");
  };

  const toggle = (id: number) =>
    setItems((prev) => prev.map((item) => (item.id === id ? { ...item, done: !item.done } : item)));

  return (
    <section aria-labelledby="checklist-heading" className="grid gap-6 md:grid-cols-[1fr_280px]">
      <div className="rounded-lg border bg-card text-card-foreground shadow-sm">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <h2 id="checklist-heading" className="text-lg font-semibold">
            Checklist
          </h2>
          <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
            {remaining} open
          </span>
        </div>
        <ul className="divide-y">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 px-5 py-3">
              <input
                id={`item-${item.id}`}
                type="checkbox"
                checked={item.done}
                onChange={() => toggle(item.id)}
                className="size-4 accent-primary"
              />
              <label
                htmlFor={`item-${item.id}`}
                className={item.done ? "text-muted-foreground line-through" : "text-foreground"}
              >
                {item.title}
              </label>
            </li>
          ))}
        </ul>
        <form onSubmit={add} className="flex gap-2 border-t px-5 py-4">
          <label htmlFor="new-item" className="sr-only">
            New item
          </label>
          <input
            id="new-item"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Add an item"
            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <Button type="submit" disabled={!draft.trim()}>
            Add
          </Button>
        </form>
      </div>
      <aside className="grid gap-4 self-start sm:grid-cols-2 md:grid-cols-1">
        <Stat label="Open" value={remaining} />
        <Stat label="Done" value={items.length - remaining} />
      </aside>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border bg-card px-5 py-4 text-card-foreground">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}
