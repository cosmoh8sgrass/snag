import assert from "node:assert/strict";
import { test } from "node:test";
import type { Game, Thread } from "../shared/types.ts";
import { formatMoney } from "../src/lib/format.ts";
import { bestFirst, gameThreads, htmlToText, playerAnswers } from "../worker/monid.ts";
import { spokenNames } from "../worker/names.ts";
import { moneyFrom, reviewScore } from "../worker/steam.ts";

const priced = (priceText: string) => [{ priced: true, priceText } as Game];

test("the currency format is read off a price Steam formatted", () => {
  assert.deepEqual(moneyFrom(priced("$9.99")), { prefix: "$", suffix: "", decimals: 2, comma: false });
  assert.deepEqual(moneyFrom(priced("₹ 1,300")), { prefix: "₹ ", suffix: "", decimals: 0, comma: false });
  assert.deepEqual(moneyFrom(priced("34.49 AED")), { prefix: "", suffix: " AED", decimals: 2, comma: false });
  assert.deepEqual(moneyFrom(priced("14,79€")), { prefix: "", suffix: "€", decimals: 2, comma: true });
  assert.deepEqual(moneyFrom(priced("¥ 1,200")), { prefix: "¥ ", suffix: "", decimals: 0, comma: false });
  assert.deepEqual(moneyFrom(priced("R$ 199,99")), { prefix: "R$ ", suffix: "", decimals: 2, comma: true });
  assert.deepEqual(moneyFrom(priced("Mex$ 1,299.00")), { prefix: "Mex$ ", suffix: "", decimals: 2, comma: false });
});

test("computed amounts are printed in the region's format", () => {
  assert.equal(formatMoney(1585.56, { prefix: "", suffix: " AED", decimals: 2, comma: false }), "1,585.56 AED");
  assert.equal(formatMoney(200, { prefix: "", suffix: " AED", decimals: 2, comma: false }), "200 AED");
  assert.equal(formatMoney(1299.5, { prefix: "₹ ", suffix: "", decimals: 0, comma: false }), "₹ 1,300");
  assert.equal(formatMoney(-25.5, { prefix: "$", suffix: "", decimals: 2, comma: false }), "-$25.50");
});

test("a region that writes cents after a comma gets its totals written the same way", () => {
  // The Eurozone plan read "58.89€ on 8 games" right above Steam's "17,39€".
  const euro = moneyFrom(priced("17,39€"));
  assert.equal(formatMoney(58.89, euro), "58,89€");
  assert.equal(formatMoney(1105.27, euro), "1.105,27€");
  assert.equal(formatMoney(60, euro), "60€");
});

test("a handful of perfect reviews does not outrank a game hundreds of thousands love", () => {
  const tiny = reviewScore({ reviewPct: 100, reviewCount: 12 });
  const loved = reviewScore({ reviewPct: 97, reviewCount: 300_000 });
  assert.ok(loved > tiny, loved + " should beat " + tiny);
  assert.equal(reviewScore({ reviewPct: null, reviewCount: 0 }), 0);
});

test("Reddit is searched for the name players actually use", () => {
  assert.deepEqual(spokenNames("Cyberpunk 2077"), ["Cyberpunk 2077"]);
  assert.deepEqual(spokenNames("Disco Elysium - The Final Cut"), ["Disco Elysium"]);
  assert.equal(spokenNames("The Witcher 3: Wild Hunt — Remastered")[0], "The Witcher 3");
  assert.equal(spokenNames("Sekiro™: Shadows Die Twice - GOTY Edition")[0], "Sekiro");
});

test("a sequel is never searched under the first game's name", () => {
  const names = spokenNames("Hollow Knight: Silksong");
  assert.equal(names[0], "Silksong");
  assert.ok(!names.includes("Hollow Knight"));
});

test("comment HTML becomes plain text", () => {
  assert.equal(
    htmlToText('<div class="md"><p>It&#39;s great &amp; cheap.</p>\n<p>Buy it &gt; wait.</p></div>'),
    "It's great & cheap. Buy it > wait.",
  );
  assert.equal(htmlToText("<p>caf&#xe9; &quot;ok&quot;&nbsp;now</p>"), 'café "ok" now');
});

test("a pasted web address is left out of a quote", () => {
  assert.equal(
    htmlToText(
      '<p><a href="https://example.com/reviews/?platform=switch">https://example.com/reviews/?platform=switch</a> its highly rated. You&#39;ll be fine.</p>',
    ),
    "its highly rated. You'll be fine.",
  );
  assert.equal(htmlToText("<p>https://example.com/a</p>"), "");
});

const thread = (title: string, replies: number): Thread => ({
  title,
  replies,
  url: "https://www.reddit.com/r/x/comments/1/" + replies + "/",
  source: "r/x",
  author: "u/x",
  score: 0,
  text: "",
  game: "Hades II",
  topic: "worth it",
});

