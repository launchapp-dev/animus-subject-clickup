import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectCreateRequest, type SubjectListParams, type SubjectPatch, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-clickup";
const VERSION = "0.1.0";
const SUBJECT_KIND = "clickup.task";

interface Config {
  baseUrl: string;
  token: string;
  listId: string;
  statusMap: Partial<Record<SubjectStatus, string>>;
}

interface ClickUpStatus {
  status?: string;
  type?: string;
  color?: string;
  orderindex?: number;
}

interface ClickUpUser {
  id?: number | string;
  username?: string;
  email?: string;
  color?: string;
}

interface ClickUpTag {
  name?: string;
  tag_fg?: string;
  tag_bg?: string;
}

interface ClickUpPriority {
  id?: string;
  priority?: string;
  color?: string;
  orderindex?: string;
}

interface ClickUpTask {
  id: string;
  custom_id?: string | null;
  name?: string;
  text_content?: string;
  description?: string;
  status?: ClickUpStatus;
  date_created?: string | number;
  date_updated?: string | number;
  date_closed?: string | number | null;
  assignees?: ClickUpUser[];
  tags?: ClickUpTag[];
  url?: string;
  priority?: ClickUpPriority | null;
  list?: { id?: string; name?: string };
  folder?: { id?: string; name?: string };
  space?: { id?: string; name?: string };
}

interface ClickUpListResponse {
  tasks?: ClickUpTask[];
  last_page?: boolean;
}

function readConfig(): Config {
  const token = process.env.CLICKUP_TOKEN;
  const listId = process.env.CLICKUP_LIST_ID;
  if (!token) throw new Error("CLICKUP_TOKEN is required");
  if (!listId) throw new Error("CLICKUP_LIST_ID is required");
  return {
    baseUrl: (process.env.CLICKUP_BASE_URL ?? "https://api.clickup.com/api/v2").replace(/\/+$/, ""),
    token,
    listId,
    statusMap: {
      ready: process.env.CLICKUP_READY_STATUS,
      "in-progress": process.env.CLICKUP_IN_PROGRESS_STATUS,
      blocked: process.env.CLICKUP_BLOCKED_STATUS,
      done: process.env.CLICKUP_DONE_STATUS,
      cancelled: process.env.CLICKUP_CANCELLED_STATUS,
    },
  };
}

function toIso(value: string | number | null | undefined): string | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const text = String(value);
  const millis = /^\d+$/.test(text) ? Number(text) : Date.parse(text);
  if (!Number.isFinite(millis)) return undefined;
  return new Date(millis).toISOString();
}

function taskId(id: string): string {
  return `${SUBJECT_KIND}:${id}`;
}

function parseTaskId(id: string): string {
  if (id.startsWith(`${SUBJECT_KIND}:`)) return id.slice(`${SUBJECT_KIND}:`.length);
  if (/^[A-Za-z0-9_-]+$/.test(id)) return id;
  throw new Error(`expected id '${SUBJECT_KIND}:<task-id>', got '${id}'`);
}

