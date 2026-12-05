'use client';

import { UnstyledButton, Text, Menu, TextInput, useMantineColorScheme } from '@mantine/core';
import {
  IconFolder,
  IconFolderOpen,
  IconChevronRight,
  IconPlus,
  IconPencil,
  IconTrash,
} from '@tabler/icons-react';
import { useState, useRef, useEffect } from 'react';
import { useTranslations } from 'next-intl';

interface FolderNode {
  id: string;
  name: string;
  parentId?: string;
  children: FolderNode[];
  isSystem?: boolean;
  projectCount?: number;
}

interface FolderTreeProps {
  folders: FolderNode[];
  selectedFolderId: string | null;
  totalProjectCount: number;
  onSelect: (folderId: string | null) => void;
  onCreateFolder?: (parentId?: string) => void;
  onRenameFolder?: (folderId: string, newName: string) => void;
  onDeleteFolder?: (folderId: string) => void;
}

function FolderItem({
  folder,
  depth,
  selectedId,
  onSelect,
  onRename,
  onDelete,
}: {
  folder: FolderNode;
  depth: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRename?: (folderId: string, newName: string) => void;
  onDelete?: (folderId: string) => void;
}) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('projects.folders');
  const isDark = colorScheme === 'dark';
  const [expanded, setExpanded] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState(folder.name);
  const inputRef = useRef<HTMLInputElement>(null);
  const isSelected = selectedId === folder.id;
  const hasChildren = folder.children.length > 0;

  useEffect(() => {
    if (isEditing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isEditing]);

  const handleRenameSubmit = () => {
    if (editName.trim() && editName.trim() !== folder.name) {
      onRename?.(folder.id, editName.trim());
    }
    setIsEditing(false);
  };

  const itemContent = (
    <UnstyledButton
      onClick={() => {
        onSelect(folder.id);
        if (hasChildren) setExpanded((e) => !e);
      }}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        width: '100%',
        padding: '6px 10px',
        paddingLeft: 10 + depth * 16,
        borderRadius: 6,
        backgroundColor: isSelected
          ? (isDark ? 'rgba(59,130,246,0.12)' : 'rgba(37,99,235,0.08)')
          : 'transparent',
        color: isSelected
          ? (isDark ? '#60a5fa' : '#2563eb')
          : (isDark ? '#ccc' : '#333'),
        fontSize: 13,
        fontWeight: isSelected ? 600 : 400,
        transition: 'all 0.12s ease',
      }}
      onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
        if (!isSelected) {
          e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)';
        }
      }}
      onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
        if (!isSelected) {
          e.currentTarget.style.backgroundColor = 'transparent';
        }
      }}
    >
      {hasChildren && (
        <IconChevronRight
          size={12}
          style={{
            transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)',
            transition: 'transform 0.15s ease',
            flexShrink: 0,
            opacity: 0.5,
          }}
        />
      )}
      {!hasChildren && <span style={{ width: 12 }} />}
      {expanded && hasChildren ? (
        <IconFolderOpen size={16} style={{ flexShrink: 0, opacity: 0.7 }} />
      ) : (
        <IconFolder size={16} style={{ flexShrink: 0, opacity: 0.7 }} />
      )}
      {isEditing ? (
        <TextInput
          ref={inputRef}
          value={editName}
          onChange={(e) => setEditName(e.currentTarget.value)}
          onBlur={handleRenameSubmit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleRenameSubmit();
            if (e.key === 'Escape') { setEditName(folder.name); setIsEditing(false); }
          }}
          size="xs"
          variant="unstyled"
          styles={{ input: { fontSize: 13, padding: 0, height: 20, minHeight: 20 } }}
          onClick={(e: React.MouseEvent) => e.stopPropagation()}
          style={{ flex: 1 }}
        />
      ) : (
        <Text size="sm" truncate style={{ flex: 1 }}>{folder.name}</Text>
      )}
      {folder.projectCount !== undefined && folder.projectCount > 0 && (
        <Text size="10px" c="dimmed" style={{ opacity: 0.5, flexShrink: 0 }}>
          {folder.projectCount}
        </Text>
      )}
    </UnstyledButton>
  );

  return (
    <div>
      {!folder.isSystem && (onRename || onDelete) ? (
        <Menu position="right-start" shadow="md" width={160} styles={{
          dropdown: {
            backgroundColor: isDark ? '#141414' : '#fff',
            border: `1px solid ${isDark ? '#2a2a2a' : '#e5e5e5'}`,
            borderRadius: 8,
          },
          item: { fontSize: 13, padding: '7px 10px', borderRadius: 5 },
        }}>
          <Menu.Target>
            <div onContextMenu={(e) => { e.preventDefault(); }}>
              {itemContent}
            </div>
          </Menu.Target>
          <Menu.Dropdown>
            {onRename && (
              <Menu.Item leftSection={<IconPencil size={13} />} onClick={() => setIsEditing(true)}>
                {t('rename')}
              </Menu.Item>
            )}
            {onDelete && (
              <Menu.Item color="red" leftSection={<IconTrash size={13} />} onClick={() => onDelete(folder.id)}>
                {t('delete')}
              </Menu.Item>
            )}
          </Menu.Dropdown>
        </Menu>
      ) : itemContent}

      {expanded && hasChildren && (
        <div>
          {folder.children.map((child) => (
            <FolderItem
              key={child.id}
              folder={child}
              depth={depth + 1}
              selectedId={selectedId}
              onSelect={onSelect}
              onRename={onRename}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function FolderTree({
  folders,
  selectedFolderId,
  totalProjectCount,
  onSelect,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
}: FolderTreeProps) {
  const { colorScheme } = useMantineColorScheme();
  const t = useTranslations('projects.folders');
  const isDark = colorScheme === 'dark';

  return (
    <div>
      {/* All Projects root */}
      <UnstyledButton
        onClick={() => onSelect(null)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          width: '100%',
          padding: '8px 10px',
          borderRadius: 6,
          backgroundColor: selectedFolderId === null
            ? (isDark ? 'rgba(59,130,246,0.12)' : 'rgba(37,99,235,0.08)')
            : 'transparent',
          color: selectedFolderId === null
            ? (isDark ? '#60a5fa' : '#2563eb')
            : (isDark ? '#ccc' : '#333'),
          fontSize: 13,
          fontWeight: selectedFolderId === null ? 600 : 400,
          marginBottom: 4,
          transition: 'all 0.12s ease',
        }}
      >
        <IconFolder size={16} style={{ opacity: 0.7 }} />
        <Text size="sm" fw={500} style={{ flex: 1 }}>{t('allProjects')}</Text>
        <Text size="10px" c="dimmed" style={{ opacity: 0.5 }}>{totalProjectCount}</Text>
      </UnstyledButton>

      {/* Folder tree */}
      {folders.map((folder) => (
        <FolderItem
          key={folder.id}
          folder={folder}
          depth={0}
          selectedId={selectedFolderId}
          onSelect={onSelect}
          onRename={onRenameFolder}
          onDelete={onDeleteFolder}
        />
      ))}

      {/* Create folder button */}
      {onCreateFolder && (
        <UnstyledButton
          onClick={() => onCreateFolder()}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            width: '100%',
            padding: '6px 10px',
            borderRadius: 6,
            color: isDark ? '#a3a3a3' : '#525252',
            fontSize: 12,
            marginTop: 8,
            transition: 'all 0.12s ease',
          }}
          onMouseEnter={(e: React.MouseEvent<HTMLButtonElement>) => {
            e.currentTarget.style.color = isDark ? '#d4d4d4' : '#262626';
            e.currentTarget.style.backgroundColor = isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)';
          }}
          onMouseLeave={(e: React.MouseEvent<HTMLButtonElement>) => {
            e.currentTarget.style.color = isDark ? '#a3a3a3' : '#525252';
            e.currentTarget.style.backgroundColor = 'transparent';
          }}
        >
          <IconPlus size={14} />
          <span>{t('newFolder')}</span>
        </UnstyledButton>
      )}
    </div>
  );
}
