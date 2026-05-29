import { describe, expect, it } from "vitest";
import { createPayload, matchesFilters, nativeStatusFor, parseTaskId, statusFromTask, subjectFromTask, toIso, updatePayload } from "./index.js";

const config = {
  baseUrl: "https://api.clickup.com/api/v2",
  token: "token",
  listId: "901",
  statusMap: {
    ready: "open",
    "in-progress": "doing",
    blocked: "blocked",
    done: "complete",
    cancelled: "cancelled",
  },
};

const task = {
  id: "86abc1234",
  custom_id: null,
  name: "Ship onboarding",
  text_content: "Finish the onboarding flow.",
  status: { status: "doing", type: "custom", color: "#00f" },
  date_created: "1767225600000",
  date_updated: "1767312000000",
  assignees: [{ id: 42, username: "Sam", email: "sam@example.com" }],
  tags: [{ name: "growth" }],
  url: "https://app.clickup.com/t/86abc1234",
  priority: { id: "1", priority: "high", orderindex: "2" },
};

describe("ClickUp subject mapping", () => {
  it("parses canonical ids and raw ids", () => {
    expect(parseTaskId("clickup.task:86abc1234")).toBe("86abc1234");
    expect(parseTaskId("86abc1234")).toBe("86abc1234");
  });

  it("maps native statuses", () => {
    expect(statusFromTask(task)).toBe("in-progress");
    expect(statusFromTask({ ...task, status: { status: "In Progress" } })).toBe("in-progress");
    expect(statusFromTask({ ...task, status: { status: "Blocked" } })).toBe("blocked");
    expect(statusFromTask({ ...task, status: { status: "Done", type: "closed" } })).toBe("done");
  });

  it("uses configured native status names for writes", () => {
    expect(nativeStatusFor(config, "in-progress")).toBe("doing");
    expect(nativeStatusFor({ ...config, statusMap: {} }, "in-progress")).toBe("in progress");
  });

  it("builds create and update payloads", () => {
    expect(createPayload(config, { kind: "clickup.task", title: "New task", status: "done", labels: ["growth"], assignee: "42" })).toMatchObject({
      name: "New task",
      status: "complete",
      tags: ["growth"],
      assignees: [42],
    });
    expect(updatePayload(config, { status: "blocked", custom: { name: "Blocked task" } })).toMatchObject({
      status: "blocked",
      name: "Blocked task",
    });
  });

  it("applies filters and date conversion", () => {
    expect(toIso("1767225600000")).toBe("2026-01-01T00:00:00.000Z");
    expect(matchesFilters(task, { labels_all: ["growth"], assignee: ["42"] })).toBe(true);
    expect(matchesFilters(task, { labels_all: ["support"] })).toBe(false);
    expect(matchesFilters(task, { updated_since: "2026-02-01T00:00:00.000Z" })).toBe(false);
  });

  it("emits required Animus subject fields", () => {
    expect(subjectFromTask(task)).toMatchObject({
      id: "clickup.task:86abc1234",
      kind: "clickup.task",
      title: "Ship onboarding",
      assignee: "Sam",
      native_status: "doing",
    });
  });
});
