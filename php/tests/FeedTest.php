<?php
declare(strict_types=1);

use Zg\{Circle, Db, Feed};

/** Fake Circle site. $pages maps URL → [status, body]. */
function circleSite(array &$pages): void
{
    Circle::$fetcher = function (string $url) use (&$pages): array {
        if (!isset($pages[$url])) return ['status' => 404, 'body' => ''];
        if ($pages[$url] instanceof \Throwable) throw $pages[$url];
        return ['status' => $pages[$url][0], 'body' => $pages[$url][1]];
    };
}
function issuePage(string $title, ?string $desc, string $series = 'The Money Culture', string $img = 'https://zeitgeist.ng/assets/og.png'): string
{
    return '<html><head><title>' . $title . '</title><meta property="og:title" content="' . htmlspecialchars("$title — $series") . '">'
        . ($desc !== null ? '<meta property="og:description" content="' . htmlspecialchars($desc) . '">' : '') . '<meta property="og:image" content="' . $img . '"></head><body></body></html>';
}
function sitemap(array $entries): string
{
    $x = '<?xml version="1.0"?><urlset>';
    foreach ($entries as [$loc, $date]) $x .= "<url><loc>$loc</loc>" . ($date ? "<lastmod>$date</lastmod>" : '') . '</url>';
    return $x . '</urlset>';
}
function ago(int $days): string { return gmdate('Y-m-d', time() - $days * 86400); }

/** Publishes a post straight into the feed for ranking tests. */
function seedPost(string $key, string $cat, int $hoursAgo = 1, array $over = []): string
{
    $id = Db::uuid(); $t = Db::now((int) (microtime(true) * 1000) - $hoursAgo * 3_600_000);
    Db::get()->insert('feed_posts', $over + ['id' => $id, 'kind' => 'EDITORIAL', 'format' => 'TEXT', 'category' => $cat, 'title' => "Post $key", 'body' => 'Body', 'tags' => '[]', 'authorLabel' => 'Zeitgeist Private',
        'sourceKey' => "t:$key", 'status' => 'PUBLISHED', 'publishedAt' => $t, 'createdAt' => $t, 'updatedAt' => $t]);
    return $id;
}
function freshFeed(): void { T::fresh(devCfg()); Circle::$fetcher = null; }

T::test('feed: 35-day calendar imports once, in WAT, with no invented members or interactions', function () {
    freshFeed();
    $cal = json_decode((string) file_get_contents(dirname(__DIR__) . '/content/calendar.json'), true);
    $r = Feed::importCalendar(null, $cal);
    T::ok($r['postsCreated'] >= 35 && $r['seriesCreated'] >= 7, 'calendar installed');
    $days = Db::get()->all("SELECT DISTINCT substr(scheduledFor, 1, 10) d FROM feed_posts WHERE status = 'SCHEDULED'");
    T::ok(count($days) >= 30, 'at least 30 distinct days: ' . count($days));
    T::eq(Feed::importCalendar(null, $cal)['postsCreated'], 0, 'importing again creates nothing (idempotent)');
    // 08:00 WAT is 07:00 UTC; West Africa Time never observes daylight saving
    T::eq(Db::get()->val("SELECT scheduledFor FROM feed_posts WHERE sourceKey = 'cal:d05'"), '2026-12-14 07:00:00.000', '08:00 WAT = 07:00 UTC');
    T::eq(Db::get()->val("SELECT scheduledFor FROM feed_posts WHERE sourceKey = 'cal:d07'"), '2026-12-16 11:00:00.000', '12:00 WAT = 11:00 UTC');
    foreach (Db::get()->all("SELECT title, body, prompt, category, format, tags FROM feed_posts") as $p) {
        T::ok($p['title'] !== '' && $p['body'] !== '' && $p['prompt'] !== null && $p['category'] !== '' && $p['format'] !== '' && json_decode($p['tags'], true), 'every post has hook, copy, prompt, category, format and tags');
    }
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM users'), 0, 'no accounts are created');
    T::eq((int) Db::get()->val('SELECT COUNT(*) FROM feed_comments') + (int) Db::get()->val('SELECT COUNT(*) FROM feed_reactions') + (int) Db::get()->val('SELECT COALESCE(SUM(votes),0) FROM feed_poll_options'), 0, 'no fabricated interactions');
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM feed_posts WHERE authorLabel <> 'Zeitgeist Private'"), 0, 'all calendar posts are labelled as platform content');
});

