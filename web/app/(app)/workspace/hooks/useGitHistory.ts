'use client';

import { authedBackendFetch } from '@/lib/backendAuth';
import { useState, useEffect, useCallback } from 'react';
import { getBackendHttpBase } from '../utils';
import type { FileInfo } from '../types';

export interface GitCommit {
  hash: string;
  message: string;
  date: string;
}

export interface GitBranch {
  name: string;
  hash: string;
  date: string;
  isActive: boolean;
}

export interface GitBranchDiff {
  from: string;
  to: string;
  summary: string;
  files: Array<{ status: string; path: string }>;
}

export interface UseGitHistoryReturn {
  gitCommits: GitCommit[];
  setGitCommits: React.Dispatch<React.SetStateAction<GitCommit[]>>;
  gitBranches: GitBranch[];
  currentBranch: string;
  branchLoading: boolean;
  branchActionLoading: boolean;
  branchDiff: GitBranchDiff | null;
  branchDiffLoading: boolean;
  gitExpandedCommit: string | null;
  setGitExpandedCommit: React.Dispatch<React.SetStateAction<string | null>>;
  gitDiffContent: string;
  setGitDiffContent: React.Dispatch<React.SetStateAction<string>>;
  gitDiffLoading: boolean;
  setGitDiffLoading: React.Dispatch<React.SetStateAction<boolean>>;
  gitReverting: boolean;
  setGitReverting: React.Dispatch<React.SetStateAction<boolean>>;
  handleShowDiff: (hash: string) => Promise<void>;
  handleRevert: (hash: string) => Promise<void>;
  handleSwitchBranch: (branch: string) => Promise<void>;
  handleShowBranchDiff: (from: string, to: string) => Promise<void>;
  handleMergeBranch: (source: string) => Promise<void>;
  refreshCommits: () => Promise<void>;
  refreshBranches: () => Promise<void>;
}

