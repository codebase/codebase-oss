'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  IconArrowRight,
  IconChevronDown,
  IconCpu,
  IconFile,
  IconPaperclip,
  IconSparkles,
  IconX,
} from '@tabler/icons-react';
import { Loader } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { getBackendHttpBase } from '@/lib/backend';
import { uploadFiles } from '@/lib/fileAttachment';
import {
  CREATE_STARTING_POINTS,
  buildCreateAgentPrompt,
  createHandoffStorageKey,
  createLookById,
  resolveCreateStartingPointPin,
  createStartingPointById,
  type CreateLookId,
  type CreateStartingPointId,
} from '@/lib/createDraft';
import { modelItemLabel, useModels } from '@/app/(app)/workspace/hooks/useModels';
import { useSuggestions } from '@/app/(app)/workspace/hooks/useSuggestions';
import { TextType } from '@/components/effects';
import { CreateOptionsMenu } from './CreateOptionsMenu';
import { STARTING_POINT_ICONS } from './startingPointIcons';

const MAX_REFERENCES = 5;
/** The endpoint rejects anything shorter. */
const MIN_ENHANCE_LENGTH = 3;
/** The real examples the Type picker inserts, reused as the typed hint so
 *  it previews what the tool can actually do rather than invented copy. */
const PLACEHOLDER_IDEAS = CREATE_STARTING_POINTS.map((point) => point.example);
const BRIEF_LABEL = 'Describe the app you want to build';

