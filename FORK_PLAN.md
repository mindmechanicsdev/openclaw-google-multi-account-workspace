# OpenClaw Google Workspace Fork Plan

## Goal
Support three named Google Workspace accounts with explicit account selection and safer Gmail compose workflows.

## Phase 1
- Replace single-account config with `accounts` map + `defaultAccount`
- Add account-aware auth service and per-account token files
- Add required `account` parameter to Gmail and Calendar tools
- Replace `google_gmail_send` with compose/review-first tools

## Proposed Gmail modes
- `read`: search/read/list only
- `compose`: allow compose + draft/review, no direct send
- `send`: optional future mode

## Minimum useful tool set
- `google_workspace_begin_auth(account)`
- `google_workspace_complete_auth(account, authorizationCode)`
- `google_workspace_auth_status(account?)`
- `google_gmail_search(account, query, ...)`
- `google_gmail_read(account, messageId)`
- `google_gmail_list_unread(account, ...)`
- `google_gmail_compose(account, to, subject, body, cc?, bcc?, confirmed?)`
- `google_calendar_list_events(account, ...)`
- `google_calendar_create_event(account, ..., confirmed?)`
- `google_calendar_update_event(account, ..., confirmed?)`
- `google_calendar_delete_event(account, ..., confirmed?)`

## Notes
- Keep account boundaries explicit in every tool call.
- Default to `compose` for all Tobias Gmail accounts.
- Keep calendar writes behind confirmation.