export function useGitHistory(
  projectId: string | null,
  setFiles?: React.Dispatch<React.SetStateAction<FileInfo[]>>,
  setPreviewRefreshKey?: React.Dispatch<React.SetStateAction<number>>,
): UseGitHistoryReturn {
  const [gitCommits, setGitCommits] = useState<GitCommit[]>([]);
  const [gitBranches, setGitBranches] = useState<GitBranch[]>([]);
  const [currentBranch, setCurrentBranch] = useState('main');
  const [branchLoading, setBranchLoading] = useState(false);
  const [branchActionLoading, setBranchActionLoading] = useState(false);
  const [branchDiff, setBranchDiff] = useState<GitBranchDiff | null>(null);
  const [branchDiffLoading, setBranchDiffLoading] = useState(false);
  const [gitExpandedCommit, setGitExpandedCommit] = useState<string | null>(null);
  const [gitDiffContent, setGitDiffContent] = useState<string>('');
  const [gitDiffLoading, setGitDiffLoading] = useState(false);
  const [gitReverting, setGitReverting] = useState(false);

  const refreshCommits = useCallback(async () => {
    if (!projectId) return;
    try {
      const base = getBackendHttpBase();
      const r = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/git/log`);
      if (r.ok) { const d = await r.json(); setGitCommits(d.commits || []); }
    } catch (err) { console.warn('[useGitHistory]', err); }
  }, [projectId]);

  const refreshBranches = useCallback(async () => {
    if (!projectId) return;
    setBranchLoading(true);
    try {
      const base = getBackendHttpBase();
      const r = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/branches`);
      if (r.ok) {
        const d = await r.json();
        setGitBranches(d.branches || []);
        setCurrentBranch(d.current || 'main');
      }
    } catch (err) {
      console.warn('[useGitHistory.branches]', err);
    } finally {
      setBranchLoading(false);
    }
  }, [projectId]);

  // Fetch git commits when project is available
  useEffect(() => {
    if (projectId) {
      refreshCommits();
      refreshBranches();
    }
  }, [projectId, refreshCommits, refreshBranches]);

  const refreshFilesAfterBranchChange = useCallback(async () => {
    if (!projectId || !setFiles) return;
    const base = getBackendHttpBase();
    const r = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/files`);
    if (!r.ok) return;
    const d = await r.json();
    if (d.files) {
      setFiles(d.files.map((f: { name: string; path: string; fullPath?: string; size?: number }) => ({
        name: f.name,
        path: f.path,
        fullPath: f.fullPath || f.path,
        type: 'file' as const,
        size: f.size,
      })));
    }
  }, [projectId, setFiles]);

  const handleShowDiff = useCallback(async (hash: string) => {
    if (!projectId) return;
    if (gitExpandedCommit === hash) {
      setGitExpandedCommit(null);
      setGitDiffContent('');
      return;
    }
    setGitExpandedCommit(hash);
    setGitDiffLoading(true);
    try {
      const base = getBackendHttpBase();
      const r = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/git/diff/${hash}`);
      if (r.ok) { const d = await r.json(); setGitDiffContent(d.diff || 'No changes'); }
    } catch { setGitDiffContent('Failed to load diff'); }
    setGitDiffLoading(false);
  }, [projectId, gitExpandedCommit]);

  const handleRevert = useCallback(async (hash: string) => {
    if (!projectId) return;
    if (!confirm(`Revert project to commit ${hash}?`)) return;
    setGitReverting(true);
    try {
      const base = getBackendHttpBase();
      const r = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/git/revert/${hash}`, { method: 'POST' });
      if (r.ok) {
        const d = await r.json();
        if (d.files && setFiles) setFiles(d.files.map((f: { name: string; path: string; fullPath?: string; size?: number }) => ({ name: f.name, path: f.path, fullPath: f.fullPath || f.path, type: 'file' as const, size: f.size })));
        // Refresh commits
        await refreshCommits();
        // Refresh preview
        if (setPreviewRefreshKey) setPreviewRefreshKey(k => k + 1);
      }
    } catch (err) { console.warn('[useGitHistory]', err); }
    setGitReverting(false);
  }, [projectId, refreshCommits, setFiles, setPreviewRefreshKey]);

  const handleSwitchBranch = useCallback(async (branch: string) => {
    if (!projectId || !branch || branch === currentBranch) return;
    setBranchActionLoading(true);
    try {
      const base = getBackendHttpBase();
      const r = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch }),
      });
      if (!r.ok) throw new Error(await r.text().catch(() => 'Branch checkout failed'));
      setCurrentBranch(branch);
      await Promise.all([refreshBranches(), refreshCommits(), refreshFilesAfterBranchChange()]);
      if (setPreviewRefreshKey) setPreviewRefreshKey(k => k + 1);
    } catch (err) {
      console.warn('[useGitHistory.checkout]', err);
    } finally {
      setBranchActionLoading(false);
    }
  }, [currentBranch, projectId, refreshBranches, refreshCommits, refreshFilesAfterBranchChange, setPreviewRefreshKey]);

  const handleShowBranchDiff = useCallback(async (from: string, to: string) => {
    if (!projectId || !from || !to) return;
    setBranchDiffLoading(true);
    try {
      const base = getBackendHttpBase();
      const params = new URLSearchParams({ from, to });
      const r = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/diff?${params.toString()}`);
      if (!r.ok) throw new Error('Branch diff failed');
      const d = await r.json();
      setBranchDiff({ from, to, summary: d.summary || '', files: d.files || [] });
    } catch (err) {
      console.warn('[useGitHistory.branchDiff]', err);
      setBranchDiff({ from, to, summary: '', files: [] });
    } finally {
      setBranchDiffLoading(false);
    }
  }, [projectId]);

  const handleMergeBranch = useCallback(async (source: string) => {
    if (!projectId || !source || source === currentBranch) return;
    if (!confirm(`Merge ${source} into ${currentBranch}?`)) return;
    setBranchActionLoading(true);
    try {
      const base = getBackendHttpBase();
      const r = await authedBackendFetch(`${base}/project/${encodeURIComponent(projectId)}/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error(d.error || `Merge blocked${d.conflicts?.length ? `: ${d.conflicts.join(', ')}` : ''}`);
      await Promise.all([refreshBranches(), refreshCommits(), refreshFilesAfterBranchChange()]);
      if (setPreviewRefreshKey) setPreviewRefreshKey(k => k + 1);
    } catch (err) {
      console.warn('[useGitHistory.merge]', err);
    } finally {
      setBranchActionLoading(false);
    }
  }, [currentBranch, projectId, refreshBranches, refreshCommits, refreshFilesAfterBranchChange, setPreviewRefreshKey]);

  return {
    gitCommits, setGitCommits,
    gitBranches, currentBranch, branchLoading, branchActionLoading, branchDiff, branchDiffLoading,
    gitExpandedCommit, setGitExpandedCommit,
    gitDiffContent, setGitDiffContent,
    gitDiffLoading, setGitDiffLoading,
    gitReverting, setGitReverting,
    handleShowDiff,
    handleRevert,
    handleSwitchBranch,
    handleShowBranchDiff,
    handleMergeBranch,
    refreshCommits,
    refreshBranches,
  };
}
