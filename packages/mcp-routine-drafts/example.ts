import { createDraftSandbox } from "./sandbox.ts";

// Run with Node 24. Both client names below are simulated on the same synthetic DayFrame account.
const bind = createDraftSandbox();
const owner = crypto.randomUUID();
function client(client: "chatgpt" | "claude") {
  const connection = crypto.randomUUID();
  return bind(() => ({
    owner, connection, client, epoch: 1, revoked: false, expiresAtMs: Date.now() + 600_000,
    scopes: ["routine_drafts:read", "routine_drafts:save", "routine_drafts:archive"],
  }));
}

const chat = client("chatgpt"), claude = client("claude");
function call(agent: typeof chat, name: string, input: object) {
  const reply = agent.callTool(name, input);
  if (reply.isError) throw new Error(reply.content[0].text);
  return JSON.parse(reply.content[0].text);
}

function review(agent: typeof chat, input: object) {
  const proposal = call(agent, "preview_routine_draft", input);
  const draft = proposal.after;
  const summary = draft.steps.map((step: { title: string; minutes: number }) => step.title + " " + step.minutes + "분").join(" → ");
  console.log(draft.name + " · " + summary + " · 총 " + draft.total_minutes + "분 · 미리보기");
  // This fixture accepts the proposed draft change. It never approves applying it to today's habits.
  const saved = call(agent, proposal.next_tool, { preview_id: proposal.preview_id });
  console.log("r" + saved.saved_revision + (draft.archived ? " 보관함" : " 초안 목록") + " · 실행 및 알림 없음");
  return { draft_id: saved.draft_id, expected_revision: saved.saved_revision };
}

console.log("모의 ChatGPT — 평일 출근 전 루틴 초안 만들어 줘.");
review(chat, {
  action: "create", name: "출근 전", weekdays: [1, 2, 3, 4, 5],
  steps: [{ title: "물 마시기", minutes: 2 }, { title: "스트레칭", minutes: 8 }, { title: "가방 챙기기", minutes: 5 }],
});
console.log("모의 Claude — 스트레칭을 5분으로 줄이고 가방 챙기기를 8분으로 늘려 줘.");
const [listed] = call(claude, "list_routine_drafts", {}).drafts;
review(claude, {
  action: "edit", draft_id: listed.draft_id, expected_revision: listed.revision,
  steps: [listed.steps[0], { ...listed.steps[1], minutes: 5 }, { ...listed.steps[2], minutes: 8 }],
});
console.log("모의 ChatGPT — 출근 전 초안을 목록에서 빼 줘.");
const [updated] = call(chat, "list_routine_drafts", {}).drafts;
const hidden = review(chat, { action: "archive", draft_id: updated.draft_id, expected_revision: updated.revision });
console.log("모의 ChatGPT — 방금 보관한 초안을 다시 보여 줘.");
review(chat, { action: "restore", ...hidden });