test("the thread opened first asks the shopper's question and has many answers", () => {
  const ranked = bestFirst(
    [
      thread("After 20 hours, here is my honest review of Hades II", 21),
      thread("Is Hades II worth it?", 160),
      thread("Hades II is worth every cent", 8),
      thread("Hades II fan art", 900),
    ],
    "worth it",
  );
  assert.equal(ranked[0].title, "Is Hades II worth it?");
  assert.equal(ranked.at(-1)?.title, "After 20 hours, here is my honest review of Hades II");
});

test("a thread about a console port or a DLC ranks below one about the game a Steam buyer gets", () => {
  const onSwitch = { ...thread("Is Cult of the Lamb on Switch 2 worth it?", 16), game: "Cult of the Lamb" };
  const onXbox = { ...thread("Is Cult of the Lamb worth it?", 40), game: "Cult of the Lamb", source: "r/xbox" };
  const dlc = { ...thread("is the cult of the lamb dlc worth it?", 30), game: "Cult of the Lamb" };
  const plainAsk = { ...thread("Is Cult of the Lamb worth it?", 12), game: "Cult of the Lamb" };
  assert.equal(bestFirst([onSwitch, onXbox, dlc, plainAsk], "worth it")[0], plainAsk);
  assert.equal(bestFirst([dlc, plainAsk], "is the dlc worth it")[0], dlc, "unless the shopper asked about the DLC");
});

test("a thread about a pricier edition ranks below one about the game itself", () => {
  // From the demo: "Is Dredge worth it?" opened a thread on the Complete Edition, whose answers weighed its DLC and price.
  const complete = { ...thread("Should I get Dredge Complete Edition?", 60), game: "DREDGE" };
  const plainAsk = { ...thread("Is Dredge worth it?", 14), game: "DREDGE" };
  assert.equal(bestFirst([complete, plainAsk], "worth it")[0], plainAsk);
  assert.equal(bestFirst([plainAsk, complete], "is the complete edition worth it")[0], complete, "unless the shopper asked about that edition");
  const ownName = { ...thread("Is Hogwarts Legacy Deluxe Edition worth it?", 30), game: "Hogwarts Legacy Deluxe Edition" };
  const other = { ...thread("Hogwarts Legacy Deluxe Edition: my review", 12), game: "Hogwarts Legacy Deluxe Edition" };
  assert.equal(bestFirst([other, ownName], "worth it")[0], ownName, "an edition the store sells by that name is the game itself");
  // The rest of the real Dredge search: a thread that never asks the question still ranks below the edition one.
  const saves = { ...thread("Does anyone have any input on why small devs like dredge and Dave the diver don't have cross platform saves?", 11), game: "DREDGE" };
  assert.equal(bestFirst([saves, complete], "worth it")[0], complete);
});

test("a thread in the game's own subreddit ranks above one in another game's subreddit that names it in passing", () => {
  // From a real search for Disco Elysium "worth it": the r/outerwilds thread asks why Outer Wilds fans are not
  // pointed at Disco Elysium, and its answers are about Outer Wilds.
  const game = "Disco Elysium";
  const elsewhere = { ...thread("A note on reccos post OW - why don't I see Disco Elysium recommended?", 39), game, source: "r/outerwilds" };
  const writing = {
    ...thread("Why does Disco Elysium's writing still resonate with me years later, while so many AAA games make me want to skip every line of dialogue?", 35),
    game,
    source: "r/DiscoElysium",
  };
  const success = { ...thread("The secret of Disco Elysium's success.", 542), game, source: "r/DiscoElysium" };
  assert.notEqual(bestFirst([elsewhere, writing, success], "worth it")[0], elsewhere);
  const asked = { ...thread("Is Disco Elysium worth it?", 20), game, source: "r/patientgamers" };
  assert.equal(bestFirst([success, asked], "worth it")[0], asked, "a thread that asks the question still wins");
});

test("a thread where the name means another product ranks below the game's own and its series' subreddit", () => {
  // From real searches on the sample home: Deadlock has a hero called Celeste, and AYN sells a handheld called the Portal 2.
  const celeste = "Celeste";
  const hero = { ...thread("Is Celeste worth if idk how to air strafe?", 178), game: celeste, source: "r/DeadlockTheGame" };
  const music = { ...thread("What Makes Celeste's Music So Memorable?", 10), game: celeste, source: "r/celestegame" };
  const ask = { ...thread("Should I get Celeste on computer?", 15), game: celeste, source: "r/celestegame" };
  assert.equal(bestFirst([hero, music, ask], "worth it")[0], ask);

  const portal = "Portal 2";
  const handheld = { ...thread("Is it worth upgrading to odin 3 portal as a portal 2 user?", 35), game: portal, source: "r/OdinHandheld" };
  const series = { ...thread("Is Portal 2 worth getting 100% achievements after finishing the story?", 13), game: portal, source: "r/Portal" };
  assert.equal(bestFirst([handheld, series], "worth it")[0], series);

  const rdr = "Red Dead Redemption 2";
  const elsewhere = { ...thread("Is Red Dead Redemption 2 worth it?", 300), game: rdr, source: "r/fo76" };
  const short = { ...thread("Is Red Dead Redemption 2 worth it?", 40), game: rdr, source: "r/RDR2" };
  assert.equal(bestFirst([elsewhere, short], "worth it")[0], short, "an acronym subreddit is the game's own too");
});

