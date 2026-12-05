import type { Message } from '../../types';

/** Legacy reconnects saved the same completion repeatedly, without stable IDs. */
export function dedupeAdjacentAssistantReplies(messages: Message[]): Message[] {
  const unique = messages.filter((message, index) => {
    const previous = messages[index - 1];
    return !(message.role === 'assistant' && previous?.role === 'assistant'
      && message.content.trim() && !message.content.trimStart().startsWith('{')
      && message.content === previous.content);
  });
  return unique.length === messages.length ? messages : unique;
}
