import test from "node:test";
import assert from "node:assert/strict";
import { approvalWait, requireApproval, APPROVAL_REVIEW_MS } from "../src/approval-wait.mjs";
import { toolFailure } from "../src/tool-failures.mjs";

test("expired save review reports a known no-write outcome and ignores late confirmation", async () => {
    const controller = new AbortController();
    let settled = 0,
        writes = 0;
    const wait = approvalWait(controller.signal, () => settled++, 10);
    const keepAlive = setTimeout(() => {}, 1000);
    const outcome = await wait.promise;
    clearTimeout(keepAlive);
    wait.resolve(true);
    controller.abort();
    assert.equal(settled, 1);
    assert.equal(outcome, "expired");
    assert.throws(
        () => {
            requireApproval(outcome);
            writes++;
        },
        (error) => {
            const failure = toolFailure(error, "personal_repository_save");
            assert.equal(failure.code, "APPROVAL_EXPIRED");
            assert.equal(failure.stage, "approval");
            assert.equal(failure.outcome, "rejected");
            assert.match(failure.message, /No repository write was attempted/);
            return true;
        },
    );
    assert.equal(writes, 0);
});
test("confirmation executes once, while cancellation and interruption never permit execution", async () => {
    assert.equal(APPROVAL_REVIEW_MS, 900000);
    for (const decision of ["approved", "declined", "aborted"]) {
        const controller = new AbortController();
        let settled = 0;
        const wait = approvalWait(controller.signal, () => settled++);
        if (decision === "aborted") controller.abort();
        else wait.resolve(decision === "approved");
        const outcome = await wait.promise;
        wait.resolve(true);
        assert.equal(settled, 1);
        assert.equal(outcome, decision);
        if (decision === "approved") assert.doesNotThrow(() => requireApproval(outcome));
        else
            assert.throws(() => requireApproval(outcome), {
                code: decision === "declined" ? "APPROVAL_DECLINED" : "APPROVAL_INTERRUPTED",
            });
    }
});

test("stopping after confirmation but before execution still prevents the write", async () => {
    const controller = new AbortController();
    const wait = approvalWait(controller.signal, () => {});
    wait.resolve(true);
    controller.abort();
    const outcome = await wait.promise;
    assert.equal(outcome, "approved");
    assert.throws(() => requireApproval(outcome, controller.signal), { code: "APPROVAL_INTERRUPTED" });
});
