'use client';

import { useState, useEffect, useRef } from 'react';
import { trpc } from '@/lib/trpc';
import { rateLimitBackoffMs } from '@/lib/rateLimitBackoff';
import { pruneSessionCaches } from '../utils';

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
}

export interface GroupedModelItem {
  value: string;
  label: string;
  /** The provider's account just failed (expired plan, no credit); shown, not selectable. */
  disabled?: boolean;
  unavailableReason?: string;
}

export interface GroupedModelData {
  group: string;
  items: GroupedModelItem[];
}

/** Picker label for an item, with the unavailability reason when there is one. */
export function modelItemLabel(item: GroupedModelItem): string {
  if (!item.disabled) return item.label;
  return `${item.label} — ${(item.unavailableReason || 'Temporarily unavailable').toLowerCase()}`;
}

/**
 * The model to preselect: the saved/preferred one when it can run, otherwise
 * the default, otherwise the first model that is not temporarily unavailable.
 */
export function pickInitialModel(
  modelIds: string[],
  groups: GroupedModelData[],
  candidates: Array<string | null | undefined>,
): string | undefined {
  const disabled = new Set(
    groups.flatMap((g) => g.items.filter((it) => it.disabled).map((it) => it.value)),
  );
  const usable = modelIds.filter((id) => !disabled.has(id));
  for (const candidate of candidates) {
    if (candidate && usable.includes(candidate)) return candidate;
  }
  return usable[0] ?? modelIds[0];
}

export interface UseModelsReturn {
  models: ModelInfo[];
  setModels: React.Dispatch<React.SetStateAction<ModelInfo[]>>;
  groupedModelData: GroupedModelData[];
  setGroupedModelData: React.Dispatch<React.SetStateAction<GroupedModelData[]>>;
  currentModel: string;
  setCurrentModel: React.Dispatch<React.SetStateAction<string>>;
  selectedModel: string;
  setSelectedModel: React.Dispatch<React.SetStateAction<string>>;
  selectedModelRef: React.MutableRefObject<string>;
  sessionModelRestoredRef: React.MutableRefObject<boolean>;
}

const MODELS_POLL_MS = 5_000;

/** Window event a build fires when a provider failed over; the picker refetches. */
export const MODEL_AVAILABILITY_CHANGED_EVENT = 'codebase:model-availability-changed';

/** Retry ordinary failures (backend restarting) but never a 429. */
export function modelsRetry(failureCount: number, error: unknown): boolean {
  return rateLimitBackoffMs(error) === null && failureCount < 5;
}

/** Poll every 5 s until data arrives; after a 429, wait out Retry-After. */
export function modelsRefetchInterval(
  query: { state: { data: unknown; error: unknown } },
): number | false {
  if (query.state.data) return false;
  return Math.max(MODELS_POLL_MS, rateLimitBackoffMs(query.state.error) ?? 0);
}

export function useModels(preferredModel?: string): UseModelsReturn {
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [groupedModelData, setGroupedModelData] = useState<GroupedModelData[]>([]);
  const [currentModel, setCurrentModel] = useState<string>(() => {
    if (typeof window !== 'undefined') return localStorage.getItem('codebase_model') || '';
    return '';
  });
  const [selectedModel, setSelectedModel] = useState<string>(() => {
    if (typeof window !== 'undefined') return localStorage.getItem('codebase_model') || '';
    return '';
  });
  const selectedModelRef = useRef<string>(selectedModel);
  const sessionModelRestoredRef = useRef(false);

  // Fetch models via tRPC — retry aggressively so models appear after backend restart
  const { data, refetch } = trpc.models.list.useQuery({ all: true }, {
    retry: modelsRetry,
    retryDelay: (attempt) => Math.min(1000 * Math.pow(2, attempt), 10000),
    refetchOnWindowFocus: true,
    refetchInterval: modelsRefetchInterval,
    staleTime: 60_000,
  });

  useEffect(() => {
    const onChange = () => { void refetch(); };
    window.addEventListener(MODEL_AVAILABILITY_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(MODEL_AVAILABILITY_CHANGED_EVENT, onChange);
  }, [refetch]);

  // Sync tRPC data to local state when it arrives
  useEffect(() => {
    if (!data) return;
    setModels((data.models as ModelInfo[]) || []);
    // Disambiguate labels that collide across providers — e.g. when both
    // Cerebras and MiniMax list "MiniMax 2.7 Fast", the trigger and
    // dropdown alone can't tell you which provider you're running on.
    // Append " (Provider)" to every instance of a colliding label so both
    // the Select trigger and the option list carry the provider context.
    const groups = (data.groupedModels as GroupedModelData[]) || [];
    const labelCounts = new Map<string, number>();
    for (const g of groups) {
      for (const it of g.items) {
        labelCounts.set(it.label, (labelCounts.get(it.label) ?? 0) + 1);
      }
    }
    const disambiguated: GroupedModelData[] = groups.map((g) => ({
      group: g.group,
      items: g.items.map((it) => (
        (labelCounts.get(it.label) ?? 0) > 1
          ? { ...it, label: `${it.label} (${g.group})` }
          : it
      )),
    }));
    setGroupedModelData(disambiguated);

    if (data.models && data.models.length > 0) {
      const saved = typeof window !== 'undefined' ? localStorage.getItem('codebase_model') : null;
      const modelList = data.models as ModelInfo[];
      const picked = pickInitialModel(
        modelList.map((m) => m.id),
        groups,
        [saved, preferredModel, data.defaultModel],
      );
      if (picked) setSelectedModel(picked);
    }
  }, [data, preferredModel]);

  // Persist selected model to localStorage + ref
  useEffect(() => {
    selectedModelRef.current = selectedModel;
    if (selectedModel) {
      try {
        localStorage.setItem('codebase_model', selectedModel);
      } catch {
        // localStorage full (accumulated session caches) or unavailable.
        // Free space by pruning old session caches, then retry once; if it
        // still fails, drop it silently rather than crashing the workspace.
        pruneSessionCaches();
        try { localStorage.setItem('codebase_model', selectedModel); } catch { /* give up */ }
      }
    }
  }, [selectedModel]);

  return {
    models, setModels,
    groupedModelData, setGroupedModelData,
    currentModel, setCurrentModel,
    selectedModel, setSelectedModel,
    selectedModelRef,
    sessionModelRestoredRef,
  };
}