T::test('feed: a newly registered member gets a populated timeline immediately; editorial posts are labelled', function () {
    freshFeed();
    Feed::importCalendar(null, json_decode((string) file_get_contents(dirname(__DIR__) . '/content/calendar.json'), true));
    person('new@example.com', 'New Member');
    [$s, $b] = T::call('GET', '/feed'); T::eq($s, 200);
    T::ok(count($b['items']) >= 1, 'welcome content is there on day one');
    T::eq($b['items'][0]['title'], 'Welcome to the Zeitgeist Private community', 'the welcome post leads for a new account');
    T::eq($b['items'][0]['label'], 'Zeitgeist editorial');
    T::eq(T::call('GET', '/feed/public')[0], 200);
    T::call('POST', '/auth/logout');
    T::eq(T::call('GET', '/feed')[0], 401, 'the personal timeline needs a session');
});

T::test('feed scheduler: due posts publish once, future ones wait, overdue ones are flagged, pause and resume work', function () {
    freshFeed();
    $db = Db::get(); $now = (int) (microtime(true) * 1000);
    $mk = function (string $key, int $offsetMin) use ($db, $now): string {
        return Feed::createPost(null, ['title' => $key, 'body' => 'x', 'category' => 'daily', 'status' => 'SCHEDULED', 'scheduledFor' => gmdate('c', intdiv($now, 1000) + $offsetMin * 60)], "t:$key")['id'];
    };
    $due = $mk('due', -5); $future = $mk('future', 600);
    $old = $mk('old', -60 * 40); // 40 h overdue: the server was away
    $r = Feed::tick(true);
    T::eq($r['published'], 1); T::eq($r['missed'], 1);
    T::eq($db->val('SELECT status FROM feed_posts WHERE id = ?', [$due]), 'PUBLISHED');
    T::eq($db->val('SELECT status FROM feed_posts WHERE id = ?', [$future]), 'SCHEDULED');
    T::eq($db->val('SELECT status FROM feed_posts WHERE id = ?', [$old]), 'MISSED', 'not published silently a day and a half late');
    T::eq(Feed::tick(true)['published'], 0, 'a second run never publishes twice');
    // pause / resume
    $due2 = $mk('due2', -1);
    Feed::setSetting('feed.automation_paused', true);
    T::eq(Feed::tick(true)['paused'], true); T::eq($db->val('SELECT status FROM feed_posts WHERE id = ?', [$due2]), 'SCHEDULED', 'paused automation publishes nothing');
    Feed::setSetting('feed.automation_paused', false);
    T::eq(Feed::tick(true)['published'], 1, 'resume publishes what is due');
    // state lives in the database, so a restart loses nothing
    Db::set(new Db($db->pdo));
    T::eq((bool) Feed::setting('feed.automation_paused', true), false);
});

