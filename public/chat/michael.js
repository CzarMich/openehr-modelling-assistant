import { attachCompanionPosition } from "/chat/companion-position.js";

// Local guidance only: this companion makes no network requests or model calls.
const hiddenKey = "modeller.michael.hidden";
const seenKey = "modeller.michael.seen";
const stillKey = "modeller.michael.still";
const preference = (key) => {
    try {
        return localStorage.getItem(key) === "true";
    } catch {
        return false;
    }
};
function remember(key, value) {
    try {
        localStorage.setItem(key, String(value));
    } catch {
        /* Optional browser preference. */
    }
}
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const tips = {
    prompts: [
        [
            "Give the task a clear finish",
            "State the outcome, source format, target FHIR release/profile, constraints and what needs human review. Ask the agent to report unresolved meanings.",
        ],
        [
            "Use a small, safe example",
            "Provide a schema, a data dictionary and a few synthetic examples. Keep real patient records, identifiers and credentials out of prompts.",
        ],
        [
            "Be precise about your models",
            "Supply the actual StructureDefinitions and applicable openEHR templates, with versions and provenance. Their names alone do not define a mapping.",
        ],
        [
            "Describe the rule, then its exceptions",
            "Explain what each source row means, the expected result, missing-value behaviour, units, time zone and cases that must be quarantined.",
        ],
    ],
    tokens: [
        [
            "Explore a little at a time",
            "Search the relevant schema first, then inspect only the necessary tables or fields. A bounded discovery job is more useful than pasting an entire database catalogue.",
        ],
        [
            "Reuse verified work",
            "Refer to the existing project, model version and source fingerprint. Ask for the specific change you need instead of regenerating unchanged models.",
        ],
        [
            "Ask for the right amount of output",
            "Specify a concise answer, a changed section, or the exact artifact you need. Group related questions and state the acceptance criteria once.",
        ],
        [
            "Keep AI out of the record loop",
            "Use AI to help design and review mappings. Let confirmed deterministic rules process records; that does not require a model call for every record.",
        ],
    ],
};
const root = document.createElement("aside");
root.id = "michael-companion";
root.className = "michael-companion";
root.setAttribute("aria-label", "Leticia, optional workspace guidance");
root.innerHTML = `
<section class="michael-panel" id="michael-panel" aria-label="Leticia's guidance" hidden>
  <header class="leticia-header">
    <div><p class="michael-kicker">LETICIA</p><span class="leticia-presence"><i aria-hidden="true"></i> Local workspace guide</span></div>
    <div class="leticia-header-actions">
      <details class="leticia-settings"><summary aria-label="Leticia settings" title="Leticia settings">⚙</summary><div>
        <p class="michael-move-hint">Drag my portrait to move me. Alt + arrow keys work too.</p>
        <label><input type="checkbox" data-michael-still /> Reduce Leticia’s motion</label>
        <button type="button" class="michael-reset">Reset position</button>
        <button type="button" data-topic="prompts">Prompt tips</button>
        <button type="button" data-topic="tokens">Save tokens</button>
      </div></details>
      <button type="button" class="michael-hide" aria-label="Hide Leticia" title="Hide Leticia">−</button>
      <button type="button" class="michael-close" aria-label="Close Leticia's suggestion" title="Close help">×</button>
    </div>
  </header>
  <div class="leticia-body">
    <h2 class="michael-heading">How can I help here?</h2><p class="michael-copy"></p>
    <nav class="michael-topics" aria-label="Local help actions">
      <button type="button" data-local-action="warnings">Explain warnings</button>
      <button type="button" data-local-action="progress">Show progress</button>
      <button type="button" data-local-action="guide">Guide me</button>
    </nav>
    <div class="leticia-dialogue" role="log" aria-live="polite" aria-label="Local help conversation"></div>
  </div>
  <form class="leticia-ask"><label class="leticia-input-label" for="leticia-question">Ask Leticia about this workspace</label><div><input id="leticia-question" maxlength="300" autocomplete="off" placeholder="What can I do here?" /><button type="submit" aria-label="Ask Leticia" title="Ask Leticia">↑</button></div></form>
  <footer class="michael-panel-footer"><span>Runs locally · no AI tokens</span><button type="button" data-local-action="help">Open help</button></footer>
</section>
<button type="button" class="michael-character" aria-label="Ask Leticia for prompt and token tips" aria-controls="michael-panel" aria-expanded="false">
<svg viewBox="0 0 100 136" aria-hidden="true" focusable="false">
 <defs><linearGradient id="leticia-coat" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#32715d"/><stop offset="1" stop-color="#174734"/></linearGradient></defs>
 <ellipse cx="50" cy="128" rx="29" ry="4" fill="#18394d" opacity=".13"/>
 <g class="michael-body">
  <path d="M17 76V39C17 1 80 0 83 39v38Z" fill="#293d34"/>
  <path d="M20 124v-17c0-21 60-21 60 0v17Z" fill="url(#leticia-coat)"/>
  <path d="m37 94 13 13 13-13-7-8H44Z" fill="#e2aa81"/>
  <path d="M25 42c0-31 50-31 50 0v22c0 31-50 31-50 0Z" fill="#edbd98"/>
  <path d="M23 45C18 7 74 5 78 44 61 39 52 24 48 23 43 37 32 41 23 45Z" fill="#293d34"/>
  <path d="M32 50q6-4 12 0m12 0q6-4 12 0" fill="none" stroke="#39493b" stroke-width="2.3" stroke-linecap="round"/>
  <g class="michael-eye"><ellipse cx="38" cy="58" rx="5.5" ry="6" fill="#fff"/><g class="michael-pupil"><circle cx="38" cy="59" r="3" fill="#243f32"/></g></g>
  <g class="michael-eye"><ellipse cx="62" cy="58" rx="5.5" ry="6" fill="#fff"/><g class="michael-pupil"><circle cx="62" cy="59" r="3" fill="#243f32"/></g></g>
  <path d="m49 60-2 9h5" fill="none" stroke="#c58f70" stroke-width="1.5" stroke-linecap="round"/>
  <path class="leticia-smile" d="M41 77q9 8 18 0" fill="none" stroke="#8c4c40" stroke-width="2.3" stroke-linecap="round"/>
  <path d="m36 99 14 9-9 10-10-17m33-2-14 9 9 10 10-17" fill="#dbece0"/>
  <circle cx="70" cy="112" r="4" fill="#d78345"/>
 </g>
</svg><span class="michael-name">Leticia</span></button>`;
const restore = document.createElement("button");
restore.id = "michael-restore";
restore.className = "michael-restore";
restore.type = "button";
restore.textContent = "Show Leticia";
restore.setAttribute("data-show-michael", "");
restore.setAttribute("aria-controls", "michael-panel");
restore.hidden = true;
document.body.append(root, restore);
const panel = root.querySelector(".michael-panel");
const character = root.querySelector(".michael-character");
root.prepend(character);
let active, idleTimer, resetTimer, greetingTimer, arrivalTimer, frame;
let position = { x: 0, y: 0 },
    topic = "prompts";
