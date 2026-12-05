'use client';

import { useState } from 'react';
import { notifications } from '@mantine/notifications';
import { trpc } from '@/lib/trpc';
import { isAnonymousUser } from '../utils';

export interface UsePublishReturn {
  isPublished: boolean;
  setIsPublished: React.Dispatch<React.SetStateAction<boolean>>;
  publishModalOpen: boolean;
  setPublishModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  publishTitle: string;
  setPublishTitle: React.Dispatch<React.SetStateAction<string>>;
  publishDescription: string;
  setPublishDescription: React.Dispatch<React.SetStateAction<string>>;
  isPublishing: boolean;
  setIsPublishing: React.Dispatch<React.SetStateAction<boolean>>;
  /** Open the publish confirmation (the toolbar never publishes in one click). */
  requestPublish: () => void;
  handlePublish: () => Promise<void>;
  handleUnpublish: () => Promise<void>;
}

export function usePublish(
  projectId: string | null,
  userId: string,
  appName: string,
): UsePublishReturn {
  const [isPublished, setIsPublished] = useState(false);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishTitle, setPublishTitle] = useState('');
  const [publishDescription, setPublishDescription] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);

  const publishMutation = trpc.gallery.publish.useMutation();
  const unpublishMutation = trpc.gallery.unpublish.useMutation();

  // The toolbar keeps Publish enabled whenever a project exists, so an
  // anonymous visitor can reach these. Returning silently made the button
  // read as broken software — it has to say why it can't run.
  const rejectAnonymous = () => {
    notifications.show({
      title: 'Sign in to publish',
      message: 'Publishing to the gallery needs an account so the project has an owner.',
      color: 'blue',
    });
  };

  const rejectNotReady = () => {
    notifications.show({
      title: 'Project is not ready yet',
      message: 'Finish creating the project before publishing it to the gallery.',
      color: 'blue',
    });
  };

  const requestPublish = () => {
    if (!projectId) return rejectNotReady();
    if (isAnonymousUser(userId)) return rejectAnonymous();
    setPublishTitle((current) => current || appName || '');
    setPublishModalOpen(true);
  };

  const handlePublish = async () => {
    if (!projectId) return rejectNotReady();
    if (isAnonymousUser(userId)) return rejectAnonymous();
    setIsPublishing(true);
    try {
      await publishMutation.mutateAsync({
        projectId,
        title: publishTitle || appName || 'Untitled',
        description: publishDescription,
      });
      setIsPublished(true);
      setPublishModalOpen(false);
      notifications.show({ title: 'Published!', message: 'Your project is now in the gallery.', color: 'teal' });
    } catch (err) {
      notifications.show({ title: 'Publish failed', message: err instanceof Error ? err.message : 'Unknown error', color: 'red' });
    } finally {
      setIsPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    if (!projectId) return;
    if (isAnonymousUser(userId)) return rejectAnonymous();
    try {
      await unpublishMutation.mutateAsync({ projectId });
      setIsPublished(false);
      notifications.show({ title: 'Unpublished', message: 'Removed from gallery. You can edit freely now.', color: 'blue' });
    } catch (err) {
      notifications.show({ title: 'Unpublish failed', message: err instanceof Error ? err.message : 'Unknown error', color: 'red' });
    }
  };

  return {
    isPublished, setIsPublished,
    publishModalOpen, setPublishModalOpen,
    publishTitle, setPublishTitle,
    publishDescription, setPublishDescription,
    isPublishing, setIsPublishing,
    requestPublish,
    handlePublish,
    handleUnpublish,
  };
}
