# AI Analyst (LLM Integration) — PRD + Implementation Notes

> Historical design. The current shared patient experience is documented in
> [AI recommendations](AIRecommendations.md). Analysis logic below remains as
> reusable infrastructure and compatibility support.

> Date: 2026-01-24

This document specifies the **AI Analyst** feature for `shaniDms22`.

The goal is to add a new bottom tab that provides **LLM-powered insights** using the user’s own Nightscout data.

Key constraints for this repo:

- **No free LLM tokens**: the user must provide their own API key/token.
- **OpenAI first**, but the code must be **provider-agnostic** so we can add other LLMs later.
- Reuse existing Nightscout fetching, hypo investigation logic, UI patterns, and disclaimer standards.

---

## 0) High-level UX

### 0.1 Entry point

- New bottom tab label: **"AI Analyst"**
- Behavior when token is missing: **Visible but locked**.

Locked screen copy (exact):

- Title: **"AI Analyst"**
- Body: **"To use AI Analyst, add your own LLM API key in Settings. This feature sends your health data to the selected LLM provider."**
- Primary button: **"Open Settings"**

### 0.2 Main flow (when token exists)

Instead of a blank chat, the user starts by selecting a **Mission** (guided investigations).

Flow:

1. User enters AI Analyst tab.
2. User selects a mission card (e.g. Hypo Detective).
3. App performs local data preparation (progress UI).
4. App sends compact structured context + mission prompt to LLM.
5. The LLM returns a "Briefing".
6. User continues in chat to refine the analysis.

---

## 1) “No free tokens” requirement

### 1.1 Data model

We store user-provided LLM configuration in local storage.

- Storage: **AsyncStorage** (acceptable for now).
- Token/key name: `apiKey` (provider-specific).

### 1.2 Gating rules

- If `apiKey` is empty/missing: show locked screen.
- If `apiKey` is present but invalid: show an error with a "Fix in Settings" CTA.

### 1.3 Visibility toggle

- A Settings toggle controls whether the **AI Analyst tab** is visible.
- Default: **ON**.

---

## 2) Providers and architecture

### 2.1 Provider-agnostic design

Implement a thin interface for providers:

- `LLMProvider` interface: `sendChat(request) -> response`
- `OpenAIProvider` implementation (v1)
- Later: add more providers by implementing the same interface.

This keeps UI and context builders independent of OpenAI specifics.

### 2.2 Models

- Default: OpenAI chat model.
- The model name is **configurable in Settings** (string; no hard validation).

---

## 3) Safety + disclosure

This app is informational; do not position outputs as medical prescriptions.

### 3.1 Disclosure (required)

- Show a short disclosure text on the locked screen and on the mission screen:
  - **"AI Analyst sends your diabetes data (BG, treatments, device status) to an external LLM provider to generate insights."**

### 3.2 Disclaimer text

Reuse the app’s current disclaimer tone (see Oracle):

- **"Informational only. Not medical advice. Always follow your clinician’s guidance and your therapy settings."**

---

## 4) Missions (initial set)

### Mission A: Hypo Detective (MVP)

User intent:

- “Why do I keep going low?”
- “What patterns exist in my severe hypos?”

Data strategy (reuse existing logic):

- Use user-configured thresholds from `GlucoseSettingsContext`.
- Use Trends/Hypo Investigation logic to extract recent severe hypo events.
- Build a compact JSON list of events with context windows and treatment summaries.

Suggested defaults:

- Range: last **30–60 days**
- Max events sent to LLM: **10–15** (to control cost/latency)

Context for each event should include (best effort):

- Local time bucket (day-of-week + hour)
- nadir BG
- duration/time under threshold
- IOB/COB at nadir (if device status exists)
- bolus summary near event (e.g. last 1h)
- carbs summary near event (e.g. last 2h)
- temp basal / pump actions near event (if available)

LLM output requirements:

- Start with a short “What I found” summary.
- Provide 2–4 likely hypotheses, framed as “data suggests”.
- Provide “What to look at next” questions.