const next = { prompts: 0, tokens: 0 };
const motion = () => !reduced.matches && !preference(stillKey);
const placement = attachCompanionPosition({
    root,
    character,
    panel,
    beforeMove: () => {
        stopArrival();
        clearTimeout(greetingTimer);
    },
});
character.setAttribute("aria-description", "Drag to move Leticia. Alt + arrow keys move her when focused.");
root.querySelector(".michael-reset").addEventListener("click", () => placement.reset());
function closePanel() {
    panel.hidden = true;
    character.setAttribute("aria-expanded", "false");
    clearTimeout(greetingTimer);
}
function openPanel(title, copy) {
    root.querySelector(".michael-heading").textContent = title;
    root.querySelector(".michael-copy").textContent = copy;
    panel.hidden = false;
    placement.positionPanel();
    character.setAttribute("aria-expanded", "true");
    clearTimeout(greetingTimer);
}
function showTip(category) {
    topic = category;
    const entries = tips[category],
        entry = entries[next[category]++ % entries.length];
    openPanel(entry[0], entry[1]);
}
function idle() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(
        () => {
            if (!root.hidden && !document.hidden && motion()) {
                const expression = Math.random();
                root.classList.add(
                    expression < 0.1 ? "michael-looking" : expression < 0.35 ? "michael-curious" : "michael-blink",
                );
                resetTimer = setTimeout(
                    () => root.classList.remove("michael-curious", "michael-blink", "michael-looking"),
                    1100,
                );
            }
            if (!root.hidden) idle();
        },
        12000 + Math.random() * 14000,
    );
}
function stopArrival() {
    clearTimeout(arrivalTimer);
    root.classList.remove("michael-arriving");
}
function greet() {
    if (root.hidden || preference(seenKey)) return;
    remember(seenKey, true);
    openPanel(
        "Hi, I’m Leticia.",
        "I can explain warnings, show progress and guide you around this workspace. My help runs locally without AI tokens.",
    );
    // No focus changes or repeated interruptions; the greeting quietly closes itself.
    greetingTimer = setTimeout(closePanel, 12000);
}
function show() {
    active?.abort();
    active = new AbortController();
    root.hidden = false;
    placement.refresh();
    restore.hidden = true;
    remember(hiddenKey, false);
    if (motion()) {
        document.addEventListener(
            "pointermove",
            (event) => {
                position = { x: event.clientX, y: event.clientY };
                if (frame || document.hidden) return;
                frame = requestAnimationFrame(() => {
                    frame = null;
                    const box = character.getBoundingClientRect(),
                        x = box.left + box.width / 2,
                        y = box.top + box.height * 0.35;
                    const dx = position.x - x,
                        dy = position.y - y,
                        distance = Math.max(1, Math.hypot(dx, dy));
                    root.style.setProperty("--michael-gaze-x", `${((dx / distance) * 3).toFixed(2)}px`);
                    root.style.setProperty("--michael-gaze-y", `${((dy / distance) * 2.5).toFixed(2)}px`);
                });
            },
            { passive: true, signal: active.signal },
        );
    }
    clearTimeout(idleTimer);
    if (motion()) idle();
    else {
        root.classList.remove("michael-curious", "michael-blink", "michael-looking");
        root.style.setProperty("--michael-gaze-x", "0px");
        root.style.setProperty("--michael-gaze-y", "0px");
    }
}
function hide() {
    placement.cancel();
    closePanel();
    stopArrival();
    active?.abort();
    clearTimeout(idleTimer);
    clearTimeout(resetTimer);
    if (frame) cancelAnimationFrame(frame);
    frame = null;
    root.hidden = true;
    restore.hidden = false;
    remember(hiddenKey, true);
    remember(seenKey, true);
    restore.focus({ preventScroll: true });
}

