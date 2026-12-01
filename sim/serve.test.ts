import { setCalendarStart } from "./dates";
setCalendarStart(new Date(2026, 10, 23));
import { weekdayNameOfDay } from "./dates";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AddressInfo } from "node:net";

import { lettersView, receiveLetter, startCourier, Mailbox } from "./mail";
import { createHub, startLiveServer } from "./serve";

function hubWithMailbox(mailbox: Mailbox, now: number) {
  const courier = startCourier(420);
  return createHub(
    () => ({
      sentence: "Resting.",
      time: "07:00",
      gameMinute: 420,
      speed: 60,
      today: "Monday, 1 January. Clear.",
      needs: {},
      activity: null,
      goingTo: null,
      degraded: false,
      pos: [0, 0] as const,
    }),
    () => "",
    () => [],
    {
      view: () => lettersView(mailbox, now, courier.nextDelivery),
      post: (payload) => receiveLetter(mailbox, payload, now, courier.nextDelivery),
    },
  );
}

test("endpoints: POST /letters queues for delivery, GET /letters reads back the same letter, empty body 400", async () => {
  const mailbox = new Mailbox();
  const hub = hubWithMailbox(mailbox, 400);
  const server = await startLiveServer({ port: 0, hub, distDir: "dist" });
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  try {
    const empty = await fetch(`${base}/letters`);
    assert.equal(empty.status, 200);
    const emptyView = (await empty.json()) as { letters: unknown[]; nextDelivery: { label: string; day: number } };
    assert.deepEqual(emptyView.letters, []);
    assert.equal(emptyView.nextDelivery.label, `${weekdayNameOfDay(emptyView.nextDelivery.day)}, 09:30`);

    const created = await fetch(`${base}/letters`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: "the beans came up on Monday" }),
    });
    assert.equal(created.status, 201);
    const payload = (await created.json()) as {
      letter: { direction: string; from: string; deliveredAt: number | null };
      nextDelivery: { label: string; day: number };
    };
    assert.equal(payload.letter.direction, "in");
    assert.equal(payload.letter.from, "Master", "the signature defaults to Master");
    assert.equal(payload.letter.deliveredAt, null, "before 09:30 the letter is not in the box");
    assert.equal(payload.nextDelivery.label, `${weekdayNameOfDay(payload.nextDelivery.day)}, 09:30`);

    const view = (await (await fetch(`${base}/letters`)).json()) as { letters: Array<{ body: string }> };
    assert.equal(view.letters.length, 1);
    assert.equal(view.letters[0]!.body, "the beans came up on Monday");

    const bad = await fetch(`${base}/letters`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: "   " }),
    });
    assert.equal(bad.status, 400, "an empty body must not be queued");
    assert.equal(mailbox.all.length, 1, "the 400 attempt left no letter");
  } finally {
    server.close();
  }
});