const comment = (author: string, html: string) => ({
  author,
  link: "https://www.reddit.com/r/x/comments/1/t/" + author.slice(2) + "/",
  content_html: "<p>" + html + "</p>",
  depth: 0,
  score: 1,
});

test("a moderator bot's notice is not a player's answer", () => {
  const answers = playerAnswers(
    [
      comment("u/AutoModerator", "Moderator Announcement: welcome to the subreddit, do not forget to check out our Discord server."),
      comment("u/some_player", "It is worth it if you like exploring, the castle alone took me a whole weekend."),
    ],
    "r/x",
    "Is it worth it?",
  );
  assert.deepEqual(answers.map((voice) => voice.author), ["u/some_player"]);
});

test("a thread that uses the game's name as an everyday word is not about the game", () => {
  // From a real search for "Stray" worth it. Reddit returned guitars and kittens next to the game.
  const posts = [
    {
      title: "is this stray legit? if so, is it worth it to trade?",
      subreddit: "Guitar",
      selftext: "is this strat legit? if so, is it worth it to trade in my epiphone standard for it? i think so but i'm not sure.",
      num_comments: 80,
      permalink: "/r/Guitar/comments/1r117q0/is_this_stray_legit_if_so_is_it_worth_it_to_trade/",
    },
    {
      title: "Stray kitten scratch, do I really need to spend my entire years pay on rabies shots just to be cautious?",
      subreddit: "whatdoIdo",
      selftext: "Me and my partner were walking the Myrtle beach boardwalk when we saw a young stray kitten",
      num_comments: 206,
      permalink: "/r/whatdoIdo/comments/1y81b01/stray_kitten_scratch_do_i_really_need_to_spend_my/",
    },
    {
      title: "Does stray ever go on sale?",
      subreddit: "stray",
      selftext: "A streamer has made me want to play it but it's a little out my price range",
      num_comments: 20,
      permalink: "/r/stray/comments/1v5r5x5/does_stray_ever_go_on_sale/",
    },
    {
      title: "Stray—An absolutely charming game with a few annoyances",
      subreddit: "patientgamers",
      selftext: "Like I said in the title, Stray is charming. You play as a cat in a postapocalyptic world.",
      num_comments: 39,
      permalink: "/r/patientgamers/comments/1vcbu0n/strayan_absolutely_charming_game_with_a_few/",
    },
  ];
  assert.deepEqual(
    gameThreads(posts, "Stray", "worth it").map((thread) => thread.source),
    ["r/stray", "r/patientgamers"],
  );
});

test("a thread about a sequel or spin-off is not a thread about the game it is named after", () => {
  const silksong = {
    title: "Now that it is the anniversary of Hollow Knight Silksong, what are your final thoughts on the game?",
    subreddit: "Silksong",
    num_comments: 311,
    permalink: "/r/Silksong/comments/1n8abcd/now_that_it_is_the_anniversary/",
  };
  const worth = {
    title: "Is Hollow Knight worth it in 2026?",
    subreddit: "HollowKnight",
    num_comments: 120,
    permalink: "/r/HollowKnight/comments/1n8abce/is_hollow_knight_worth_it/",
  };
  const before = {
    title: "Should I play Hollow Knight before Silksong?",
    subreddit: "HollowKnight",
    num_comments: 80,
    permalink: "/r/HollowKnight/comments/1n8abcf/should_i_play_hollow_knight/",
  };
  assert.deepEqual(
    gameThreads([silksong, worth, before], "Hollow Knight", "worth it", ["Hollow Knight", "Hollow Knight: Silksong"]).map((t) => t.title),
    [worth.title, before.title],
  );

  // A numbered sequel is caught without knowing the store's titles.
  const sequel = {
    title: "Is Hades 2 worth it if I never played the first game?",
    subreddit: "HadesTheGame",
    num_comments: 90,
    permalink: "/r/HadesTheGame/comments/1n8abcg/is_hades_2_worth_it/",
  };
  const original = {
    title: "Is Hades still worth it on sale?",
    subreddit: "HadesTheGame",
    num_comments: 60,
    permalink: "/r/HadesTheGame/comments/1n8abch/is_hades_still_worth_it/",
  };
  assert.deepEqual(gameThreads([sequel, original], "Hades", "worth it").map((t) => t.title), [original.title]);
});

test("the store's own title for the game asked about does not count as another game", () => {
  const post = {
    title: "Is The Witcher 3 worth it in 2026?",
    subreddit: "witcher",
    num_comments: 150,
    permalink: "/r/witcher/comments/1n8abci/is_the_witcher_3_worth_it/",
  };
  assert.deepEqual(
    gameThreads([post], "Witcher 3", "worth it", ["The Witcher 3: Wild Hunt", "The Witcher 2: Assassins of Kings"]).map((t) => t.title),
    [post.title],
  );
});