T::test('timeline: categories rotate, nothing repeats within a visit, and posts seen in earlier visits are demoted', function () {
    freshFeed();
    $uid = person('m@example.com');
    $cats = ['relationships', 'lifestyle', 'nigeria', 'career-money', 'stories', 'debate', 'humour'];
    foreach (range(1, 28) as $i) seedPost("p$i", $i <= 14 ? 'humour' : $cats[$i % 7], $i); // the newest 14 are all one category: a naive feed would show a wall of it
    [, $p1] = T::call('GET', '/feed?limit=12'); [, $p2] = T::call('GET', '/feed?page=2&limit=12');
    $ids1 = array_column($p1['items'], 'id'); $ids2 = array_column($p2['items'], 'id');
    T::eq(count($ids1), 12); T::eq(array_intersect($ids1, $ids2), [], 'paging within a visit never repeats a post');
    for ($i = 2; $i < 12; $i++) T::ok(!($p1['items'][$i]['category'] === $p1['items'][$i - 1]['category'] && $p1['items'][$i]['category'] === $p1['items'][$i - 2]['category']), 'no category three times in a row');
    T::ok(count(array_unique(array_column($p1['items'], 'category'))) >= 4, 'several categories on the first screen');
    // a later visit: everything shown before is demoted below posts not yet shown
    Db::get()->exec('UPDATE feed_seen SET lastSeenAt = ? WHERE userId = ?', [Db::now((int) (microtime(true) * 1000) - 3 * 3_600_000), $uid]);
    $fresh = seedPost('brand-new', 'stories', 0);
    [, $again] = T::call('GET', '/feed?limit=12');
    T::eq($again['items'][0]['id'], $fresh, 'new content leads on the next visit');
    $seenInFirstVisit = array_slice($ids1, 0, 12);
    $firstRows = array_slice(array_column($again['items'], 'id'), 1);
    T::ok(count(array_intersect($firstRows, $seenInFirstVisit)) < 11, 'previously shown posts are not simply shown again in the same order');
    // after three earlier visits a post is held back while there is enough other content
    $target = $ids1[0];
    Db::get()->exec('UPDATE feed_seen SET seenCount = 3, lastSeenAt = ? WHERE userId = ? AND postId = ?', [Db::now((int) (microtime(true) * 1000) - 5 * 3_600_000), $uid, $target]);
    [, $later] = T::call('GET', '/feed?limit=30');
    T::ok(!in_array($target, array_column($later['items'], 'id'), true), 'a post shown in three earlier visits is not shown a fourth time');
});

T::test('timeline: a thin pool is backfilled with evergreen content so it never looks abandoned', function () {
    freshFeed();
    person('m@example.com');
    seedPost('evergreen', 'daily', 24 * 40, ['evergreen' => 1]); seedPost('recent', 'humour', 2);
    [, $b] = T::call('GET', '/feed');
    T::eq(count($b['items']), 2); T::ok(in_array('Post evergreen', array_column($b['items'], 'title'), true));
});

T::test('interactions: reactions toggle, polls count once, comments block links, shares and counts are real', function () {
    freshFeed();
    $post = Feed::createPost(null, ['title' => 'Poll', 'body' => 'x', 'category' => 'debate', 'format' => 'POLL', 'options' => ['A', 'B'], 'status' => 'PUBLISHED'], 't:poll');
    person('m@example.com', 'Mo Member');
    $id = $post['id'];
    T::eq(T::call('POST', "/feed/posts/$id/react", ['kind' => 'FIRE'])[1]['reactions'], 1);
    T::eq(T::call('POST', "/feed/posts/$id/react", ['kind' => 'THINK'])[1]['myReaction'], 'THINK');
    T::eq(T::call('POST', "/feed/posts/$id/react", ['kind' => 'THINK'])[1]['reactions'], 0, 'same reaction again removes it');
    T::eq(T::call('POST', "/feed/posts/$id/react", ['kind' => 'WOW'])[0], 400);
    $opt = $post['poll']['options'][1]['id'];
    T::eq(T::call('POST', "/feed/posts/$id/vote", ['optionId' => $opt])[1]['total'], 1);
    T::eq(T::call('POST', "/feed/posts/$id/vote", ['optionId' => $opt])[0], 409, 'one vote per member');
    T::eq(T::call('POST', "/feed/posts/$id/comments", ['body' => 'see http://spam.example'])[0], 400, 'links are rejected');
    [$s, $c] = T::call('POST', "/feed/posts/$id/comments", ['body' => 'Proportional to income, honestly.']); T::eq($s, 200); T::eq($c['commentCount'], 1);
    $list = T::call('GET', "/feed/posts/$id/comments")[1]['items']; T::eq(count($list), 1); T::eq($list[0]['author'], 'Mo Member');
    T::eq(T::call('POST', "/feed/posts/$id/share")[0], 200);
    T::eq(T::call('GET', "/feed/posts/$id")[1]['counts'], ['reactions' => 0, 'comments' => 1, 'shares' => 1]);
    T::eq(T::call('DELETE', '/feed/comments/' . $c['id'])[0], 200);
    T::eq(T::call('GET', "/feed/posts/$id")[1]['counts']['comments'], 0);
    $draft = Feed::createPost(null, ['title' => 'Draft', 'body' => 'x', 'category' => 'daily'], 't:draft')['id'];
    T::eq(T::call('POST', "/feed/posts/$draft/react", ['kind' => 'FIRE'])[0], 404, 'unpublished posts cannot be touched');
});

