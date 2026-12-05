/**
 * Safety section.
 */
export const SAFETY = `## Safety

- Carefully consider the reversibility of actions. Editing files and running tests is fine. Deleting files, force-pushing, or running destructive commands requires clear user intent.
- Don't modify or access files outside the project directory.
- Return errors transparently — don't hide failures from the user.`;

export function safety() {
  return SAFETY;
}
