/**
 * Account-aware OAuth2 authentication service for Google Workspace services.
 */

import { google } from "googleapis";
import type { OAuth2Client, Credentials } from "google-auth-library";
import { readFile, writeFile, rename, chmod, access } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";

import type { ResolvedAccountConfig } from "../config/schema.js";
import {
  AuthenticationRequiredError,
  PluginConfigurationError,
} from "../shared/errors.js";

const SCOPE_BASE = "https://www.googleapis.com/auth/";

export function getRequiredScopes(account: ResolvedAccountConfig): string[] {
  const scopes: string[] = [];
  const s = account.services;

  if (s.gmail.enabled) {
    if (s.gmail.mode === "read") scopes.push(`${SCOPE_BASE}gmail.readonly`);
    if (s.gmail.mode === "compose") scopes.push(`${SCOPE_BASE}gmail.compose`);
    if (s.gmail.mode === "send") {
      scopes.push(`${SCOPE_BASE}gmail.modify`);
      scopes.push(`${SCOPE_BASE}gmail.send`);
    }
  }

  if (s.calendar.enabled) {
    scopes.push(s.calendar.readOnly ? `${SCOPE_BASE}calendar.events.readonly` : `${SCOPE_BASE}calendar.events`);
  }

  if (s.drive.enabled) {
    scopes.push(s.drive.readOnly ? `${SCOPE_BASE}drive.readonly` : `${SCOPE_BASE}drive.file`);
  }

  if (s.contacts.enabled) scopes.push(`${SCOPE_BASE}contacts.readonly`);
  if (s.tasks.enabled) scopes.push(`${SCOPE_BASE}tasks`);
  if (s.sheets.enabled) scopes.push(s.sheets.readOnly ? `${SCOPE_BASE}spreadsheets.readonly` : `${SCOPE_BASE}spreadsheets`);

  return scopes;
}

interface OAuthClientCredentials {
  client_id: string;
  client_secret: string;
  redirect_uris?: string[];
}

async function loadCredentials(credentialsPath: string): Promise<OAuthClientCredentials> {
  let raw: string;
  try {
    raw = await readFile(credentialsPath, "utf-8");
  } catch {
    throw new PluginConfigurationError(`Cannot read OAuth credentials file at: ${credentialsPath}`);
  }

  let json: Record<string, unknown>;
  try {
    json = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new PluginConfigurationError(`Invalid JSON in credentials file at: ${credentialsPath}`);
  }

  const inner = (json.installed as OAuthClientCredentials | undefined) ?? (json.web as OAuthClientCredentials | undefined);
  if (!inner?.client_id || !inner?.client_secret) {
    throw new PluginConfigurationError(`Credentials file at ${credentialsPath} is missing client_id or client_secret.`);
  }
  return inner;
}

async function readStoredTokens(tokenPath: string): Promise<Credentials | null> {
  try {
    const raw = await readFile(tokenPath, "utf-8");
    return JSON.parse(raw) as Credentials;
  } catch {
    return null;
  }
}

async function writeTokens(tokenPath: string, tokens: Credentials): Promise<void> {
  const absPath = resolve(tokenPath);
  const tmpPath = `${absPath}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmpPath, JSON.stringify(tokens, null, 2), "utf-8");
  try {
    await chmod(tmpPath, 0o600);
  } catch {}
  await rename(tmpPath, absPath);
}

async function tokenFileExists(tokenPath: string): Promise<boolean> {
  try {
    await access(tokenPath, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export interface AuthorizationRequest {
  url: string;
  scopes: string[];
  enabledServices: string[];
}

export interface GoogleWorkspaceAuthService {
  createAuthorizationUrl(): Promise<AuthorizationRequest>;
  exchangeCodeForToken(code: string): Promise<void>;
  hasStoredToken(): Promise<boolean>;
  createAuthenticatedClient(): Promise<OAuth2Client>;
  getRequiredScopes(): string[];
  getEnabledServices(): string[];
  checkScopeGaps(): Promise<{ authorized: string[]; missing: string[] } | null>;
}

export function createAuthService(account: ResolvedAccountConfig): GoogleWorkspaceAuthService {
  const credentialsPath = account.credentialsPath;
  const tokenPath = account.tokenPath;

  if (!credentialsPath) throw new PluginConfigurationError(`credentialsPath is required for account ${account.id}.`);
  if (!tokenPath) throw new PluginConfigurationError(`tokenPath is required for account ${account.id}.`);

  const scopes = getRequiredScopes(account);
  const enabledServices = Object.entries(account.services)
    .filter(([, svc]) => svc.enabled)
    .map(([name]) => name as string);
  let cachedClient: OAuth2Client | null = null;

  async function getOAuth2Client(): Promise<OAuth2Client> {
    const creds = await loadCredentials(credentialsPath!);
    const redirectUri = account.oauthRedirectUri ?? creds.redirect_uris?.[0] ?? "http://127.0.0.1:3000/oauth2callback";
    return new google.auth.OAuth2(creds.client_id, creds.client_secret, redirectUri);
  }

  return {
    getRequiredScopes() {
      return scopes;
    },
    getEnabledServices() {
      return enabledServices;
    },
    async createAuthorizationUrl(): Promise<AuthorizationRequest> {
      const client = await getOAuth2Client();
      const url = client.generateAuthUrl({ access_type: "offline", scope: scopes, prompt: "consent", include_granted_scopes: true });
      return { url, scopes, enabledServices };
    },
    async exchangeCodeForToken(code: string): Promise<void> {
      const client = await getOAuth2Client();
      const { tokens } = await client.getToken(code);
      const existing = await readStoredTokens(tokenPath);
      const merged: Credentials = { ...existing, ...tokens };
      if (!merged.refresh_token && existing?.refresh_token) merged.refresh_token = existing.refresh_token;
      await writeTokens(tokenPath, merged);
    },
    async hasStoredToken(): Promise<boolean> {
      return tokenFileExists(tokenPath);
    },
    async createAuthenticatedClient(): Promise<OAuth2Client> {
      if (cachedClient) return cachedClient;
      const tokens = await readStoredTokens(tokenPath);
      if (!tokens) throw new AuthenticationRequiredError(`No stored OAuth tokens found for account ${account.id}.`);
      const client = await getOAuth2Client();
      client.setCredentials(tokens);
      client.on("tokens", (newTokens) => {
        const merged: Credentials = { ...tokens, ...newTokens };
        if (!merged.refresh_token && tokens.refresh_token) merged.refresh_token = tokens.refresh_token;
        writeTokens(tokenPath, merged).catch(() => {});
      });
      cachedClient = client;
      return client;
    },
    async checkScopeGaps(): Promise<{ authorized: string[]; missing: string[] } | null> {
      const tokens = await readStoredTokens(tokenPath);
      if (!tokens) return null;
      const granted = tokens.scope?.split(" ") ?? [];
      return {
        authorized: scopes.filter((s) => granted.includes(s)),
        missing: scopes.filter((s) => !granted.includes(s)),
      };
    },
  };
}