function localState() {
    const replies = [...document.querySelectorAll(".message.assistant")],
        reply = replies.at(-1);
    const tools = reply ? [...reply.querySelectorAll(".tool-chip")] : [];
    return {
        running: !!document.querySelector("#stop:not([hidden])"),
        completed: tools.filter((t) => t.dataset.status === "completed"),
        failed: tools.filter((t) => t.dataset.status === "failed"),
        section: document.body.dataset.section || "chat",
    };
}
function showContext() {
    const state = localState();
    root.classList.toggle("leticia-working", state.running);
    openPanel(
        "How can I help here?",
        state.failed.length
            ? "There are " +
                  state.failed.length +
                  " recorded tool warnings in the latest response. I can explain them and show which steps followed."
            : state.running
              ? "The modeller is working. You can add information in the main message box while it continues."
              : "I'm here to help you find your way around, understand warnings and recover your work.",
    );
}
function sayLocal(question, answer) {
    const log = root.querySelector(".leticia-dialogue");
    for (const [kind, value] of [
        ["question", question],
        ["answer", answer],
    ]) {
        const line = document.createElement("p");
        line.className = "leticia-" + kind;
        line.textContent = value;
        log.append(line);
    }
    while (log.children.length > 8) log.firstElementChild.remove();
    log.scrollTop = log.scrollHeight;
    placement.positionPanel();
    root.classList.add("leticia-responding");
    setTimeout(() => root.classList.remove("leticia-responding"), 700);
}
function highlight(target) {
    if (!target) return false;
    target.scrollIntoView({ block: "nearest", behavior: reduced.matches ? "instant" : "smooth" });
    target.classList.add("leticia-highlight");
    target.focus?.({ preventScroll: true });
    setTimeout(() => target.classList.remove("leticia-highlight"), 4000);
    return true;
}
function guide() {
    const composer = document.querySelector("#message:not(:disabled)");
    if (composer) {
        highlight(composer);
        return "I've highlighted the main message box. Describe what you want to model, attach its source and choose the destination in Chat settings. Existing chats keep their project and retained drafts. Let the modelling agent handle clinical authoring and validation.";
    }
    const signIn = document.querySelector('a[href*="/auth/login"]');
    if (signIn) {
        highlight(signIn);
        return "Sign in first to connect your modelling agent and use the chat. You can also explore Models and Help before signing in.";
    }
    highlight(document.querySelector("#tab-models"));
    return "I've highlighted Models, where you can explore existing artifacts. Connect your modelling provider in Chat settings to start an authoring conversation.";
}
function explainWarnings() {
    const state = localState();
    if (!state.failed.length)
        return "There are no recorded tool failures in the latest response. Clinical and terminology findings still need the artifact's validation report; a green tool indicator is not clinical approval.";
    return state.failed
        .slice(-4)
        .map((t) => {
            const code = t.dataset.failureCode || "";
            const name = t.dataset.toolName || "";
            const later = state.completed.some(
                (n) =>
                    n.dataset.toolName === name &&
                    n.dataset.itemId &&
                    n.dataset.itemId === t.dataset.itemId &&
                    Number(n.dataset.sequence) > Number(t.dataset.sequence),
            );
            const explanation =
                code === "CHECKPOINT_NOT_FOUND"
                    ? "The agent used a checkpoint ID that was not available. It should list retained checkpoints and use an exact returned ID."
                    : code === "AUTHORING_FAMILY_MISMATCH" ||
                        (name === "template_build_oet" && t.textContent.includes("inventory name"))
                      ? "The build name did not match the selected template family. The agent should continue the selected family using its inventory name."
                      : name === "model_inspect"
                        ? "Model inspection failed. Template sources need native compilation with their exact dependencies; the diagnostic report is needed before treating this as resolved."
                        : "This operation reported a problem. Open its diagnostic details and keep the finding unresolved until a relevant successful check confirms recovery.";
            return (
                explanation +
                (later
                    ? " A later operation for the same selected family completed; inspect its result to confirm recovery."
                    : "")
            );
        })
        .join("\n\n");
}
function localAnswer(question) {
    const q = question.toLowerCase(),
        state = localState();
    if (/warn|error|fail|checkpoint|inspect/.test(q)) return explainWarnings();
    if (/progress|status|where|continue|resume|limit|recover/.test(q)) {
        if (!state.completed.length && !state.failed.length)
            return "There is no recorded modelling response on this screen yet. Start in the main chat; I can help you find settings, understand warnings and recover drafts as you go.";
        return (
            "Latest response: " +
            state.completed.length +
            " completed tool steps · " +
            state.failed.length +
            " recorded warnings.\n\nLook under Artefacts and recovered drafts for your retained work. Continue the current family and draft; completed saves need matching revision and readback evidence."
        );
    }
    if (/token|cost|local|privacy/.test(q))
        return "My guidance runs in this browser without model calls. I read UI status, not patient records. Use retained draft IDs, targeted source sections and existing project state to avoid resending large files. The modelling agent uses its separate model connection.";
    if (/save|github|repo|folder/.test(q))
        return "Choose the destination in Chat settings → Sources & repositories. A built draft is not yet a confirmed save. Review the exact file changes, confirm the save and check the returned revision and readback. Save tokens and passwords only in the secure connection form.";
    if (/fhir|openehr|archetype|template|terminolog|ckm/.test(q))
        return "Use Models for openEHR artifacts and FHIR modelling for profiles and other FHIR resources where available. The modelling agent retrieves exact source versions and dependencies, checks terminology and validates drafts. I can guide the workspace; clinical modelling questions belong in the main chat.";
    if (/hello|hi\b|hey/.test(q))
        return "Hello! I'm Leticia, your local workspace guide. I can explain warnings, show progress, help you find settings or walk you through the next UI step.";
    if (/guide|start|help|how/.test(q)) return guide();
    return "I can help with workspace navigation, warnings, progress, saved drafts, repositories and token use. Try “explain these warnings” or “where is my saved work?”. For clinical authoring, put your request in the main modelling chat.";
}
root.querySelector(".leticia-ask").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = root.querySelector("#leticia-question"),
        question = input.value.trim();
    if (!question) return;
    input.value = "";
    sayLocal(question, localAnswer(question));
});
for (const button of root.querySelectorAll("[data-local-action]"))
    button.addEventListener("click", () => {
        const action = button.dataset.localAction;
        if (action === "help") {
            location.hash = "help";
            closePanel();
            return;
        }
        const label =
            action === "warnings" ? "Explain these warnings" : action === "progress" ? "Show my progress" : "Guide me";
        sayLocal(label, action === "guide" ? guide() : localAnswer(label));
    });

