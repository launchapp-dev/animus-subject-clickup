# animus-subject-clickup

ClickUp task subject backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-clickup --signature-policy strict
```

## Configuration

Required environment:

- `CLICKUP_TOKEN`
- `CLICKUP_LIST_ID`

Optional environment:

- `CLICKUP_BASE_URL` defaults to `https://api.clickup.com/api/v2`
- `CLICKUP_READY_STATUS`
- `CLICKUP_IN_PROGRESS_STATUS`
- `CLICKUP_BLOCKED_STATUS`
- `CLICKUP_DONE_STATUS`
- `CLICKUP_CANCELLED_STATUS`

## Subject Kind

This plugin serves `clickup.task` subjects. Subject ids are shaped as:

```text
clickup.task:86abc1234
```

ClickUp native statuses are mapped heuristically by name and type. Set the
status environment variables when you want Animus status changes to write exact
workspace-specific status names.
