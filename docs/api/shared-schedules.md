# Shared AI Schedules & Project Subscriptions

Shared definitions are immutable published versions; project subscriptions remain independent `ScheduleJob` records. Prompts are not copied, and the publishing project's credentials, Bots, or execution logs are not inherited. Publishing a new version does not alter existing subscriptions.

- `GET /api/shared-schedule-tasks`: Lists the latest version of each published task as a JSON array; signed-in platform users can browse shared definitions.
- `GET /api/shared-schedule-tasks/{id}/versions`: Returns immutable definitions in reverse version order; unknown task returns `404`.
- `POST /api/schedule-jobs/{id}/publish`: Publishes a shared version from a standalone AI task. The caller must have write permission on the source project. Request body: `name, description, prompt, parameters, changeNote, baseVersion`. Initial publish uses `baseVersion=0`, subsequent publishes use the current latest version; concurrent updates return `409`. Trigger configurations and subscriptions cannot be re-published.
- `PUT/POST /api/schedule-jobs`: Subscriptions specify `skipDispatch=true, sharedTaskId, sharedTaskVersion, parameterValues, projectId`. The version must be explicitly specified. Parameters are validated on save; the copied prompt is not persisted. Name, schedule, model, enabled state, and notifications still belong to the subscribing project. When schedule/model are omitted on initial creation, defaults from the selected published version are used.
- Upgrades use the same save endpoint by explicitly updating `sharedTaskVersion`. Parameters are re-validated against the new version's definition; there is no implicit upgrade. In-flight runs continue using the version they started with, and subsequent runs use the saved version.
- Reading, saving, running, and deleting subscriptions are authorized against the target project's permissions; execution uses the target project Owner's credentials. Publishers cannot gain write access to subscribing projects via shared definitions.

Parameter schema: `{name,label,type,required,default}`, where `type` is `string`/`integer`/`number`/`boolean`, and values are all strings. Prompts reference them via `{{params.days}}`. Up to 20 parameters with unique names; undefined, unknown, missing required, or mistyped values return `400`. Defaults apply only to omitted fields; an explicit empty value cannot bypass required validation. The prompt itself has no length limit, substitution is single-pass, and template expressions inside parameter values are preserved verbatim.

```json
{"name":"Stale Requirement Inspection","prompt":"Check requirements not updated for more than {{params.days}} days and summarize actual results.","parameters":[{"name":"days","label":"Stale Days","type":"integer","required":true,"default":"3"}],"baseVersion":0,"changeNote":"Initial release"}
```

Published versions store only the task definition and recommended schedule. Deleting the source task does not affect published versions or subscriptions, and versions are not pruned by the generic definition history retention window. v1 does not support version deletion, automatic upgrades, or execution identity inheritance.