### Mission B: Morning Spikes (v2)

Analyze wake-up highs / dawn phenomenon patterns.

### Mission C: Loop Tuner (v2)

Lightweight analysis based on profile + post-meal outcomes.

### Mission D: Food Strategist (v2)

Search history for similar meal notes (if present), compare outcomes.

---

## 5) Context Builder (local processing)

The LLM is only as good as the **structured context** we send.

### 5.1 Principles

- Do heavy work locally; send only derived summaries.
- Reuse existing fetchers/utilities.
- Keep UI responsive; yield during long scans (pattern used by Oracle’s progressive compute).

### 5.2 Code reuse targets (existing repo)

Nightscout fetchers:

- `src/api/apiRequests.ts`

Hypo Investigation:

- `src/containers/MainTabsNavigator/Containers/Trends/HypoInvestigationScreen.tsx`
- `src/containers/MainTabsNavigator/Containers/Trends/utils/hypoInvestigation.utils`

Treatments mapping:

- `src/utils/nightscoutTreatments.utils.ts`

IOB/COB patterns:

- `src/hooks/useLatestNightscoutSnapshot.ts`
- `src/services/oracle/oracleMatching.ts` (device status nearest lookup)

---

## 6) UI requirements

### 6.1 Dashboard (Mission picker)

- Grid or list of mission cards (4 max for v1).
- Each card has:
  - Title
  - One-line subtitle
  - Icon

### 6.2 Mission screen

- Progress UI while building context:
  - Example: “Scanning last 30 days…” / “Finding severe lows…” / “Summarizing treatments…”
- Shows disclaimer/disclosure.
- Chat UI:
  - Message list
  - Input box
  - “Regenerate briefing” action (optional)

### 6.3 Markdown rendering

- Nice-to-have: markdown rendering for lists/bold.
- If we don’t add a markdown dependency in v1, render plain text with simple styling.

---

## 7) Technical decisions

### 7.1 Frontend vs backend