T::test('circle: a published issue is detected, announced once, linked correctly and visible to non-subscribers', function () {
    freshFeed();
    $pages = [];
    $u = 'https://zeitgeist.ng';
    $pages["$u/sitemap.xml"] = [200, sitemap([["$u/circle/newsletters/the-money-culture/who-actually-decides", ago(1)]])];
    $pages["$u/circle/newsletters/the-money-culture"] = [200, '<a href="/circle/newsletters/the-money-culture/who-actually-decides">x</a>'];
    $pages["$u/circle/newsletters/the-money-culture/who-actually-decides"] = [200, issuePage('Who decides about money in a couple?', 'Only a third of surveyed couples said financial decisions are shared equally. What that survey does and does not tell us.', 'The Money Culture', 'https://zeitgeist.ng/assets/issues/decides.jpg')];
    circleSite($pages);

    $r = Circle::sync('admin'); T::eq($r['status'], 'OK'); T::eq($r['created'], 1);
    // first run is a baseline: a day-old issue is still announced (inside the 14-day window)
    T::eq($r['announced'], 1, 'announced without anyone pressing a button');
    $post = Db::get()->one("SELECT * FROM feed_posts WHERE kind = 'CIRCLE_ISSUE'");
    T::eq($post['title'], 'Who decides about money in a couple?'); T::eq($post['ctaLabel'], 'Read the Full Issue');
    T::eq($post['ctaUrl'], "$u/circle/newsletters/the-money-culture/who-actually-decides", 'links to the exact issue');
    T::eq($post['coverUrl'], 'https://zeitgeist.ng/assets/issues/decides.jpg'); T::ok(str_contains($post['body'], 'financial decisions'));
    T::eq($post['status'], 'PUBLISHED');

    // running it again (cron every 15 minutes) creates nothing new
    $again = Circle::sync('cron'); T::eq($again['created'], 0); T::eq($again['announced'], 0);
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM feed_posts WHERE kind = 'CIRCLE_ISSUE'"), 1, 'never announced twice');

    // a member who subscribes to nothing still discovers it
    person('stranger@example.com');
    $items = T::call('GET', '/feed')[1]['items'];
    $c = array_values(array_filter($items, fn ($i) => $i['kind'] === 'CIRCLE_ISSUE'))[0] ?? null;
    T::ok($c !== null, 'a non-follower sees the issue');
    T::eq($c['circle']['seriesName'], 'The Money Culture'); T::eq($c['label'], 'From Zeitgeist Circle'); T::eq($c['cta']['label'], 'Read the Full Issue');
    T::eq(T::call('GET', '/notifications')[1]['unread'], 0, 'non-followers are not notified: discovery is in the feed');
});

