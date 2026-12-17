import { randomUUID } from "node:crypto";
import { problem } from "./personal-http.mjs";

// Private to one authenticated conversation/run. No writes or approval authority.
export class LiveUpdates {
    constructor() {
        this.items = [];
        this.listeners = new Set();
        this.revision = 0;
    }
    add(content, id = randomUUID()) {
        if (typeof content === "string") content = content.trim();
        const previous = this.items.find((i) => i.id === id);
        if (previous) {
            if (previous.content !== content) throw problem("This update ID already belongs to different text.", 409);
            return previous;
        }
        if (typeof content !== "string" || !content.trim() || content.length > 8000 || !/^[a-f0-9-]{36}$/.test(id))
            throw problem("Enter an update of up to 8,000 characters.");
        if (this.items.length >= 20 || this.items.reduce((n, i) => n + i.content.length, 0) + content.length > 32000)
            throw problem(
                "This response has received its update limit. Your text remains available to send next.",
                429,
            );
        const item = { id, content: content.trim(), revision: ++this.revision, delivered: false, reviewed: false };
        this.items.push(item);
        return item;
    }
    pending() {
        return this.items.filter((i) => !i.delivered).map(({ id, content, revision }) => ({ id, content, revision }));
    }
    deliver(items, mode) {
        const ids = new Set(items.map((i) => i.id)),
            changed = [];
        for (const item of this.items)
            if (ids.has(item.id) && !item.delivered) {
                item.delivered = true;
                item.delivery = mode;
                changed.push(item.id);
            }
        if (changed.length) this.onDelivery?.(changed, mode);
    }
    take() {
        const items = this.items
            .filter((i) => !i.reviewed)
            .map(({ id, content, revision }) => ({ id, content, revision }));
        for (const item of this.items) item.reviewed = true;
        this.deliver(items, "tool-boundary");
        return items;
    }
    subscribe(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }
    notify() {
        for (const listener of this.listeners) listener();
    }
}
