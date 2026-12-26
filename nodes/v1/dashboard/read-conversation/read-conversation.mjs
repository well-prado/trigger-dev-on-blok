// The form of the playground. After resources…playground.action.tsx of Trigger.dev 4.9.10 (Apache-2.0, see NOTICE).
const NEW = "New conversation";
const refuse = (message) => {
  throw Object.assign(new Error(message), { code: "invalid_request" });
};
function parsed(text, message) {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return message ? refuse(message) : undefined;
  }
}
/** A whole number of the form, or nothing. */
function amount(form, name) {
  if (!form[name]) return undefined;
  const value = Number(form[name]);
  return Number.isInteger(value) && value > 0 ? value : refuse(`${name} must be a whole number above zero`);
}
const textOf = (message) => message?.parts?.find?.((part) => part?.type === "text")?.text ?? message?.content;
function nameAfter(message) {
  const text = textOf(message);
  if (typeof text !== "string" || !text) return NEW;
  return text.length > 60 ? `${text.slice(0, 60)}...` : text;
}

function configOf(form, clientData) {
  const payload = parsed(form.payload, "Invalid payload JSON") ?? {};
  const tags = [`chat:${form.chatId}`, "playground:true", ...(form.tags ?? "").split(",").map((tag) => tag.trim()).filter(Boolean)].slice(0, 10);
  const config = {
    // The first run starts before the first message comes, so it has none yet.
    basePayload: { messages: [], trigger: "preload", ...payload, chatId: form.chatId, ...(clientData ? { metadata: clientData } : {}) },
    machine: form.machine || undefined,
    tags,
    maxAttempts: amount(form, "maxAttempts"),
    maxDuration: amount(form, "maxDuration"),
    lockToVersion: form.version || undefined,
    region: form.region || undefined,
  };
  return { payload, config: Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined)) };
}

export default function execute({ form }) {
  const { intent } = form;
  if (intent === "delete" && !form.deleteConversationId) refuse("deleteConversationId is required");
  if ((intent === "start" || intent === "save") && !form.chatId) refuse("chatId is required");
  const chatId = intent === "create" ? crypto.randomUUID() : (form.chatId ?? "");
  const clientData = parsed(form.clientData);
  const messages = parsed(form.messages, "Invalid messages JSON");
  const started = intent === "start" ? configOf(form, clientData) : undefined;
  const first = started ? started.payload.messages?.[0] : Array.isArray(messages) ? messages.find((message) => message?.role === "user") : undefined;
  return {
    chatId,
    title: nameAfter(first),
    clientData: clientData === undefined ? null : JSON.stringify(clientData),
    messages: messages === undefined ? null : JSON.stringify(messages),
    triggerConfig: started?.config ?? {},
  };
}
