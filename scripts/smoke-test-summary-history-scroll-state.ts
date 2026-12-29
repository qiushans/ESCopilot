function shouldAutoFollow(input: { autoFollow: boolean; scrollTop: number; clientHeight: number; scrollHeight: number }): boolean {
  const distanceFromBottom = input.scrollHeight - input.scrollTop - input.clientHeight;
  return input.autoFollow || distanceFromBottom <= 60;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

assert(shouldAutoFollow({ autoFollow: true, scrollTop: 0, clientHeight: 400, scrollHeight: 1000 }), "Auto-follow enabled should scroll.");
assert(shouldAutoFollow({ autoFollow: false, scrollTop: 540, clientHeight: 400, scrollHeight: 1000 }), "Near bottom should scroll.");
assert(!shouldAutoFollow({ autoFollow: false, scrollTop: 200, clientHeight: 400, scrollHeight: 1000 }), "Scrolled-up view should not auto-scroll.");

console.log(JSON.stringify({
  ok: true,
  cases: {
    autoFollowEnabled: true,
    nearBottom: true,
    scrolledUp: false,
  },
}, null, 2));