root.addEventListener("focusin", () => clearTimeout(greetingTimer));
root.addEventListener("pointerenter", () => clearTimeout(greetingTimer), { passive: true });
character.addEventListener("click", () => {
    stopArrival();
    if (panel.hidden) showContext();
    else closePanel();
});
root.querySelector(".michael-close").addEventListener("click", () => {
    closePanel();
    character.focus();
});
root.querySelector(".michael-hide").addEventListener("click", hide);
for (const button of root.querySelectorAll("[data-topic]"))
    button.addEventListener("click", () => showTip(button.dataset.topic));
root.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
        closePanel();
        character.focus();
        event.stopPropagation();
    }
});
for (const button of document.querySelectorAll("[data-show-michael]"))
    button.addEventListener("click", () => {
        stopArrival();
        remember(seenKey, true);
        show();
        showContext();
        character.focus();
    });
for (const checkbox of document.querySelectorAll("[data-michael-still]")) {
    checkbox.checked = preference(stillKey);
    checkbox.addEventListener("change", () => {
        remember(stillKey, checkbox.checked);
        stopArrival();
        root.classList.remove("michael-curious", "michael-blink", "michael-looking");
        root.style.setProperty("--michael-gaze-x", "0px");
        root.style.setProperty("--michael-gaze-y", "0px");
        if (!root.hidden) show();
    });
}
reduced.addEventListener("change", () => {
    stopArrival();
    if (!root.hidden) show();
});
if (preference(hiddenKey)) {
    root.hidden = true;
    restore.hidden = false;
} else {
    show();
    greet();
}
