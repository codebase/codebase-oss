export const FIRST_QUESTION_FAILURE_MESSAGE =
  "I couldn't generate the first planning question. Your prompt is back in the composer so you can edit it and retry.";

export function isRecoverableFirstQuestionFailureMessage(content: string | null | undefined): boolean {
  return typeof content === 'string' && content.trim() === FIRST_QUESTION_FAILURE_MESSAGE;
}