function normalizedName(value: string | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

function statusFromTask(task: ClickUpTask): SubjectStatus {
  const name = normalizedName(task.status?.status);
  const type = normalizedName(task.status?.type);
  if (type === "closed" || name === "closed" || name === "complete" || name === "completed" || name === "done") return "done";
  if (name.includes("cancel")) return "cancelled";
  if (name.includes("block") || name.includes("stuck") || name.includes("hold")) return "blocked";
  if (name.includes("progress") || name.includes("doing") || name.includes("review") || name.includes("active")) return "in-progress";
  return "ready";
}

function nativeStatus(task: ClickUpTask): string | undefined {
  return task.status?.status ?? task.status?.type;
}

function tagLabels(task: ClickUpTask): string[] {
  return (task.tags ?? []).map((tag) => tag.name).filter((name): name is string => Boolean(name));
}

function assigneeName(task: ClickUpTask): string | undefined {
  const user = task.assignees?.[0];
  return user?.username ?? user?.email ?? (user?.id === undefined ? undefined : String(user.id));
}

function subjectFromTask(task: ClickUpTask): Subject {
  return {
    id: taskId(task.id),
    kind: SUBJECT_KIND,
    title: task.name ?? task.id,
    description: task.text_content || task.description || undefined,
    status: statusFromTask(task),
    created_at: toIso(task.date_created) ?? toIso(task.date_updated) ?? new Date().toISOString(),
    updated_at: toIso(task.date_updated) ?? toIso(task.date_created) ?? new Date().toISOString(),
    labels: tagLabels(task),
    assignee: assigneeName(task),
    url: task.url,
    native_status: nativeStatus(task),
    priority: task.priority?.orderindex ? Number(task.priority.orderindex) : undefined,
    custom: {
      clickup_id: task.id,
      custom_id: task.custom_id,
      status: task.status,
      assignees: task.assignees,
      tags: task.tags,
      priority: task.priority,
      list: task.list,
      folder: task.folder,
      space: task.space,
      date_closed: toIso(task.date_closed),
    },
  };
}

function matchesFilters(task: ClickUpTask, params: SubjectListParams): boolean {
  if (params.status && params.status.length > 0 && !params.status.includes(statusFromTask(task))) return false;
  if (params.assignee && params.assignee.length > 0) {
    const values = new Set<string>();
    for (const user of task.assignees ?? []) {
      if (user.id !== undefined) values.add(String(user.id));
      if (user.username) values.add(user.username);
      if (user.email) values.add(user.email);
    }
    if (!params.assignee.some((needle) => values.has(needle))) return false;
  }
  const labels = new Set(tagLabels(task));
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  const updated = toIso(task.date_updated);
  if (params.updated_since && updated && new Date(updated) < new Date(params.updated_since)) return false;
  return true;
}

function nativeStatusFor(config: Config, status: SubjectStatus | undefined): string | undefined {
  if (!status) return undefined;
  return config.statusMap[status] ?? (status === "ready" ? "to do" : status === "in-progress" ? "in progress" : status);
}

function numericAssignee(value: string | undefined): number[] | undefined {
  if (!value) return undefined;
  return /^\d+$/.test(value) ? [Number(value)] : undefined;
}

function createPayload(config: Config, params: SubjectCreateRequest): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: params.title,
    description: params.description,
  };
  const status = nativeStatusFor(config, params.status);
  if (status) body.status = status;
  const assignees = numericAssignee(params.assignee);
  if (assignees) body.assignees = assignees;
  if (params.labels && params.labels.length > 0) body.tags = params.labels;
  if (typeof params.priority === "number") body.priority = params.priority;
  if (params.custom && typeof params.custom.due_date === "string") body.due_date = Date.parse(params.custom.due_date);
  return body;
}

function updatePayload(config: Config, patch: SubjectPatch): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const status = nativeStatusFor(config, patch.status);
  if (status) body.status = status;
  if (patch.custom && typeof patch.custom.name === "string") body.name = patch.custom.name;
  if (patch.custom && typeof patch.custom.description === "string") body.description = patch.custom.description;
  if (patch.custom && typeof patch.custom.due_date === "string") body.due_date = Date.parse(patch.custom.due_date);
  if (patch.assignee !== undefined) {
    const add = numericAssignee(patch.assignee ?? undefined);
    body.assignees = patch.assignee === null ? { rem: [] } : { add: add ?? [] };
  }
  return body;
}

