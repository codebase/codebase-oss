'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Card, Text, Stack, Group, Checkbox, Radio, Button, TextInput } from '@mantine/core';
import { IconAlertCircle, IconArrowBackUp, IconCheck, IconEdit, IconRefresh } from '@tabler/icons-react';

interface QuestionOption {
  id: string;
  label: string;
  description?: string;
}

interface Question {
  id: string;
  question: string;
  options: QuestionOption[];
  allowMultiple: boolean;
  required: boolean;
  type?: string;
}

interface InteractiveQuestionsCardProps {
  context: string;
  questions: Question[];
  onSubmit: (answers: Record<string, string[]>) => void;
  isDark: boolean;
  canFinish?: boolean;
  onSkip?: (answers: Record<string, string[]>) => void;
  canGoBack?: boolean;
  onBack?: () => void;
  questionNumber?: number;
  disabled?: boolean;
  initialAnswers?: Record<string, string[]>;
}

const OTHER_ID = '__other';

function shouldAllowMultiple(question: Question): boolean {
  const questionType = question.type?.toLowerCase();
  if (question.allowMultiple || questionType === 'checkbox' || questionType === 'multiselect') {
    return true;
  }

  const text = question.question.toLowerCase();
  if (text.includes('check all that apply') || text.includes('select all that apply')) {
    return true;
  }

  const looksLikeVideoCategories =
    /\bvideos?\b/.test(text) && /\bcategor(?:y|ies)\b/.test(text);
  const asksForPluralChoices =
    /\bwhich\b/.test(text) &&
    /\b(categories|features|sections|integrations|platforms|formats|items|content types)\b/.test(text);

  return looksLikeVideoCategories || asksForPluralChoices;
}

function splitInitialAnswers(initialAnswers?: Record<string, string[]>) {
  const answers: Record<string, string[]> = {};
  const otherText: Record<string, string> = {};

  for (const [questionId, selected] of Object.entries(initialAnswers || {})) {
    answers[questionId] = selected.map((value) => {
      if (value.startsWith(`${OTHER_ID}:`)) {
        otherText[questionId] = value.slice(`${OTHER_ID}:`.length);
        return OTHER_ID;
      }
      return value;
    });
  }

  return { answers, otherText };
}

