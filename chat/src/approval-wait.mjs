// A review timeout is a known pre-execution outcome, never an uncertain write.
export const APPROVAL_REVIEW_MS = 15 * 60 * 1000;
export function approvalWait(signal, onSettled, timeoutMs = APPROVAL_REVIEW_MS) {
    let finish,
        timer,
        settled = false;
    const expiresAt = new Date(Date.now() + timeoutMs).toISOString();
    const promise = new Promise((resolve) => {
        finish = (outcome) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener("abort", abort);
            onSettled();
            resolve(outcome);
        };
        const abort = () => finish("aborted");
        signal.addEventListener("abort", abort, { once: true });
        timer = setTimeout(() => finish("expired"), timeoutMs);
        timer.unref();
        if (signal.aborted) abort();
    });
    return { promise, expiresAt, resolve: (approved) => finish(approved ? "approved" : "declined") };
}
export function requireApproval(outcome, signal) {
    if (signal?.aborted) outcome = "aborted";
    if (outcome === "approved") return;
    const expired = outcome === "expired";
    throw Object.assign(
        new Error(
            expired
                ? "The save review expired before confirmation. No repository write was attempted. The draft is retained; request a fresh save review when ready."
                : outcome === "declined"
                  ? "The change was cancelled before execution. No repository write was attempted. The draft is retained."
                  : "The review was interrupted before execution. No repository write was attempted. The draft is retained.",
        ),
        {
            code: expired ? "APPROVAL_EXPIRED" : outcome === "declined" ? "APPROVAL_DECLINED" : "APPROVAL_INTERRUPTED",
            status: 409,
            stage: "approval",
            userSafe: true,
        },
    );
}