export function useCreateComposer() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [brief, setBrief] = useState('');
  const [lookId, setLookId] = useState<CreateLookId>('auto');
  const [startingPointId, setStartingPointId] = useState<CreateStartingPointId>('blank');
  const [referenceFiles, setReferenceFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [enhancing, setEnhancing] = useState(false);

  // The model has to be chosen here, not in the workspace: the handoff
  // auto-starts the build on arrival, so the workspace picker mounts too late
  // to affect it. `models.list` is a public tRPC procedure, so this works
  // while signed out — which /create has to.
  const { groupedModelData, selectedModel, setSelectedModel } = useModels();
  const modelLabel = useMemo(() => {
    for (const group of groupedModelData) {
      const match = group.items.find((item) => item.value === selectedModel);
      if (match) return match.label;
    }
    return '';
  }, [groupedModelData, selectedModel]);

  const suggestions = useSuggestions(4);

  const selectedLook = useMemo(() => createLookById(lookId), [lookId]);
  const selectedStartingPoint = useMemo(
    () => createStartingPointById(startingPointId),
    [startingPointId],
  );

  const chooseStartingPoint = (id: CreateStartingPointId, example?: string) => {
    setStartingPointId(id);
    if (!brief.trim() && example) setBrief(example);
  };

  const handleReferences = (files: FileList | null) => {
    if (!files) return;

    const incomingFiles = Array.from(files);
    setReferenceFiles((current) => {
      if (current.length + incomingFiles.length > MAX_REFERENCES) {
        notifications.show({
          color: 'yellow',
          title: 'Reference limit reached',
          message: `Create accepts up to ${MAX_REFERENCES} references at a time.`,
        });
      }
      return [...current, ...incomingFiles].slice(0, MAX_REFERENCES);
    });

    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeReference = (index: number) => {
    setReferenceFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
  };

  // Same /api/enhance-prompt endpoint the workspace composer uses. The result
  // replaces the brief in place so it can still be edited before building.
  const enhanceBrief = async () => {
    const trimmed = brief.trim();
    if (trimmed.length < MIN_ENHANCE_LENGTH || enhancing || submitting) return;

    setEnhancing(true);
    try {
      const response = await fetch(`${getBackendHttpBase()}/api/enhance-prompt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: trimmed }),
      });

      // The route is authed, and Create is reachable while signed out — say so
      // rather than surfacing a bare 401.
      if (response.status === 401) {
        notifications.show({
          color: 'yellow',
          title: 'Sign in to enhance',
          message: 'Enhancing a brief needs an account. You can still build without it.',
        });
        return;
      }
      if (response.status === 429) {
        notifications.show({
          color: 'yellow',
          title: 'Rate limited',
          message: 'Try again in a minute.',
        });
        return;
      }
      if (!response.ok) {
        notifications.show({
          color: 'red',
          title: 'Enhance unavailable',
          message: `HTTP ${response.status}`,
        });
        return;
      }

      const data = (await response.json()) as { enhanced?: string; skipped?: boolean };
      if (data.skipped || !data.enhanced || data.enhanced === trimmed) {
        notifications.show({
          color: 'gray',
          title: 'Already looks good',
          message: 'No changes suggested.',
        });
        return;
      }
      setBrief(data.enhanced);
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Enhance failed',
        message: error instanceof Error ? error.message : 'Network error',
      });
    } finally {
      setEnhancing(false);
    }
  };

  const handleCreate = async () => {
    const trimmedBrief = brief.trim();
    if (!trimmedBrief || submitting) return;

    setSubmitting(true);
    try {
      const uploadResult = referenceFiles.length
        ? await uploadFiles(referenceFiles)
        : { attachments: [], errors: [] };

      if (uploadResult.errors.length) {
        notifications.show({
          color: 'yellow',
          title: 'Some references were skipped',
          message: uploadResult.errors.map((item) => item.name).join(', '),
        });
      }

      const draftId = crypto.randomUUID();
      const scaffoldId = resolveCreateStartingPointPin(trimmedBrief, startingPointId);
      // The Base recipe rides with its scaffold pin and nowhere else.
      const recipe = scaffoldId ? createStartingPointById(startingPointId).recipe ?? null : null;
      const handoff = {
        version: 1 as const,
        brief: trimmedBrief,
        agentPrompt: buildCreateAgentPrompt(trimmedBrief, lookId, startingPointId),
        lookId,
        startingPointId,
        scaffoldId,
        recipe,
        modelId: selectedModel || null,
        attachments: uploadResult.attachments,
        createdAt: Date.now(),
      };

      sessionStorage.setItem(createHandoffStorageKey(draftId), JSON.stringify(handoff));

      const params = new URLSearchParams({
        create: '1',
        draft: draftId,
      });
      // Blank and briefs with an explicit frontend technology pin nothing, so
      // the backend can resolve the user's actual request before planning.
      if (scaffoldId) {
        params.set('scaffold', scaffoldId);
      }
      router.push(`/workspace/${draftId}?${params.toString()}`);
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Create could not start',
        message: error instanceof Error ? error.message : 'Please try again.',
      });
      setSubmitting(false);
    }
  };

  return {
    brief,
    setBrief,
    lookId,
    setLookId,
    startingPointId,
    chooseStartingPoint,
    referenceFiles,
    selectedLook,
    selectedStartingPoint,
    groupedModelData,
    selectedModel,
    setSelectedModel,
    modelLabel,
    suggestions,
    fileInputRef,
    submitting,
    enhancing,
    handleReferences,
    removeReference,
    enhanceBrief,
    handleCreate,
  };
}

export type CreateComposerController = ReturnType<typeof useCreateComposer>;

interface CreateComposerProps {
  controller: CreateComposerController;
  autoFocus?: boolean;
  className?: string;
  testId?: string;
  /** Off on the marketing homepage, which should not grow a model dropdown. */
  showModelPicker?: boolean;
  showSuggestions?: boolean;
}

export function CreateComposer({
  controller,
  autoFocus = false,
  className = '',
  testId,
  showModelPicker = true,
  showSuggestions = true,
}: CreateComposerProps) {
  const [hintReady, setHintReady] = useState(false);
  useEffect(() => setHintReady(true), []);
  const {
    brief,
    setBrief,
    lookId,
    setLookId,
    startingPointId,
    chooseStartingPoint,
    referenceFiles,
    selectedLook,
    selectedStartingPoint,
    groupedModelData,
    selectedModel,
    setSelectedModel,
    modelLabel,
    suggestions,
    fileInputRef,
    submitting,
    enhancing,
    handleReferences,
    removeReference,
    enhanceBrief,
    handleCreate,
  } = controller;

  const ShapeIcon = STARTING_POINT_ICONS[selectedStartingPoint.icon];
  const shapeChosen = startingPointId !== 'blank';
  const lookChosen = lookId !== 'auto';

  return (
    <>
    <section
      className={`create-composer ${className}`.trim()}
      aria-label="Create a draft"
      data-testid={testId}
    >
      {/* Options live behind a menu, so a committed choice surfaces here as a
          dismissible chip instead of disappearing into a closed dropdown. */}
      {(shapeChosen || lookChosen) && (
        <div className="create-chips" aria-label="Draft options in effect">
          {shapeChosen && (
            <span className="create-chip">
              <ShapeIcon size={13} stroke={1.8} aria-hidden="true" />
              <span>{selectedStartingPoint.label}</span>
              <button
                type="button"
                onClick={() => chooseStartingPoint('blank')}
                aria-label={`Clear the ${selectedStartingPoint.label} type`}
              >
                <IconX size={11} />
              </button>
            </span>
          )}
          {lookChosen && (
            <span className="create-chip">
              <span className="create-look-swatches" aria-hidden="true">
                {selectedLook.swatches.map((color) => (
                  <i key={color} style={{ backgroundColor: color }} />
                ))}
              </span>
              <span>{selectedLook.label}</span>
              <button
                type="button"
                onClick={() => setLookId('auto')}
                aria-label={`Clear the ${selectedLook.label} look`}
              >
                <IconX size={11} />
              </button>
            </span>
          )}
        </div>
      )}

      <div className="create-brief">
      <textarea
        value={brief}
        onChange={(event) => setBrief(event.currentTarget.value)}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
            event.preventDefault();
            void handleCreate();
          }
        }}
        // The typed example hint only exists once JS runs; until then (and for
        // assistive tech always) the field carries a plain instruction.
        placeholder={hintReady ? '' : BRIEF_LABEL}
        aria-label={BRIEF_LABEL}
        rows={4}
        autoFocus={autoFocus}
        // An autofocused free-text field on an origin with saved logins reads
        // to Chrome's password manager as a username box, so it drops the
        // saved-credential list over the composer and the model picker below
        // it. Same opt-out set the workspace composer already carries.
        autoComplete="off"
        data-lpignore="true"
        data-1p-ignore="true"
        data-form-type="other"
        data-bwignore="true"
      />

        {!brief && hintReady && (
          <TextType
            className="create-brief-hint"
            aria-hidden="true"
            text={PLACEHOLDER_IDEAS}
            typingSpeed={38}
            deletingSpeed={18}
            pauseDuration={2400}
            initialDelay={400}
            cursorCharacter="▍"
            cursorClassName="create-brief-caret"
          />
        )}
      </div>

      {referenceFiles.length > 0 && (
        <div className="create-references" aria-label="Attached references">
          {referenceFiles.map((file, index) => (
            <span className="create-reference" key={`${file.name}-${file.lastModified}`}>
              <IconFile size={13} aria-hidden="true" />
              <span>{file.name}</span>
              <button
                type="button"
                onClick={() => removeReference(index)}
                aria-label={`Remove ${file.name}`}
              >
                <IconX size={12} />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="create-composer-footer">
        <div className="create-context-controls">
          <input
            ref={fileInputRef}
            type="file"
            hidden
            multiple
            accept="image/*,.pdf,.txt,.md,.doc,.docx"
            onChange={(event) => handleReferences(event.currentTarget.files)}
          />
          <button
            type="button"
            className="create-icon-button"
            onClick={() => fileInputRef.current?.click()}
            aria-label="Add reference"
            title="Add reference"
          >
            <IconPaperclip size={17} aria-hidden="true" />
          </button>

          {/* Native select behind a styled trigger — the same pattern
              the workspace composer's compact path uses. Deliberately not the
              workspace's Popover variant: that one reads pricing and label maps
              out of WorkspaceProvider, which is not mounted on this route. */}
          {showModelPicker && groupedModelData.length > 0 && (
            <label className="create-model-trigger">
              <IconCpu size={15} stroke={1.8} aria-hidden="true" />
              <span className="create-model-label">{modelLabel || 'Model'}</span>
              <IconChevronDown size={12} stroke={2} aria-hidden="true" />
              <select
                aria-label="AI model"
                value={selectedModel || ''}
                onChange={(event) => setSelectedModel(event.currentTarget.value)}
                disabled={submitting}
              >
                {groupedModelData.flatMap((group) => group.items).map((item) => (
                  <option key={item.value} value={item.value} disabled={item.disabled}>
                    {modelItemLabel(item)}
                  </option>
                ))}
              </select>
            </label>
          )}

          <CreateOptionsMenu controller={controller} />

          {/* Hidden until there is something to enhance, so the idle footer
              stays down to two controls. */}
          {brief.trim().length >= MIN_ENHANCE_LENGTH && (
            <button
              type="button"
              className="create-icon-button create-enhance"
              onClick={() => void enhanceBrief()}
              disabled={enhancing || submitting}
              aria-label="Enhance the brief"
              title="Enhance the brief with AI"
            >
              {enhancing ? <Loader size={13} color="currentColor" /> : <IconSparkles size={16} aria-hidden="true" />}
              <span>{enhancing ? 'Enhancing' : 'Enhance'}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          className="create-submit"
          onClick={() => void handleCreate()}
          disabled={!brief.trim() || submitting}
          title="Start building (⌘↵ / Ctrl+↵)"
          data-testid={testId ? `${testId}-submit` : undefined}
        >
          {submitting ? 'Starting...' : 'Start building'}
          {!submitting && <IconArrowRight size={16} aria-hidden="true" />}
        </button>
      </div>
    </section>

    {/* Sibling of the composer, not a child: these are starting ideas, not
        composer controls, and nesting them grew the card by a whole row. */}
    {showSuggestions && suggestions.length > 0 && (
      <div className="create-suggestions" aria-label="Starting ideas">
        {suggestions.map((suggestion) => (
          <button
            key={suggestion.prompt}
            type="button"
            className="create-suggestion"
            onClick={() => setBrief(suggestion.prompt)}
            title={suggestion.prompt}
          >
            {suggestion.label}
          </button>
        ))}
      </div>
    )}
    </>
  );
}