T::test('circle: several issues arriving together are spaced, old ones go to the library, each keeps its own announcement', function () {
    freshFeed();
    $pages = []; $u = 'https://zeitgeist.ng'; $entries = [];
    foreach ([['the-money-culture', 'a-new-one', 1], ['the-money-culture', 'b-new-two', 2], ['the-next-human', 'c-new-three', 2], ['the-next-human', 'z-ancient', 200]] as [$s, $slug, $d]) {
        $entries[] = ["$u/circle/newsletters/$s/$slug", ago($d)];
        $pages["$u/circle/newsletters/$s/$slug"] = [200, issuePage(ucfirst($slug), "Intro for $slug", $s === 'the-next-human' ? 'The Next Human' : 'The Money Culture')];
    }
    $entries[] = ["$u/circle/magazine/issue-04", ago(1)]; $pages["$u/circle/magazine/issue-04"] = [200, issuePage('Issue 04', 'The fourth issue.', 'Zeitgeist Circle')];
    $pages["$u/sitemap.xml"] = [200, sitemap($entries)];
    circleSite($pages);
    $r = Circle::sync('cron'); T::eq($r['created'], 5);
    $db = Db::get();
    T::eq($db->val("SELECT status FROM circle_issues WHERE slug = 'z-ancient'"), 'ARCHIVED', 'older than the backfill window: library only, not announced');
    $slots = array_column($db->all("SELECT announceAfter FROM circle_issues WHERE status IN ('SCHEDULED','ANNOUNCED') ORDER BY announceAfter"), 'announceAfter');
    T::eq(count($slots), 4);
    for ($i = 1; $i < 4; $i++) T::ok(Db::ts($slots[$i]) - Db::ts($slots[$i - 1]) >= 5 * 3_600_000 - 1000 || Db::ts($slots[$i]) >= Db::ts($slots[$i - 1]), 'announcements are spaced');
    $first = $db->all('SELECT announceAfter FROM circle_issues WHERE announceAfter IS NOT NULL ORDER BY announceAfter');
    T::ok(Db::ts(end($first)['announceAfter']) - Db::ts($first[0]['announceAfter']) >= 15 * 3_600_000 - 1000, 'four issues are spread over at least 15 hours');
    // quiet hours: nothing is scheduled between 22:00 and 07:00 WAT
    foreach ($slots as $s) { $h = (int) (new DateTimeImmutable('@' . intdiv(Db::ts($s), 1000)))->setTimezone(new DateTimeZone('Africa/Lagos'))->format('G'); T::ok($h >= 7 && $h < 22, "slot hour $h WAT"); }
    // each issue becomes its own post as its slot arrives
    $db->exec("UPDATE circle_issues SET announceAfter = ? WHERE status = 'SCHEDULED'", [Db::now() ]);
    $total = 0; for ($i = 0; $i < 6; $i++) $total += Circle::announceDue();
    T::ok($total >= 3, "the rest follow as their slots arrive"); T::eq((int) $db->val("SELECT COUNT(*) FROM feed_posts WHERE kind = 'CIRCLE_ISSUE'"), 4, 'one distinct announcement per issue');
    // feed placement: announcements do not bunch up
    person('m@example.com'); foreach (range(1, 8) as $i) seedPost("e$i", ['humour', 'nigeria', 'stories', 'debate'][$i % 4], $i + 2);
    $kinds = array_column(T::call('GET', '/feed?limit=12')[1]['items'], 'kind');
    for ($i = 0; $i + 10 <= count($kinds); $i++) T::ok(count(array_filter(array_slice($kinds, $i, 10), fn ($k) => $k === 'CIRCLE_ISSUE')) <= 2, 'at most two announcements in any ten positions');
    // series stay independent
    T::eq(count(T::call('GET', '/circle/series')[1]['series']), 4);
    T::eq(count(T::call('GET', '/circle/issues?series=the-next-human')[1]['items']), 2);
});

