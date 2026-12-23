"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const native = fs.readFileSync(path.join(__dirname, "native-playback.js"), "utf8");
const playback = fs.readFileSync(path.join(__dirname, "playback.js"), "utf8");
const bundle = fs.readFileSync(path.join(root, "extensions", "AntiCensor.js"), "utf8");

const normalize = value => value.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
assert.ok(normalize(bundle).includes(normalize(native)), "generated extension must embed native-playback.js");
assert.ok(normalize(bundle).includes(normalize(playback)), "generated extension must embed playback.js");
new vm.Script(bundle, { filename: "extensions/AntiCensor.js" });

function harness() {
  let nextTimer = 1;
  let playing = true;
  let buffering = false;
  let muted = false;
  let track = "spotify-track-1";
  const url = "https://raw.githubusercontent.com/fcensor-data/FkCensorData_21/main/tracks/123";
  const timers = new Map();
  const calls = [];
  const context = {
    localStorage: { getItem: () => null },
    setTimeout(fn, delay) {
      const id = nextTimer++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    Spicetify: {
      Player: {
        isPlaying: () => playing,
        getVolume: () => muted ? 0 : 0.7,
        data: { get isBuffering() { return buffering; } }
      }
    },
    acAutomatic: true,
    acIssue: "",
    acState: "",
    v: () => track,
    isNoSwap: () => false,
    swapUrl: () => url,
    isMuted: () => muted,
    paintSwap() {},
    x(value) {
      calls.push({ value, launching: vm.runInContext("acRetryLaunching", context) });
    }
  };
  vm.createContext(context);
  const source = native.replace('"__AC_WINDOWS_PAIR__"', '"0123456789abcdef0123456789abcdef"');
  vm.runInContext(source, context);
  assert.equal(context.acSignal, true, "paired harness should enable native sync");
  function fireNext() {
    const entry = [...timers.entries()].sort((a, b) => a[1].delay - b[1].delay)[0];
    assert.ok(entry, "expected a pending retry timer");
    timers.delete(entry[0]);
    entry[1].fn();
    return entry[1].delay;
  }
  return {
    context, timers, calls, url, fireNext,
    setPlaying(value) { playing = value; },
    setBuffering(value) { buffering = value; },
    setMuted(value) { muted = value; },
    setTrack(value) { track = value; }
  };
}

// Transient failures retry with bounded exponential backoff.
{
  const h = harness();
  h.context.acScheduleRetry("no-session", h.url, "spotify-track-1");
  assert.equal([...h.timers.values()][0].delay, 3000);
  h.fireNext();
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].value, h.url);
  assert.equal(h.calls[0].launching, true);
  h.context.acScheduleRetry("no-session", h.url, "spotify-track-1");
  assert.equal([...h.timers.values()][0].delay, 10000);
  h.fireNext();
  h.context.acScheduleRetry("no-session", h.url, "spotify-track-1");
  assert.equal([...h.timers.values()][0].delay, 25000);
  h.fireNext();
  h.context.acScheduleRetry("no-session", h.url, "spotify-track-1");
  assert.equal(h.timers.size, 0, "retry limit must stop endless attempts");
  assert.equal(h.calls.length, 3);
  assert.equal(h.context.acIssue, "no-session");
}

// A retry waits for playback and audible Spotify instead of burning attempts.
{
  const h = harness();
  h.setPlaying(false);
  h.context.acScheduleRetry("muted", h.url, "spotify-track-1");
  h.fireNext();
  assert.equal(h.calls.length, 0);
  assert.match(h.context.acState, /Ожидание воспроизведения/);
  assert.equal([...h.timers.values()][0].delay, 1500);
  h.setPlaying(true);
  h.fireNext();
  assert.equal(h.calls.length, 1);
}

// Buffering and mute are also deferred, not retried against silence.
{
  const h = harness();
  h.setBuffering(true);
  h.context.acScheduleRetry("no-samples", h.url, "spotify-track-1");
  h.fireNext();
  assert.equal(h.calls.length, 0);
  assert.match(h.context.acState, /Ожидание буферизации/);
  h.setBuffering(false);
  h.setMuted(true);
  h.fireNext();
  assert.equal(h.calls.length, 0);
  assert.match(h.context.acState, /Ожидание звука/);
  h.setMuted(false);
  h.fireNext();
  assert.equal(h.calls.length, 1);
}

// Permanent/disabled failures, cancellation, and track changes must not retry.
{
  const h = harness();
  h.context.acScheduleRetry("source", h.url, "spotify-track-1");
  assert.equal(h.timers.size, 0);
  h.context.acSignal = false;
  h.context.acScheduleRetry("offline", h.url, "spotify-track-1");
  assert.equal(h.timers.size, 0);
  h.context.acSignal = true;
  h.context.acScheduleRetry("offline", h.url, "spotify-track-1");
  h.context.acCancelRetry();
  assert.equal(h.timers.size, 0);
  h.context.acAutomatic = false; // manual start: retry the active session even with auto-next disabled
  h.context.acScheduleRetry("offline", h.url, "spotify-track-1");
  assert.equal(h.timers.size, 1);
  h.context.acCancelRetry();
  h.context.acAutomatic = true;
  h.context.acScheduleRetry("offline", h.url, "spotify-track-1");
  h.setTrack("spotify-track-2");
  h.fireNext();
  assert.equal(h.calls.length, 0);
  assert.equal(h.timers.size, 0);
}

console.log("PASS automatic retry policy, backoff, pause/buffer/mute deferral, cancellation and bundle syntax");
