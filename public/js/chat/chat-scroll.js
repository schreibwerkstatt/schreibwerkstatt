// Verlauf eines Chats ans Ende scrollen (alle fünf Chats, über chat-base.js).
//
// Was nach dem Scroll noch kommt, schöbe die neueste Nachricht sonst unter den
// Rand: `x-show` ohne Transition blendet erst per requestAnimationFrame ein
// (Lade-Skelett) → zweiter Durchgang im nächsten Frame; der Fortschrittsbalken
// über dem Verlauf wächst in Stufen und macht ihn niedriger → wer unten steht,
// bleibt beim Schrumpfen unten (ResizeObserver, je Verlauf einmal).

const pinned = new WeakMap(); // Verlauf → steht unten

// «Steht unten» rechnet mit der Höhe, die der ResizeObserver zuletzt gesehen hat:
// das Scroll-Event des eigenen Scrolls kommt erst im nächsten Frame, wenn der
// Verlauf womöglich schon geschrumpft ist — mit der neuen Höhe gemessen hiesse
// es «nicht mehr unten», und der Observer zöge nicht nach.
function watch(el) {
  if (pinned.has(el)) return;
  pinned.set(el, true);
  let lastH = el.clientHeight;
  el.addEventListener('scroll', () => {
    pinned.set(el, el.scrollHeight - el.scrollTop - lastH < 4);
  }, { passive: true });
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      if (pinned.get(el)) el.scrollTop = el.scrollHeight;
      lastH = el.clientHeight;
    }).observe(el);
  }
}

function scrollNow(el, hitMsgId) {
  // Mit Suchtreffer bleibt die Ansicht auf ihm stehen (Treffer im oberen Drittel).
  const hit = hitMsgId != null ? el.querySelector(`[data-msg-id="${hitMsgId}"]`) : null;
  if (hit) {
    el.scrollTop += hit.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 3;
    pinned.set(el, false);
    return;
  }
  el.scrollTop = el.scrollHeight;
  pinned.set(el, true);
}

export function scrollChatToBottom(elId, getHitMsgId) {
  const el = document.getElementById(elId);
  if (!el) return;
  watch(el);
  scrollNow(el, getHitMsgId());
  requestAnimationFrame(() => scrollNow(el, getHitMsgId()));
}
