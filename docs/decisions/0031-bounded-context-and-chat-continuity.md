# 0031: Bounded context and chat continuity

Status: accepted

Large attachments and checkpoint pages can exhaust the model-facing context before a modelling task finishes. Continue in a fresh provider context at most three times per response while retaining private result pages, unread cursors, exact draft IDs, tool receipts, coverage inventory, current requirements and a concise handoff. Give an early checkpoint notice. Wait for in-flight tools to settle before rotating. Never retry a write, bypass confirmations, ignore cancellation, widen access or claim unread content has been reviewed. Input-size, time and tool-call limits remain enforced. Durable task metadata records context generations; raw result pages remain private to the response execution.

Chat organisation is separate from repository file relocation. The UI defaults to moving only the chat, retaining uploads, the save destination, artifact references and its original private recovery namespace. File relocation requires an explicit option and an exact preview; missing files remain errors for that operation. Preserve the existing repository concurrency/confirmation rules.

Chat follows message, tool and streamed-content growth while the reader remains at the bottom. Scrolling up pauses following; an explicit Jump to latest control resumes it. Growth and layout changes are browser-tested.
