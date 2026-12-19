import assert from "node:assert/strict";
import { test } from "node:test";
import { pickVideos, readMoments, transcriptParts, type VideoResult } from "../worker/videos.ts";

const row = (video_id: string, title: string, length: string, views: string, posted: string): VideoResult => ({
  video_id,
  title,
  channel: { name: "Some Channel" },
  length,
  views,
  published_date: posted,
});

test("only reviews of the game asked about are kept, and a recent review beats a video about other reviews", () => {
  const picked = pickVideos(
    [
      row("aaaaaaaaaa1", "Hollow Knight speedrun explained", "18:20", "5,100,000 views", "2y ago"),
      row("aaaaaaaaaa2", "Hollow Knight Silksong Review - Was It Worth The Wait?", "14:02", "900,000 views", "1y ago"),
      row("aaaaaaaaaa3", "Hollow Knight in 60 seconds", "0:59", "2,000,000 views", "3y ago"),
      row("aaaaaaaaaa4", "Hollow Knight Review", "11:45", "210,000 views", "1y ago"),
      row("aaaaaaaaaa5", "Hollow Knight full playthrough no commentary", "6:02:11", "800,000 views", "4y ago"),
      row("bad id", "Hollow Knight review (reupload)", "10:00", "100 views", "1y ago"),
      row("aaaaaaaaaa6", "This Hollow Knight Review Missed the Point", "13:58", "130,427 views", "1y ago"),
    ],
    "Hollow Knight",
    "worth it",
    ["Hollow Knight", "Hollow Knight: Silksong"],
  );
  assert.deepEqual(
    picked.map((video) => video.id),
    ["aaaaaaaaaa4", "aaaaaaaaaa1", "aaaaaaaaaa6"],
  );
  assert.deepEqual(picked[0], {
    id: "aaaaaaaaaa4",
    title: "Hollow Knight Review",
    channel: "Some Channel",
    views: 210000,
    seconds: 705,
    posted: "1y ago",
    game: "Hollow Knight",
    topic: "worth it",
  });
});

test("a transcript is cut into half-minute parts that start where their first line starts", () => {
  const parts = transcriptParts([
    { start: 0.4, text: "hey everyone" },
    { start: 12.9, text: "today\nwe look at" },
    { start: 31.2, text: "the combat" },
    { start: 40, text: "  " },
    { start: 59.9, text: "is tight" },
    { start: 75.5, text: "but the map" },
  ]);
  assert.deepEqual(parts, [
    { at: 0, text: "hey everyone today we look at" },
    { at: 31, text: "the combat is tight" },
    { at: 75, text: "but the map" },
  ]);
});

test("a moment keeps only a time the transcript has, in video order", () => {
  const parts = [
    { at: 0, text: "intro" },
    { at: 31, text: "the combat is tight" },
    { at: 75, text: "the map is confusing at first" },
  ];
  const reply =
    '```json\n{"moments":[' +
    '{"point":"The map is hard to read early on.","from":3,"side":"wait"},' +
    '{"point":"Combat feels tight and fair.","from":2,"side":"buy"},' +
    '{"point":"Made up from nowhere.","from":9,"side":"buy"},' +
    '{"point":"Same part again.","from":2,"side":"buy"},' +
    '{"point":"Runs at a steady frame rate.","from":1,"side":"maybe"}' +
    "]}\n```";
  assert.deepEqual(readMoments(reply, parts), [
    { at: 0, text: "Runs at a steady frame rate.", side: "info" },
    { at: 31, text: "Combat feels tight and fair.", side: "buy" },
    { at: 75, text: "The map is hard to read early on.", side: "wait" },
  ]);
  assert.equal(readMoments("I could not find anything.", parts), null);
  assert.equal(readMoments('{"moments":[{"point":"x","from":"2"}]}', parts), null);
});
