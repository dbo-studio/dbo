import type { IconTypes } from '@/components/base/CustomIcon/types';
import { type Can, PERM } from '@/core/auth/permissions';
import locales from '@/locales';

export type SettingsNavGroup = 'prefs' | 'workspace';

export type SettingsSectionDef = {
  id: number;
  name: string;
  description?: string;
  icon: keyof typeof IconTypes;
  keywords: string[];
  group: SettingsNavGroup;
  /** Admin-only section (e.g. Administration). */
  adminOnly?: boolean;
};

export type SettingsEntryDef = {
  id: string;
  sectionId: number;
  label: string;
  keywords: string[];
  /** Hide when local-auth members search settings (desktop still shows these). */
  instanceAdminOnly?: boolean;
};

export const SETTINGS_SECTIONS: SettingsSectionDef[] = [
  {
    id: 0,
    name: locales.general,
    icon: 'settings',
    keywords: [
      'general',
      'debug',
      'analytics',
      'logs',
      'update',
      'version',
      'session',
      'auth',
      'timeout',
      'timezone',
      'time zone'
    ],
    group: 'prefs'
  },
  {
    id: 1,
    name: locales.appearance,
    description: locales.appearance_description,
    icon: 'theme',
    keywords: ['appearance', 'theme', 'font', 'dark', 'light', 'editor', 'system', 'color'],
    group: 'prefs'
  },
  {
    id: 2,
    name: locales.shortcuts,
    icon: 'shortcuts',
    keywords: ['shortcuts', 'keyboard', 'hotkey', 'keybind'],
    group: 'prefs'
  },
  {
    id: 3,
    name: locales.ai_settings,
    description: locales.ai_settings_description,
    icon: 'bot',
    keywords: ['ai', 'mcp', 'provider', 'openai', 'assistant', 'model'],
    group: 'prefs'
  },
  {
    id: 4,
    name: locales.security,
    description: locales.security_description,
    icon: 'lock',
    keywords: ['security', 'safe mode', 'password', 'biometric'],
    group: 'prefs'
  },
  {
    id: 7,
    name: locales.notifications,
    icon: 'bell',
    keywords: ['notifications', 'alerts', 'background', 'tray', 'sound', 'query', 'export', 'import'],
    group: 'prefs'
  },
  {
    id: 8,
    name: locales.backup,
    description: locales.backup_settings_description,
    icon: 'backup',
    keywords: [
      'backup',
      'restore',
      'destination',
      'destinations',
      'channel',
      'notification',
      's3',
      'slack',
      'email',
      'drive'
    ],
    group: 'prefs'
  },
  {
    id: 5,
    name: locales.about,
    icon: 'about',
    keywords: ['about', 'version', 'license', 'docs'],
    group: 'prefs'
  },
  {
    id: 6,
    name: locales.administration,
    description: locales.administration_description,
    icon: 'user',
    keywords: ['administration', 'admin', 'users', 'members', 'invite', 'share', 'catalog'],
    group: 'workspace',
    adminOnly: true
  }
];