export function InteractiveQuestionsCard({
  context,
  questions,
  onSubmit,
  isDark,
  canFinish,
  onSkip,
  canGoBack,
  onBack,
  questionNumber,
  disabled,
  initialAnswers,
}: InteractiveQuestionsCardProps) {
  const normalizedInitial = useMemo(() => splitInitialAnswers(initialAnswers), [initialAnswers]);
  const [answers, setAnswers] = useState<Record<string, string[]>>(normalizedInitial.answers);
  const [otherText, setOtherText] = useState<Record<string, string>>(normalizedInitial.otherText);
  const [error, setError] = useState<string | null>(null);
  const optionRefs = useRef<Record<string, (HTMLDivElement | null)[]>>({});
  const headingIdPrefix = useId();

  useEffect(() => {
    setAnswers(normalizedInitial.answers);
    setOtherText(normalizedInitial.otherText);
    setError(null);
  }, [normalizedInitial]);

  const handleOptionToggle = useCallback(
    (questionId: string, optionId: string, allowMultiple: boolean) => {
      setError(null);
      setAnswers((prev) => {
        const current = prev[questionId] || [];
        if (!allowMultiple) return { ...prev, [questionId]: [optionId] };
        if (current.includes(optionId)) {
          return { ...prev, [questionId]: current.filter((id) => id !== optionId) };
        }
        // Selecting a regular option clears any prior Other selection.
        const filtered = optionId !== OTHER_ID ? current.filter((id) => id !== OTHER_ID) : current;
        return { ...prev, [questionId]: [...filtered, optionId] };
      });
    },
    [],
  );

  const handleKeyDown = useCallback(
    (
      e: React.KeyboardEvent,
      questionId: string,
      optionIndex: number,
      totalOptions: number,
      optionId: string,
      allowMultiple: boolean,
    ) => {
      switch (e.key) {
        case 'ArrowDown':
        case 'ArrowRight': {
          e.preventDefault();
          const next = (optionIndex + 1) % totalOptions;
          optionRefs.current[questionId]?.[next]?.focus();
          break;
        }
        case 'ArrowUp':
        case 'ArrowLeft': {
          e.preventDefault();
          const prev = (optionIndex - 1 + totalOptions) % totalOptions;
          optionRefs.current[questionId]?.[prev]?.focus();
          break;
        }
        case 'Enter':
        case ' ':
          e.preventDefault();
          handleOptionToggle(questionId, optionId, allowMultiple);
          break;
      }
    },
    [handleOptionToggle],
  );

  const finalAnswers = () => {
    const finalAnswers: Record<string, string[]> = {};
    for (const [qId, selected] of Object.entries(answers)) {
      finalAnswers[qId] = selected.map((s) =>
        s === OTHER_ID && otherText[qId]?.trim() ? `${OTHER_ID}:${otherText[qId].trim()}` : s,
      );
    }
    return finalAnswers;
  };

  const handleSubmit = () => {
    // Validate: every question needs at least one answer.
    const unanswered = questions.find((q) => !answers[q.id] || answers[q.id]?.length === 0);
    if (unanswered) {
      setError('Please select an answer for every question.');
      return;
    }
    // Validate: Other requires custom text.
    const missingOther = questions.find(
      (q) => answers[q.id]?.includes(OTHER_ID) && !otherText[q.id]?.trim(),
    );
    if (missingOther) {
      setError('Please type your custom answer for the "Other" option.');
      return;
    }

    setError(null);
    onSubmit(finalAnswers());
  };

  const handleReset = () => {
    setAnswers({});
    setOtherText({});
    setError(null);
  };

  const hasAnswer = questions.every((q) => (answers[q.id]?.length ?? 0) > 0);

  const hoverBg = isDark ? '#151515' : '#f0f0f0';
  const focusRing = isDark ? 'rgba(99, 102, 241, 0.5)' : 'rgba(59, 130, 246, 0.4)';

  return (
    <Card
      data-testid="qa-questions"
      shadow="sm"
      padding={10}
      radius={8}
      style={
        {
          width: '100%',
          backgroundColor: isDark ? 'rgba(22, 22, 22, 0.55)' : 'rgba(240, 240, 240, 0.6)',
          border: isDark ? '1px solid rgba(255, 255, 255, 0.06)' : '1px solid rgba(0, 0, 0, 0.08)',
          color: isDark ? '#e5e5e5' : '#171717',
          backdropFilter: 'blur(12px) saturate(1.3) brightness(1.05)',
          WebkitBackdropFilter: 'blur(12px) saturate(1.3) brightness(1.05)',
          boxShadow: isDark
            ? '0 2px 8px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.04)'
            : '0 2px 8px rgba(0, 0, 0, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.8)',
          '--iq-option-hover-bg': hoverBg,
          '--iq-option-focus-ring': focusRing,
        } as React.CSSProperties
      }
    >
      <Text
        size="10px"
        fw={600}
        c={isDark ? '#737373' : '#a3a3a3'}
        mb={4}
        tt="uppercase"
        style={{ letterSpacing: '0.05em' }}
      >
        {questionNumber ? `Question ${questionNumber}` : 'Project Setup'}
      </Text>

      <Text size="11px" mb={8} c={isDark ? '#a3a3a3' : '#525252'} style={{ lineHeight: 1.4 }}>
        {context}
      </Text>

      {/* Question content is greyed when the card is locked (an answer
          was submitted), but the action bar below stays interactive so
          the user can still re-ask or jump back. */}
      <Stack
        gap={12}
        style={disabled ? { opacity: 0.5, pointerEvents: 'none' } : undefined}
      >
        {questions.map((question) => {
          const allowMultiple = shouldAllowMultiple(question);
          const validOptions = question.options.filter(
            (opt) => opt && typeof opt === 'object' && opt.label && opt.label.trim().length > 0,
          );
          const allOptions: QuestionOption[] = [
            ...validOptions,
            { id: OTHER_ID, label: 'Other (tell me instead)', description: 'Type your own answer' },
          ];
          const isOtherSelected = answers[question.id]?.includes(OTHER_ID) || false;
          const headingId = `${headingIdPrefix}-${question.id}`;
          const groupRole = allowMultiple ? 'group' : 'radiogroup';

          if (!optionRefs.current[question.id]) {
            optionRefs.current[question.id] = [];
          }

          return (
            <Stack key={question.id} gap={4}>
              <Text id={headingId} fw={600} size="12px" style={{ lineHeight: 1.35 }}>
                {question.question}
              </Text>
              {allowMultiple && (
                <Text size="10px" c={isDark ? '#525252' : '#a3a3a3'} fs="italic">
                  Check all that apply
                </Text>
              )}

              <Stack gap={3} pl={4} role={groupRole} aria-labelledby={headingId}>
                {allOptions.map((option, optIdx) => {
                  const isSelected = answers[question.id]?.includes(option.id) || false;
                  const itemRole = allowMultiple ? 'checkbox' : 'radio';

                  return (
                    <Card
                      key={option.id}
                      className="iq-option"
                      ref={(el) => {
                        const arr = optionRefs.current[question.id];
                        if (arr) arr[optIdx] = el;
                      }}
                      padding={6}
                      radius={6}
                      tabIndex={0}
                      role={itemRole}
                      aria-checked={isSelected}
                      style={{
                        backgroundColor: isSelected
                          ? isDark
                            ? '#111'
                            : '#dbeafe'
                          : isDark
                            ? '#111'
                            : '#eef0f4',
                        border: isSelected
                          ? isDark
                            ? '1px solid #1a2a40'
                            : '1px solid #93c5fd'
                          : isDark
                            ? '1px solid #2a2a2a'
                            : '1px solid #d4d4d4',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                      onClick={() =>
                        handleOptionToggle(question.id, option.id, allowMultiple)
                      }
                      onKeyDown={(e) =>
                        handleKeyDown(
                          e,
                          question.id,
                          optIdx,
                          allOptions.length,
                          option.id,
                          allowMultiple,
                        )
                      }
                    >
                      <Group gap={6} wrap="nowrap">
                        {allowMultiple ? (
                          <Checkbox
                            checked={isSelected}
                            onChange={() => {}}
                            size="xs"
                            tabIndex={-1}
                            aria-hidden
                            styles={{ input: { cursor: 'pointer', pointerEvents: 'none' } }}
                          />
                        ) : (
                          <Radio
                            checked={isSelected}
                            onChange={() => {}}
                            size="xs"
                            tabIndex={-1}
                            aria-hidden
                            styles={{ radio: { cursor: 'pointer', pointerEvents: 'none' } }}
                          />
                        )}

                        <Stack gap={0} style={{ flex: 1 }}>
                          <Text size="11px" fw={500} c={isDark ? '#d4d4d4' : '#262626'}>
                            {option.id === OTHER_ID && (
                              <IconEdit
                                size={10}
                                style={{ marginRight: 3, verticalAlign: 'middle', opacity: 0.5 }}
                              />
                            )}
                            {option.label}
                          </Text>
                          {option.description && (
                            <Text size="10px" c={isDark ? '#737373' : '#a3a3a3'}>
                              {option.description}
                            </Text>
                          )}
                        </Stack>

                        {isSelected && (
                          <IconCheck size={14} style={{ opacity: 0.8, flexShrink: 0 }} />
                        )}
                      </Group>
                    </Card>
                  );
                })}

                {isOtherSelected && (
                  <TextInput
                    placeholder="Type your answer..."
                    value={otherText[question.id] || ''}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const val = e.currentTarget.value;
                      setError(null);
                      setOtherText((prev) => ({
                        ...prev,
                        [question.id]: val,
                      }));
                    }}
                    autoFocus
                    size="xs"
                    aria-label={`Custom answer for ${question.question}`}
                    styles={{
                      input: {
                        fontSize: '11px',
                        backgroundColor: isDark ? '#0a0a0a' : '#fff',
                        border: isDark ? '1px solid #222' : '1px solid #d4d4d4',
                        color: isDark ? '#e5e5e5' : '#171717',
                      },
                    }}
                  />
                )}
              </Stack>
            </Stack>
          );
        })}
      </Stack>

      {error && (
        <Group
          gap={6}
          mt={8}
          role="alert"
          aria-live="polite"
          style={{
            padding: '6px 10px',
            borderRadius: 6,
            backgroundColor: isDark ? 'rgba(239, 68, 68, 0.08)' : 'rgba(239, 68, 68, 0.06)',
            border: '1px solid rgba(239, 68, 68, 0.35)',
          }}
        >
          <IconAlertCircle size={13} color="#ef4444" style={{ flexShrink: 0 }} />
          <Text size="11px" c={isDark ? '#fca5a5' : '#b91c1c'}>
            {error}
          </Text>
        </Group>
      )}

      <Group
        justify="space-between"
        mt={8}
        pt={6}
        style={{ borderTop: isDark ? '1px solid #1a1a1a' : '1px solid #e5e5e5' }}
      >
        {disabled ? (
          // Locked card (answer already submitted). The active-mode buttons
          // (Reset / Skip / Continue) don't apply; surface a clear "Re-ask"
          // affordance instead so the user can change their mind or fix a
          // mis-click without hunting for the underlying chat history.
          <>
            <Group gap="xs">
              {onBack && (
                <Button
                  variant="subtle"
                  color="gray"
                  size="xs"
                  leftSection={<IconEdit size={14} />}
                  onClick={onBack}
                >
                  Re-ask
                </Button>
              )}
            </Group>
            <Text size="10px" c={isDark ? '#525252' : '#a3a3a3'}>
              Answer locked — re-ask to change it
            </Text>
          </>
        ) : (
          <>
            <Group gap="xs">
              {canGoBack && onBack && (
                <Button
                  variant="subtle"
                  color="gray"
                  size="xs"
                  leftSection={<IconArrowBackUp size={14} />}
                  onClick={onBack}
                >
                  Back
                </Button>
              )}
              <Button
                variant="subtle"
                color="gray"
                size="xs"
                leftSection={<IconRefresh size={14} />}
                onClick={handleReset}
              >
                Reset
              </Button>
              {canFinish && onSkip && (
                <Button variant="subtle" color="gray" size="xs" onClick={() => onSkip(finalAnswers())}>
                  Skip to build
                </Button>
              )}
            </Group>

            <Button
              variant={isDark ? 'white' : 'filled'}
              color="dark"
              size="xs"
              disabled={!hasAnswer}
              onClick={handleSubmit}
            >
              Continue
            </Button>
          </>
        )}
      </Group>
    </Card>
  );
}
