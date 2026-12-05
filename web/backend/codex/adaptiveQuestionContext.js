import { routingOf } from '../services/scaffoldRegistry.js';

/**
 * Tell the question generator the starter is already fixed, so it asks about
 * the product instead of the framework. The label is the scaffold's catalog
 * label from its manifest; an unknown id adds no constraint.
 */
export function scaffoldQuestionContext(scaffoldId) {
  const label = routingOf(scaffoldId)?.label;
  if (!label) return '';

  return `Selected starter: ${label} (${scaffoldId}). This choice is already fixed.
- NEVER ask which framework, build tool, language, package manager, or starter to use.
- Do not offer alternatives to the selected starter.
- Ask only about product, content, interaction, or visual decisions that the user has not already specified.`;
}