export const SETTINGS_ENTRIES: SettingsEntryDef[] = [
  {
    id: 'general.timezone',
    sectionId: 0,
    label: locales.settings_time_zone,
    keywords: ['timezone', 'time zone', 'utc', 'timestamp', 'date']
  },
  {
    id: 'general.session',
    sectionId: 0,
    label: locales.auth_session,
    keywords: ['session', 'timeout', 'auth', 'idle', 'logout']
  },
  {
    id: 'general.updates',
    sectionId: 0,
    label: locales.check_for_updates,
    keywords: ['update', 'version', 'release']
  },
  {
    id: 'general.account',
    sectionId: 0,
    label: locales.account_row_title,
    keywords: ['account', 'sign in', 'login', 'log in', 'sign out', 'dbo']
  },
  {
    id: 'general.analytics',
    sectionId: 0,
    label: locales.analytics,
    keywords: ['analytics', 'telemetry']
  },
  {
    id: 'general.reopenFiles',
    sectionId: 0,
    label: locales.reopen_files,
    keywords: ['reopen', 'session', 'sql files', 'restore', 'desktop']
  },
  {
    id: 'general.debug',
    sectionId: 0,
    label: locales.debug_mode,
    keywords: ['debug', 'console']
  },
  {
    id: 'general.logs',
    sectionId: 0,
    label: locales.show_logs,
    keywords: ['logs', 'log'],
    instanceAdminOnly: true
  },
  {
    id: 'general.reset',
    sectionId: 0,
    label: locales.reset_factory,
    keywords: ['reset', 'factory', 'clear'],
    instanceAdminOnly: true
  },
  {
    id: 'notifications.enabled',
    sectionId: 7,
    label: locales.notification_settings_enabled,
    keywords: ['notifications', 'alerts', 'desktop']
  },
  {
    id: 'notifications.background',
    sectionId: 7,
    label: locales.notification_settings_background,
    keywords: ['background', 'long query', 'seconds']
  },
  {
    id: 'notifications.keep-running',
    sectionId: 7,
    label: locales.notification_settings_keep_running,
    keywords: ['tray', 'background', 'close', 'quit']
  },
  {
    id: 'backup.destinations',
    sectionId: 8,
    label: locales.backup_nav_destinations,
    keywords: ['backup', 'destination', 's3', 'folder', 'sftp', 'ftp']
  },
  {
    id: 'backup.tools',
    sectionId: 8,
    label: locales.backup_tools,
    keywords: ['backup', 'tools', 'pg_dump', 'mysqldump', 'mongodump', 'mongorestore', 'download', 'install']
  },
  {
    id: 'backup.channels',
    sectionId: 8,
    label: locales.backup_nav_notifications,
    keywords: ['backup', 'channel', 'email', 'slack', 'discord', 'telegram', 'webhook']
  },
  {
    id: 'appearance.theme',
    sectionId: 1,
    label: locales.application_theme,
    keywords: ['theme', 'dark', 'light']
  },
  {
    id: 'appearance.font',
    sectionId: 1,
    label: locales.application_font,
    keywords: ['font', 'system', 'typeface']
  },
  {
    id: 'appearance.editor',
    sectionId: 1,
    label: locales.editor_theme,
    keywords: ['editor', 'theme', 'font size']
  },
  {
    id: 'shortcuts.cheatsheet',
    sectionId: 2,
    label: locales.keyboard_shortcuts,
    keywords: ['shortcuts', 'keyboard', 'hotkey']
  },
  {
    id: 'ai.providers',
    sectionId: 3,
    label: locales.ai_settings,
    keywords: ['ai', 'provider', 'openai', 'model', 'effort', 'reasoning']
  },
  {
    id: 'ai.usage',
    sectionId: 3,
    label: locales.ai_usage_heading,
    keywords: ['ai', 'usage', 'tokens', 'cost', 'analytics', 'chart', 'effort', 'weekly']
  },
  {
    id: 'ai.mcp',
    sectionId: 3,
    label: 'MCP',
    keywords: ['mcp', 'server', 'proxy']
  },
  {
    id: 'security.account_password',
    sectionId: 4,
    label: locales.auth_account_password_label,
    keywords: ['account', 'login', 'password', 'security', 'auth']
  },
  {
    id: 'security.totp',
    sectionId: 4,
    label: locales.auth_totp_label,
    keywords: ['2fa', 'totp', 'authenticator', 'otp', 'security']
  },
  {
    id: 'security.safe_mode',
    sectionId: 4,
    label: locales.safe_mode_password_label,
    keywords: ['safe mode', 'password', 'security', 'biometric']
  },
  {
    id: 'about.version',
    sectionId: 5,
    label: locales.version,
    keywords: ['about', 'version']
  },
  {
    id: 'admin.users',
    sectionId: 6,
    label: locales.administration,
    keywords: ['users', 'admin', 'members']
  },
  {
    id: 'admin.shares',
    sectionId: 6,
    label: locales.admin_shares,
    keywords: ['share', 'catalog', 'connections', 'members']
  }
];

export function getVisibleSections(isAdmin: boolean, can: Can = () => true): SettingsSectionDef[] {
  return SETTINGS_SECTIONS.filter((section) => {
    if (section.adminOnly && !isAdmin) {
      return false;
    }
    if (section.id === 3 && !can(PERM.aiSettings) && !can(PERM.aiMcp)) {
      return false;
    }
    return true;
  });
}

export function searchSettingsEntries(
  query: string,
  isAdmin: boolean,
  can: Can = () => true
): Array<SettingsEntryDef & { sectionName: string }> {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return [];
  }

  const visibleSectionIds = new Set(getVisibleSections(isAdmin, can).map((s) => s.id));
  const sectionNameById = new Map(SETTINGS_SECTIONS.map((s) => [s.id, s.name]));

  return SETTINGS_ENTRIES.filter((entry) => {
    if (!visibleSectionIds.has(entry.sectionId)) {
      return false;
    }
    if (entry.id === 'ai.providers' && !can(PERM.aiSettings)) {
      return false;
    }
    if (entry.id === 'backup.tools' && !can(PERM.backupTools)) {
      return false;
    }
    if (entry.id === 'ai.mcp' && !can(PERM.aiMcp)) {
      return false;
    }
    if (entry.instanceAdminOnly && !isAdmin) {
      return false;
    }
    const haystack =
      `${entry.label} ${entry.keywords.join(' ')} ${sectionNameById.get(entry.sectionId) ?? ''}`.toLowerCase();
    return haystack.includes(normalized);
  }).map((entry) => ({
    ...entry,
    sectionName: sectionNameById.get(entry.sectionId) ?? ''
  }));
}
