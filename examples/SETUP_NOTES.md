# Setup Notes for 3-Account Google Workspace Fork

## Files to prepare

Place one OAuth client JSON per Google account in your OpenClaw secrets directory:

- `~/.openclaw/secrets/google-oauth-mindmechanics.json`
- `~/.openclaw/secrets/google-oauth-pteverywhere.json`
- `~/.openclaw/secrets/google-oauth-personal.json`

The plugin will create/store tokens at:

- `~/.openclaw/secrets/google-tokens-mindmechanics.json`
- `~/.openclaw/secrets/google-tokens-pteverywhere.json`
- `~/.openclaw/secrets/google-tokens-personal.json`

## Suggested rollout order

1. Install the forked plugin locally.
2. Copy `examples/mindmechanics-three-account.config.jsonc` into your OpenClaw config and adapt paths if needed.
3. Start with **one account only** for testing, ideally `personal`.
4. Run auth:
   - `google_workspace_begin_auth(account="personal")`
   - complete with `google_workspace_complete_auth(account="personal", authorizationCode="...")`
5. Verify:
   - Gmail search/read
   - Gmail draft creation via `google_gmail_compose`
   - Calendar list
   - Calendar create/update confirmation flow
6. Add `mindmechanics` and `pteverywhere` after the first account works.

## Important behavior

- Gmail is set to `mode: "compose"` for all three accounts.
- That means the plugin should create drafts/review-first outputs, not silently send mail.
- Calendar is read/write, but still intended to stay behind confirmation flows.

## Tool call examples

- Search inbox:
  - `google_gmail_search(account="pteverywhere", query="is:unread in:inbox")`
- Read message:
  - `google_gmail_read(account="mindmechanics", messageId="...")`
- Create a draft:
  - `google_gmail_compose(account="personal", to="someone@example.com", subject="Hello", body="Draft body here")`
- List events:
  - `google_calendar_list_events(account="personal")`
- Create event:
  - first call without `confirmed: true`
  - second call with `confirmed: true`
