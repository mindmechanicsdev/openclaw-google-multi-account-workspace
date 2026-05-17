/**
 * Multi-account plugin configuration types, defaults, and resolution.
 */

export type GmailMode = "read" | "compose" | "send";

export interface GmailServiceConfig {
  enabled: boolean;
  mode: GmailMode;
  maxSearchResults: number;
}

export interface CalendarServiceConfig {
  enabled: boolean;
  readOnly: boolean;
  defaultCalendarId: string;
  defaultTimeZone?: string;
  upcomingWindowDays: number;
}

export interface DriveServiceConfig {
  enabled: boolean;
  readOnly: boolean;
  maxSearchResults: number;
}

export interface ContactsServiceConfig {
  enabled: boolean;
  maxSearchResults: number;
}

export interface TasksServiceConfig {
  enabled: boolean;
}

export interface SheetsServiceConfig {
  enabled: boolean;
  readOnly: boolean;
}

export interface ServiceConfigMap {
  gmail: GmailServiceConfig;
  calendar: CalendarServiceConfig;
  drive: DriveServiceConfig;
  contacts: ContactsServiceConfig;
  tasks: TasksServiceConfig;
  sheets: SheetsServiceConfig;
}

export interface AccountConfig {
  credentialsPath?: string;
  tokenPath?: string;
  oauthRedirectUri?: string;
  services?: {
    gmail?: Partial<GmailServiceConfig>;
    calendar?: Partial<CalendarServiceConfig>;
    drive?: Partial<DriveServiceConfig>;
    contacts?: Partial<ContactsServiceConfig>;
    tasks?: Partial<TasksServiceConfig>;
    sheets?: Partial<SheetsServiceConfig>;
  };
}

export interface ResolvedAccountConfig {
  id: string;
  credentialsPath?: string;
  tokenPath?: string;
  oauthRedirectUri?: string;
  services: ServiceConfigMap;
}

export interface WorkspacePluginConfig {
  defaultAccount?: string;
  accounts?: Record<string, AccountConfig>;
}

export interface ResolvedWorkspaceConfig {
  defaultAccount?: string;
  accounts: Record<string, ResolvedAccountConfig>;
}

const SERVICE_DEFAULTS: ServiceConfigMap = {
  gmail: { enabled: true, mode: "compose", maxSearchResults: 20 },
  calendar: {
    enabled: true,
    readOnly: false,
    defaultCalendarId: "primary",
    upcomingWindowDays: 7,
  },
  drive: { enabled: false, readOnly: true, maxSearchResults: 20 },
  contacts: { enabled: false, maxSearchResults: 10 },
  tasks: { enabled: false },
  sheets: { enabled: false, readOnly: true },
};

function resolveAccount(accountId: string, raw: AccountConfig): ResolvedAccountConfig {
  const svc = raw.services ?? {};
  return {
    id: accountId,
    credentialsPath: raw.credentialsPath,
    tokenPath: raw.tokenPath,
    oauthRedirectUri: raw.oauthRedirectUri,
    services: {
      gmail: {
        enabled: svc.gmail?.enabled ?? SERVICE_DEFAULTS.gmail.enabled,
        mode: svc.gmail?.mode ?? SERVICE_DEFAULTS.gmail.mode,
        maxSearchResults: svc.gmail?.maxSearchResults ?? SERVICE_DEFAULTS.gmail.maxSearchResults,
      },
      calendar: {
        enabled: svc.calendar?.enabled ?? SERVICE_DEFAULTS.calendar.enabled,
        readOnly: svc.calendar?.readOnly ?? SERVICE_DEFAULTS.calendar.readOnly,
        defaultCalendarId: svc.calendar?.defaultCalendarId ?? SERVICE_DEFAULTS.calendar.defaultCalendarId,
        defaultTimeZone: svc.calendar?.defaultTimeZone ?? SERVICE_DEFAULTS.calendar.defaultTimeZone,
        upcomingWindowDays: svc.calendar?.upcomingWindowDays ?? SERVICE_DEFAULTS.calendar.upcomingWindowDays,
      },
      drive: {
        enabled: svc.drive?.enabled ?? SERVICE_DEFAULTS.drive.enabled,
        readOnly: svc.drive?.readOnly ?? SERVICE_DEFAULTS.drive.readOnly,
        maxSearchResults: svc.drive?.maxSearchResults ?? SERVICE_DEFAULTS.drive.maxSearchResults,
      },
      contacts: {
        enabled: svc.contacts?.enabled ?? SERVICE_DEFAULTS.contacts.enabled,
        maxSearchResults: svc.contacts?.maxSearchResults ?? SERVICE_DEFAULTS.contacts.maxSearchResults,
      },
      tasks: {
        enabled: svc.tasks?.enabled ?? SERVICE_DEFAULTS.tasks.enabled,
      },
      sheets: {
        enabled: svc.sheets?.enabled ?? SERVICE_DEFAULTS.sheets.enabled,
        readOnly: svc.sheets?.readOnly ?? SERVICE_DEFAULTS.sheets.readOnly,
      },
    },
  };
}

export function resolvePluginConfig(api: { pluginConfig?: unknown }): ResolvedWorkspaceConfig {
  const raw = (api.pluginConfig ?? {}) as WorkspacePluginConfig;
  const inputAccounts = raw.accounts ?? {};
  const accounts = Object.fromEntries(
    Object.entries(inputAccounts).map(([accountId, accountConfig]) => [accountId, resolveAccount(accountId, accountConfig)]),
  );

  return {
    defaultAccount: raw.defaultAccount,
    accounts,
  };
}

export function getAccountConfig(config: ResolvedWorkspaceConfig, account?: string): ResolvedAccountConfig {
  const accountId = account ?? config.defaultAccount;
  if (!accountId) {
    throw new Error("No account specified and no defaultAccount configured.");
  }
  const resolved = config.accounts[accountId];
  if (!resolved) {
    throw new Error(`Unknown account: ${accountId}`);
  }
  return resolved;
}
