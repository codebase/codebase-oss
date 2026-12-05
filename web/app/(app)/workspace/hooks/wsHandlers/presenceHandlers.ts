/**
 * Q-55: WS message handlers for multiplayer presence, annotations, and tasks.
 */
import type { WsPayload } from './types';

export interface PresenceHandlers {
  handlePresenceSync: (data: WsPayload) => void;
  handleUserJoined: (data: WsPayload) => void;
  handleUserLeft: (data: WsPayload) => void;
  handleTypingStart: (data: WsPayload) => void;
  handleTypingStop: (data: WsPayload) => void;
  handleCursorUpdate: (data: WsPayload) => void;
  handlePeerMessage: (data: WsPayload) => void;
  handleBuildAttribution: (data: WsPayload) => void;
  handleFileLock: (data: WsPayload) => void;
  handleFileUnlock: (data: WsPayload) => void;
  handleAnnotationCreated: (data: WsPayload) => void;
  handleAnnotationReply: (data: WsPayload) => void;
  handleAnnotationResolved: (data: WsPayload) => void;
  handleTaskCreated: (data: WsPayload) => void;
  handleTaskUpdated: (data: WsPayload) => void;
  handlePreviewDrawStroke: (data: WsPayload) => void;
  handlePreviewDrawUndo: (data: WsPayload) => void;
  handlePreviewDrawClear: (data: WsPayload) => void;
  handlePreviewVisualEdit: (data: WsPayload) => void;
}

export function dispatchPresenceMessage(
  type: string,
  data: WsPayload,
  handlers: PresenceHandlers,
): boolean {
  switch (type) {
    case 'presence-sync': handlers.handlePresenceSync(data); return true;
    case 'user-joined': handlers.handleUserJoined(data); return true;
    case 'user-left': handlers.handleUserLeft(data); return true;
    case 'typing-start': handlers.handleTypingStart(data); return true;
    case 'typing-stop': handlers.handleTypingStop(data); return true;
    case 'cursor-update': handlers.handleCursorUpdate(data); return true;
    case 'peer-message': handlers.handlePeerMessage(data); return true;
    case 'build-attribution': handlers.handleBuildAttribution(data); return true;
    case 'file-lock': handlers.handleFileLock(data); return true;
    case 'file-unlock': handlers.handleFileUnlock(data); return true;
    case 'annotation-created': handlers.handleAnnotationCreated(data); return true;
    case 'annotation-reply': handlers.handleAnnotationReply(data); return true;
    case 'annotation-resolved': handlers.handleAnnotationResolved(data); return true;
    case 'task-created': handlers.handleTaskCreated(data); return true;
    case 'task-updated': handlers.handleTaskUpdated(data); return true;
    case 'preview-draw-stroke': handlers.handlePreviewDrawStroke(data); return true;
    case 'preview-draw-undo': handlers.handlePreviewDrawUndo(data); return true;
    case 'preview-draw-clear': handlers.handlePreviewDrawClear(data); return true;
    case 'preview-visual-edit': handlers.handlePreviewVisualEdit(data); return true;
    default: return false;
  }
}
