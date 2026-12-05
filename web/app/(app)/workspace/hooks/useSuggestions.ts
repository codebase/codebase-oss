"use client";

import { useEffect, useState, useRef } from "react";
import { useLocale } from "next-intl";
import {
  pickSuggestions,
  shuffleSuggestions,
  labelFromPrompt,
  type Suggestion,
} from "../suggestionPool";

/**
 * Return `count` suggestion prompts for the workspace starter chips.
 *
 * Source of truth: `/api/skills?surface=starter` — each starter skill
 * declares 0..N `starter_prompts` in its SKILL.md frontmatter. We flatten
 * them all into one pool and randomly sample.
 *
 * On first render (SSR-safe) and until the fetch completes, fall back to
 * the local static pool so the UI is never empty.
 *
 * Replaces the previous Convex-backed pool of 11k machine-generated prompts,
 * which was removed because its prompts produced broken builds.
 */
type SkillSummary = {
  name: string;
  starterPrompts?: string[];
  scaffolds?: string[];
};

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/**
 * Interleave one prompt per skill before taking a second from any, so a skill
 * declaring four starter prompts cannot supply every chip. Six of the skills
 * declare four each, and a flat take of the first four filled the whole row
 * with one skill's prompts — four ways to add auth and nothing else.
 */
function roundRobin(groups: string[][]): string[] {
  const out: string[] = [];
  const deepest = groups.reduce((max, group) => Math.max(max, group.length), 0);
  for (let i = 0; i < deepest; i++) {
    for (const group of groups) {
      if (i < group.length) out.push(group[i]!);
    }
  }
  return out;
}

function toSuggestions(prompts: string[]): Suggestion[] {
  return prompts.map((p) => ({ label: labelFromPrompt(p), prompt: p }));
}

export function useSuggestions(count = 4, scaffold?: string): Suggestion[] {
  const locale = useLocale();
  const [suggestions, setSuggestions] = useState<Suggestion[]>(() =>
    pickSuggestions(count, locale),
  );
  const fetchedRef = useRef(false);

  useEffect(() => {
    if (locale === "fr") {
      setSuggestions(shuffleSuggestions(count, locale));
      return;
    }
    if (fetchedRef.current) return;
    fetchedRef.current = true;

    const glueUrl = scaffold
      ? `/api/glue/starter-prompts?count=${count}&scaffold=${encodeURIComponent(scaffold)}`
      : `/api/glue/starter-prompts?count=${count}`;

    const skillsUrl = scaffold
      ? `/api/skills?surface=starter&scaffold=${encodeURIComponent(scaffold)}`
      : `/api/skills?surface=starter`;

    // Try glue (capability-aware, day-cached) first. Fall back to the
    // static skill pool on miss/empty so chips are never blank.
    const loadFromSkills = () =>
      fetch(skillsUrl)
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { skills?: SkillSummary[] } | null) => {
          if (!data?.skills) return;
          const groups = data.skills
            .map((s) => s.starterPrompts ?? [])
            .filter((prompts) => prompts.length > 0);
          if (groups.length === 0) return;
          // Shuffle which skill leads so returning users see a fresh row, then
          // interleave so the row spans skills rather than exhausting one.
          const balanced = roundRobin(shuffleArray(groups));
          setSuggestions(toSuggestions(balanced.slice(0, count)));
        })
        .catch(() => {});

    fetch(glueUrl)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { prompts?: string[] } | null) => {
        if (data?.prompts && data.prompts.length > 0) {
          // Glue returns a flat list with no skill attribution, so it cannot be
          // interleaved — but taking the first N let one skill's block, which
          // happens to sort first, own the entire row. Shuffle instead.
          setSuggestions(toSuggestions(shuffleArray(data.prompts).slice(0, count)));
          return;
        }
        return loadFromSkills();
      })
      .catch(loadFromSkills);
  }, [count, locale, scaffold]);

  return suggestions;
}