- Native and web clients call the authenticated ShaniDms backend. Only the backend calls OpenAI.
- User-provided keys live in the encrypted account vault. Native saves may stage a key in the device secure store until synchronization succeeds; ordinary preferences never contain keys.
- Saving a key and testing model access are separate actions. See [backend deployment and AI connection diagnostics](BACKEND_DEPLOYMENT.md).
- The setup screen opens the official OpenAI key page. No general third-party ChatGPT inference login is documented in the [OpenAI authentication guide](https://developers.openai.com/api/reference/overview). Anthropic explicitly disallows third-party Claude.ai subscription login in its [credential rules](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use). The app currently supports OpenAI API keys.

### 7.2 Testing

- Unit tests for context builder output shape and edge cases.
- Add E2E testIDs consistent with `src/constants/E2E_TEST_IDS.ts`.

---

## 8) Implementation plan (concrete)

1. Use `AiSettingsContext` for non-secret preferences and account-scoped credential synchronization. Store pending keys only in Keychain/Keystore and confirmed keys only in the server vault.
2. Add Settings UI section for entering API key + disclosure text.
3. Add AI Analyst tab with:
   - Locked screen (no key)
   - Dashboard screen (missions)
   - Mission screen (Hypo Detective v1)
4. Build `HypoDetectiveContextBuilder` that reuses hypo investigation utilities and Nightscout fetchers.
5. Add provider interface + `OpenAIProvider` implementation.
6. Wire chat + briefing to provider calls.
7. Add tests (context builder + provider request formatting stubs).

## Personal chat

The AI destination opens a conversation without launching a model request.
Reports remain available from the overflow menu. The shared chat runtime
uses the existing account and workspace memory store, conversation retention,
cancellation, feedback, and output checks. The writer has one conversational
goal at a time. It can combine an answer to a prior question with a request
for further analysis. A profile review with repeated low readings can inspect
up to two dated examples before asking about missing context.
When the assistant asks whether a remembered routine still applies, a quick
reply fills an editable draft. Sending remains a separate action.

### Personal details on this device

The chat can suggest one exact excerpt of the user's message. The planner
can nominate a quote within its existing request. A local check rejects
invented text, common secret formats and opt-outs. Only a deliberate save
or manual edit creates a note. A proposed replacement shows the earlier
text. An unsaved detail stays in the current transcript and is never added
to a cross-thread question index. The same chat can use its recent turns
even when personalization is disabled. A new personal chat uses approved
details, explicit instructions and feedback tags, without copying other
chats or previous AI answers into its context.

Approved notes are separate from conversation history and scoped to the
account and workspace. On mobile, note contents use device-only Keychain
or Android Keystore-backed storage with a separate hash index. The web app
uses local browser storage. The original messages and older instructions
retain their existing storage. Deleting a note does not erase its original
message. Clearing history keeps explicitly approved notes. Disabling memory
stops retrieval and suggestions and keeps notes until explicitly cleared.

The local selector ranks up to six notes using the topic, matching words
and recency. It sends dated text to the answer writer when needed, without
IDs, raw feedback, or previous questions. No approved notes go to the
planner or public search. Temporary, routine and personal/preference notes
need confirmation after 7, 45 and 180 days respectively. Temporary notes
older than 30 days are excluded unless memory itself is requested.
These are configurable product choices. The device holds at most 40 notes
of 320 characters each. Relevant notes are sent to the AI service, so local
storage does not mean offline inference.

Regression coverage includes opt-in, edit, decline, recall after reopening,
stale context, cross-workspace isolation, updates, disabled memory, locked
storage and deletion. The tests use synthetic messages and mocked model
responses. They exercise application behavior, not clinical performance.
The design draws on [LongMemEval](https://arxiv.org/abs/2410.10813),
[React Native security](https://reactnative.dev/docs/security) and
[ChatGPT memory controls](https://help.openai.com/en/articles/8590148-memory-in-chatgpt).

### Chat history and checks

The overflow menu copies the open conversation on request. History details
offer the same action for the retained thread. Both questions and answers
support direct text selection and a separate selection dialog. The clipboard
can contain personal health information. Copying does not send a message.
New chat answers retain a timestamp, a bounded summary of actual checks
(including skipped or unavailable reads) and public citations. Copy excludes
unsent drafts, cross-thread context, internal prompts and raw tool payloads.
Missing checks and known gaps in retained history are labeled explicitly.
Longer open chats retain the earlier turns in memory for copying until the
session closes, without extending storage or the model's conversation window.

The initial structured plan can select up to four read-only operations. A
single refinement can request more local evidence, capped at five reads total.
After public content enters the answer no further tools are available.
Calendar summaries cover up to 31 days per read. A day can include hourly CGM
and a bounded timeline of logged carbs and delivered boluses. Daily Overview
calculations distinguish complete, estimated, partial and missing insulin.
The native adapter also exposes bounded historical pattern, event, meal,
settings and comparison utilities. This chat is retrospective in all builds.
It cannot write treatments or change Loop settings.

For the synthetic preview start Vite and open
`/ai-recommendations-preview.html?chat=1&locale=he`. Set `AI_PREVIEW_URL` to
the preview HTML URL without query parameters and run
`node scripts/check-personal-chat-mobile.cjs` with Playwright and Chrome
available. The preview does not use a patient account, live data or an API key.
See [backend deployment](BACKEND_DEPLOYMENT.md) for optional network tools.

### Profile and outcome review

In personal chat, a `review` read pairs the most recent recorded Nightscout
default profile and prior schedule changes with two matching periods of
completed local days. By default these are the seven days ending yesterday
and the preceding seven. Profile access requires an acknowledgement in this
conversation. Skipping it allows a glucose-only comparison. The app never
uses the acknowledgement as permission to suggest dosing or therapy changes.

Personal tips based on glucose or insulin history have a local plan even
when the model asks for a summary alone. A recent week means seven complete
local days ending yesterday. The app compares matched windows, reads the
same period's insulin and glucose summary, and can inspect two dates with
recurring lows. Skipping the optional profile keeps these reads available
and disables profile-based basal estimates for this investigation. An
explicit request for current data, a simple fact or a general explanation
does not trigger this expansion.

For these two dates the app selects up to eight low readings per day, with
the latest earlier bolus start and carbohydrate entry in the preceding
three hours of the same calendar day. This is a display limit. It does not
model insulin action or establish an episode's onset. The writer receives
the selected measurements and any gaps instead of full event lists.

For supported recurring lows the writer gets one opportunity to improve a
generic draft from the same data. If needed the app composes a local
response from the measured hours, repeat days and any verified earlier log,
and labels it as such in the transcript. Default answers use a short finding,
brief evidence lines and a separate follow-up when useful. An explicit
request for more detail allows a longer answer. Historical sensor data alone
does not set a same-day deadline. Repeated recent readings under 54 mg/dL
warrant prompt review if confirmed. Current danger and severe events retain
priority over the retrospective summary. See
[ADA 2026 section 6, recommendation 6.19 and hypoglycemia risk](https://doi.org/10.2337/dc26-S006).

For a personal tips review with a verified recurring low window, the app
offers up to three optional questions. A prior bolus or carbohydrate log
can make reported meal timing useful. With no such log, a question about a
meter check can help distinguish unknown and discordant readings. Recent
answers, relevant saved context and requests to skip questions are checked
using Hebrew and English wording. Older single-question messages still
support editable draft replies.

The user can toggle individual choices, dismiss the card, or send the
selected answers together with optional text in the regular composer. A
structured reply rechecks the original completed period and up to two
example dates in the same time window. The timeline includes the preceding
three hours within each local day. No new profile access, web search or
external endpoint is initiated. The app skips the automatic reads for
recognized current-risk language and opt-outs. The writer receives the
answers separately from measured data and is asked to explain what changed.
Only the additional free text is eligible for an optional memory suggestion.
The copied conversation includes the questions and submitted answers.

[Personal chat model routing](BACKEND_DEPLOYMENT.md#personal-chat-model-routing)
describes the server and provider checks. The transcript distinguishes the
answer model from a rejected route and from a locally composed answer.

Personal Loop reviews use the chart's selected hours for the answer and
questions. For sufficiently covered days the app counts prior bolus and
carbohydrate records in the three hours before the first low sample in the
window. It skips missing logs and lookbacks crossing midnight. Absence of
a log cannot establish that no insulin was delivered or food was eaten.

Each review checks the latest recorded profile change against completed
days in the comparison. It excludes the change day and compares contiguous
pairs with adequate sensor coverage, stopping at gaps and earlier recorded
changes. At least three pairs are required. These are descriptive results.
A default profile record does not establish activation or cause.

The full-day reference gap uses observed minutes below each threshold minus
the corresponding fraction of covered time, divided by requested days.
[ADA 2026 section 6, recommendation 6.3c](https://doi.org/10.2337/dc26-S006)
provides general references for most nonpregnant adults. Nested times are
never added. No insulin adjustment range is derived from these gaps.

The inline comparison card comes from one validated Nightscout comparison.
The two dated columns show full-day percentages on a shared 0–100% scale.
A fourth row can compare time below 70 within one repeated-low window
when both periods support that comparison. Missing baselines are never zero.
Only bounded dates and metrics persist with the assistant response. Reopening
the chat or viewing history requires no new reads. The menu expands one source
at a time. Copied checks include all the available detail in grouped lines.

The comparison measures elapsed CGM coverage in the existing AGP time windows.
A percentage-point difference requires at least 70% coverage and at least
three adequately covered days in each window on each side. This is a display
filter, not a test of clinical significance. Time below 54 is included in
time below 70. The two dates with most observed low time can be inspected
using the event timeline. Those dates are selected examples. A default
profile, settings changes and a temporal association cannot establish
an active pump configuration, causality or a predicted treatment effect.

On Android the chat measures overlap with the soft keyboard relative to
the chat frame, excluding any space already reclaimed by window resizing.
On a device check both navigation modes, multiline input, changing keyboard
height and dismissal while a conversation is open.