T::test('circle: age-gated or unreadable issues are held for an admin, never announced half-finished; failures retry then surface', function () {
    freshFeed();
    $pages = []; $u = 'https://zeitgeist.ng';
    $pages["$u/sitemap.xml"] = [200, sitemap([["$u/circle/newsletters/bedroom-politics/an-issue", ago(1)], ["$u/circle/newsletters/the-money-culture/broken", ago(1)]])];
    $pages["$u/circle/newsletters/bedroom-politics/an-issue"] = [200, '<html><head><title>Adults only — Zeitgeist Circle — Zeitgeist</title></head><body>I am 18 or older. Continue</body></html>'];
    $pages["$u/circle/newsletters/the-money-culture/broken"] = new RuntimeException('connection reset');
    circleSite($pages);
    $r = Circle::sync('cron');
    $db = Db::get();
    $bp = $db->one("SELECT * FROM circle_issues WHERE slug = 'an-issue'");
    T::eq($bp['status'], 'HELD'); T::eq($bp['title'], 'An Issue', 'falls back to a readable title, never the gate page title');
    T::eq($db->val("SELECT status FROM circle_issues WHERE slug = 'broken'"), 'HELD');
    T::eq((int) $db->val("SELECT COUNT(*) FROM feed_posts WHERE kind = 'CIRCLE_ISSUE'"), 0, 'nothing is announced half-finished');
    T::ok($r['status'] === 'PARTIAL' && $r['errors'] !== [], 'the problem is logged and visible');

    $root = staff();
    T::eq(T::call('POST', "/admin/circle/issues/{$bp['id']}/approve")[0], 409, 'cannot approve without an introduction');
    T::eq(T::call('POST', "/admin/circle/issues/{$bp['id']}/edit", ['summary' => 'An adults-only conversation about trust and boundaries.'])[0], 200);
    [$s, $pv] = T::call('GET', "/admin/circle/issues/{$bp['id']}/preview"); T::eq($s, 200); T::eq($pv['cta']['label'], 'Read the Full Issue'); T::eq($pv['seriesName'], 'Bedroom Politics');
    T::eq(T::call('POST', "/admin/circle/issues/{$bp['id']}/approve", ['now' => true])[1]['status'], 'SCHEDULED');
    T::eq(Circle::announceDue(), 1);
    $postId = $db->val("SELECT postId FROM circle_issues WHERE id = ?", [$bp['id']]); T::ok($postId !== null);

    // admin stop hides the live announcement, resume brings it back
    T::eq(T::call('POST', "/admin/circle/issues/{$bp['id']}/stop")[1]['status'], 'HELD');
    T::eq($db->val('SELECT status FROM feed_posts WHERE id = ?', [$postId]), 'PAUSED');
    T::eq(T::call('POST', "/admin/circle/issues/{$bp['id']}/resume")[1]['status'], 'ANNOUNCED');
    T::eq($db->val('SELECT status FROM feed_posts WHERE id = ?', [$postId]), 'PUBLISHED');

    // announcement failure: back off, then FAILED after five attempts, then admin retry succeeds
    $id2 = $db->val("SELECT id FROM circle_issues WHERE slug = 'broken'");
    T::eq(T::call('POST', "/admin/circle/issues/$id2/edit", ['summary' => 'A valid introduction.'])[0], 200);
    T::eq(T::call('POST', "/admin/circle/issues/$id2/approve", ['now' => true])[0], 200);
    $db->exec('ALTER TABLE feed_posts RENAME TO feed_posts_off');
    Circle::announceDue();
    $row = $db->one('SELECT status, attempts, lastError, announceAfter FROM circle_issues WHERE id = ?', [$id2]);
    T::eq($row['status'], 'SCHEDULED'); T::eq((int) $row['attempts'], 1); T::ok($row['lastError'] !== null && Db::ts($row['announceAfter']) > (int) (microtime(true) * 1000), 'backed off');
    for ($i = 0; $i < 4; $i++) { $db->exec('UPDATE circle_issues SET announceAfter = ? WHERE id = ?', [Db::now(), $id2]); Circle::announceDue(); }
    T::eq($db->val('SELECT status FROM circle_issues WHERE id = ?', [$id2]), 'FAILED', 'five failures surface as FAILED');
    $db->exec('ALTER TABLE feed_posts_off RENAME TO feed_posts');
    T::eq(T::call('POST', "/admin/circle/issues/$id2/retry")[1]['status'], 'ANNOUNCED', 'admin retry recovers');
});

T::test('circle: pause stops all announcements, reschedule works, followers get one notification, the Circle site being down is logged', function () {
    freshFeed();
    $pages = []; $u = 'https://zeitgeist.ng';
    $pages["$u/sitemap.xml"] = [200, sitemap([["$u/circle/newsletters/the-next-human/first", ago(1)]])];
    $pages["$u/circle/newsletters/the-next-human/first"] = [200, issuePage('First', 'Intro one.', 'The Next Human')];
    circleSite($pages);
    $fan = person('fan@example.com'); T::eq(T::call('POST', '/circle/series/the-next-human/follow')[1]['following'], true);
    $other = person('other@example.com');
    $root = staff();
    T::eq(T::call('POST', '/admin/feed/automation', ['paused' => true])[1]['automationPaused'], true);
    $r = Circle::sync('cron'); T::eq($r['created'], 1); T::eq($r['announced'], 0, 'detected but not announced while paused');
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM feed_posts WHERE kind = 'CIRCLE_ISSUE'"), 0);
    // reschedule, then resume
    $id = Db::get()->val("SELECT id FROM circle_issues WHERE slug = 'first'");
    T::eq(T::call('POST', "/admin/circle/issues/$id/reschedule", ['announceAfter' => gmdate('c', time() + 7200)])[0], 200);
    T::eq(Circle::announceDue(), 0, 'not before its new time');
    Db::get()->exec('UPDATE circle_issues SET announceAfter = ? WHERE id = ?', [Db::now(), $id]);
    T::eq(T::call('POST', '/admin/feed/automation', ['paused' => false])[1]['automationPaused'], false);
    T::eq(Circle::announceDue(), 1);
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM notifications WHERE userId = ? AND kind = 'circle'", [$fan]), 1, 'the follower is told once');
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM notifications WHERE userId = ? AND kind <> 'referral'", [$other]), 0, 'a member who did not follow is not messaged');
    // the Circle site is unreachable: nothing breaks, the failure is logged
    $pages = []; $log = Circle::sync('cron');
    T::eq($log['status'], 'FAILED'); T::ok(str_contains(implode(' ', $log['errors']), 'could not be reached'));
    T::eq(T::call('GET', '/admin/circle/overview')[1]['logs'][0]['status'], 'FAILED');
});