class ClickUpClient {
  constructor(private readonly config: Config) {}

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", this.config.token);
    headers.set("Accept", "application/json");
    if (init.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await fetch(`${this.config.baseUrl}${path}`, { ...init, headers });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`ClickUp API ${response.status} ${response.statusText}: ${body.slice(0, 500)}`);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }

  async list(params: SubjectListParams): Promise<ClickUpListResponse> {
    const page = params.cursor && /^\d+$/.test(params.cursor) ? params.cursor : "0";
    const query = new URLSearchParams({
      page,
      include_closed: "true",
      subtasks: "true",
      order_by: "updated",
      reverse: "true",
    });
    return this.request<ClickUpListResponse>(`/list/${encodeURIComponent(this.config.listId)}/task?${query}`);
  }

  async get(id: string): Promise<ClickUpTask> {
    return this.request<ClickUpTask>(`/task/${encodeURIComponent(id)}`);
  }

  async create(params: SubjectCreateRequest): Promise<ClickUpTask> {
    const created = await this.request<ClickUpTask>(`/list/${encodeURIComponent(this.config.listId)}/task`, {
      method: "POST",
      body: JSON.stringify(createPayload(this.config, params)),
    });
    return this.get(created.id);
  }

  async update(id: string, patch: SubjectPatch): Promise<ClickUpTask> {
    const body = updatePayload(this.config, patch);
    if (Object.keys(body).length > 0) {
      await this.request(`/task/${encodeURIComponent(id)}`, {
        method: "PUT",
        body: JSON.stringify(body),
      });
    }
    for (const tag of patch.labels_add ?? []) await this.addTag(id, tag);
    for (const tag of patch.labels_remove ?? []) await this.removeTag(id, tag);
    if (patch.comment) await this.comment(id, patch.comment);
    return this.get(id);
  }

  async addTag(id: string, tag: string): Promise<void> {
    await this.request(`/task/${encodeURIComponent(id)}/tag/${encodeURIComponent(tag)}`, { method: "POST" });
  }

  async removeTag(id: string, tag: string): Promise<void> {
    await this.request(`/task/${encodeURIComponent(id)}/tag/${encodeURIComponent(tag)}`, { method: "DELETE" });
  }

  async comment(id: string, text: string): Promise<void> {
    await this.request(`/task/${encodeURIComponent(id)}/comment`, {
      method: "POST",
      body: JSON.stringify({ comment_text: text, notify_all: false }),
    });
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: ClickUpClient } | null = null;
  const runtime = (): { client: ClickUpClient } => {
    cached ??= { client: new ClickUpClient(readConfig()) };
    return cached;
  };
  return {
    async list(params) {
      const { client } = runtime();
      const page = params.cursor && /^\d+$/.test(params.cursor) ? Number(params.cursor) : 0;
      const result = await client.list(params);
      const tasks = result.tasks ?? [];
      return {
        subjects: tasks.filter((task) => matchesFilters(task, params)).map(subjectFromTask),
        next_cursor: result.last_page || tasks.length === 0 ? null : String(page + 1),
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client } = runtime();
      return subjectFromTask(await client.get(parseTaskId(params.id)));
    },
    async create(params) {
      const { client } = runtime();
      return subjectFromTask(await client.create(params));
    },
    async update(params) {
      const { client } = runtime();
      return subjectFromTask(await client.update(parseTaskId(params.id), params.patch));
    },
    async status(params) {
      const { client } = runtime();
      return subjectFromTask(await client.update(parseTaskId(params.id), { status: params.status }));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: true,
        supports_pagination: true,
        native_status_values: ["to do", "in progress", "blocked", "done", "cancelled"],
        status_dispatch_hints: [
          { native_status: "to do", status: "ready" },
          { native_status: "in progress", status: "in-progress" },
          { native_status: "done", status: "done" },
        ],
        custom_fields: ["clickup_id", "custom_id", "status", "assignees", "tags", "priority", "list", "folder", "space", "date_closed"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.request("/user");
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export { ClickUpClient, createPayload, matchesFilters, nativeStatusFor, parseTaskId, statusFromTask, subjectFromTask, toIso, updatePayload };

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "ClickUp tasks subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "CLICKUP_TOKEN", description: "ClickUp API token.", required: true, sensitive: true },
    { name: "CLICKUP_LIST_ID", description: "Default ClickUp list id.", required: true },
    { name: "CLICKUP_BASE_URL", description: "ClickUp API base URL. Defaults to https://api.clickup.com/api/v2.", required: false },
    { name: "CLICKUP_READY_STATUS", description: "Native status name for Animus ready.", required: false },
    { name: "CLICKUP_IN_PROGRESS_STATUS", description: "Native status name for Animus in-progress.", required: false },
    { name: "CLICKUP_BLOCKED_STATUS", description: "Native status name for Animus blocked.", required: false },
    { name: "CLICKUP_DONE_STATUS", description: "Native status name for Animus done.", required: false },
    { name: "CLICKUP_CANCELLED_STATUS", description: "Native status name for Animus cancelled.", required: false },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