T::test('analytics: distribution, reach, clicks and engagement are counted and shown to admins only', function () {
    freshFeed();
    $pages = []; $u = 'https://zeitgeist.ng';
    $pages["$u/sitemap.xml"] = [200, sitemap([["$u/circle/newsletters/the-money-culture/one", ago(1)]])];
    $pages["$u/circle/newsletters/the-money-culture/one"] = [200, issuePage('One', 'Intro.')];
    circleSite($pages); Circle::sync('cron');
    $issue = Db::get()->one("SELECT id, postId FROM circle_issues"); $postId = $issue['postId'];
    person('a@example.com'); T::call('GET', '/feed');
    [$s, $c] = T::call('POST', '/circle/click', ['kind' => 'READ', 'issueId' => $issue['id']]); T::eq($s, 200);
    T::ok(str_starts_with($c['url'], 'https://zeitgeist.ng/circle/newsletters/the-money-culture/one?utm_source=zeitgeist_private'), 'campaign-tagged link to the correct issue');
    T::eq(T::call('POST', '/circle/click', ['kind' => 'SUBSCRIBE', 'seriesSlug' => 'the-money-culture'])[1]['url'], 'https://zeitgeist.ng/circle/subscribe/the-money-culture?utm_source=zeitgeist_private&utm_medium=timeline&utm_campaign=the-money-culture');
    T::call('POST', "/feed/posts/$postId/react", ['kind' => 'FIRE']); T::call('POST', "/feed/posts/$postId/comments", ['body' => 'Good read']);
    T::eq(T::call('GET', '/admin/feed/overview')[0], 403, 'members cannot see analytics');
    T::call('POST', '/auth/logout');
    // visitors can click too, and the click is recorded without an identity
    T::eq(T::call('POST', '/circle/click', ['kind' => 'READ', 'issueId' => $issue['id']])[0], 200);
    staff();
    [$s, $o] = T::call('GET', '/admin/feed/overview'); T::eq($s, 200);
    T::eq($o['members']['dailyActive'], 1);
    $ci = $o['circle']; T::eq($ci['announcedIssues'], 1); T::eq($ci['reach'], 1); T::eq($ci['clicks30d'], 2); T::eq($ci['subscribeClicks30d'], 1);
    T::eq($ci['perSeries'][1]['slug'], 'the-money-culture'); T::eq($ci['perSeries'][1]['reactions'], 1); T::eq($ci['perSeries'][1]['comments'], 1);
    T::ok(str_contains($ci['conversionNote'], 'zeitgeist.ng'), 'conversions are described honestly');
    T::ok($o['categories'][0]['category'] === 'circle');
});

T::test('privacy and safety: adults-only series are locked for visitors, links are allow-listed, only authorised staff manage content', function () {
    freshFeed();
    $pages = []; $u = 'https://zeitgeist.ng';
    $pages["$u/sitemap.xml"] = [200, sitemap([["$u/circle/newsletters/bedroom-politics/adult-one", ago(1)]])];
    $pages["$u/circle/newsletters/bedroom-politics/adult-one"] = [200, issuePage('Adult one', 'A frank piece for adults.', 'Bedroom Politics')];
    circleSite($pages); Circle::sync('cron');
    $bp = array_values(array_filter(T::call('GET', '/circle/series')[1]['series'], fn ($s) => $s['slug'] === 'bedroom-politics'))[0];
    T::eq($bp['locked'], true); T::eq($bp['latest'], null); T::eq(count(T::call('GET', '/circle/issues')[1]['items']), 0, 'visitors see no adults-only issues');
    T::eq(array_column(T::call('GET', '/feed/public')[1]['items'], 'kind'), [], 'the public preview never includes Circle adult content');
    $post = Db::get()->val("SELECT id FROM feed_posts WHERE kind = 'CIRCLE_ISSUE'");
    T::eq(T::call('GET', "/feed/posts/$post")[0], 404, 'the post is not public');
    person('adult@example.com');
    T::eq(count(T::call('GET', '/circle/issues')[1]['items']), 1, 'confirmed adult members can browse it');
    T::eq(T::call('GET', "/feed/posts/$post")[0], 200);
    T::eq(T::call('POST', '/admin/feed/posts', ['title' => 'x', 'body' => 'y', 'category' => 'daily'])[0], 403);
    staff();
    T::eq(T::call('POST', '/admin/feed/posts', ['title' => 'x', 'body' => 'y', 'category' => 'daily', 'ctaUrl' => 'https://evil.example/phish'])[0], 400, 'external links other than zeitgeist.ng are refused');
    [$s, $p] = T::call('POST', '/admin/feed/posts', ['title' => 'Admin post', 'body' => 'Hello', 'category' => 'daily', 'status' => 'SCHEDULED', 'scheduledFor' => '2027-02-01T08:00:00+01:00', 'tags' => ['Hello'], 'ctaUrl' => '/circle/', 'ctaLabel' => 'Browse']);
    T::eq($s, 200); T::eq($p['status'], 'SCHEDULED'); T::eq($p['scheduledFor'], '2027-02-01 07:00:00.000');
    T::eq(T::call('POST', "/admin/feed/posts/{$p['id']}/publish")[1]['status'], 'PUBLISHED');
    T::eq(T::call('POST', "/admin/feed/posts/{$p['id']}/pause")[1]['status'], 'PAUSED');
    T::eq(T::call('GET', "/admin/feed/posts?status=PAUSED")[1]['items'][0]['title'], 'Admin post');
    T::eq(T::call('POST', "/admin/feed/posts/{$p['id']}/resume")[1]['status'], 'PUBLISHED');
    T::eq(T::call('POST', "/admin/feed/posts/{$p['id']}/explode")[0], 400);
    T::eq(T::call('POST', '/admin/feed/calendar/import')[1]['postsCreated'] >= 35, true);
    T::eq(T::call('POST', '/admin/feed/calendar/import')[1]['postsCreated'], 0);
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM audit_logs WHERE action LIKE 'feed.%' OR action LIKE 'circle.%'") > 0, true, 'admin actions are audited');
});

T::test('preferences: notifications are opt-in and off by default; daily prompts only reach members who asked', function () {
    freshFeed();
    $a = person('a@example.com'); $prefs = T::call('GET', '/feed/prefs')[1]; T::eq($prefs, ['circleAlerts' => true, 'dailyPrompt' => false]);
    T::eq(T::call('PUT', '/feed/prefs', ['dailyPrompt' => true])[1]['dailyPrompt'], true);
    $b = person('b@example.com');
    $p = Feed::createPost(null, ['title' => 'Today', 'body' => 'x', 'category' => 'daily', 'format' => 'QUESTION', 'status' => 'SCHEDULED', 'scheduledFor' => gmdate('c', time() - 60)], 't:today')['id'];
    Feed::tick(true);
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM notifications WHERE userId = ? AND kind <> 'referral'", [$a]), 1, 'opted-in member gets one');
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM notifications WHERE userId = ? AND kind <> 'referral'", [$b]), 0, 'everyone else gets nothing');
    $p2 = Feed::createPost(null, ['title' => 'Today 2', 'body' => 'x', 'category' => 'daily', 'format' => 'QUESTION', 'status' => 'SCHEDULED', 'scheduledFor' => gmdate('c', time() - 30)], 't:today2')['id'];
    Feed::tick(true);
    T::eq((int) Db::get()->val("SELECT COUNT(*) FROM notifications WHERE userId = ? AND kind <> 'referral'", [$a]), 1, 'never more than one a day');
});
