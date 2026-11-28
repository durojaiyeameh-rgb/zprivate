# Live walkthrough: first real journey (about 20 minutes)

Use two browsers (or one normal and one private window) and two email addresses you control.
**Owner** = circle@zeitgeist.ng (already signed in, two-step on). **Tester** = a second address.

## 1. Sign-up and verification
1. Tester: open /register/, tick the terms box, create an account.
2. Check the Tester inbox (and spam) for the verification email. Click the link. If it never arrives, tell me; the sender is circle@zeitgeist.ng via the server's mail.
3. Tester: sign in. /account/ should show the name, two-step options and "Apply as a creator".

## 2. Creator application and approval
1. Tester: /studio/apply/. Fill the public profile, submit identity details (use the Tester's own details), submit the application.
2. Owner: /admin/creators/. Approve the identity verification first, then the application. (Reviews need your two-step code.)
3. Tester: /notifications appear at /inbox/ ("You're approved"). Create a membership tier at /studio/tiers/ (for example ₦1,000/month).
4. Tester: /studio/apply/ now shows the "Feature me on the Private homepage" box. Tick it, reload the homepage: the creator should appear instead of the samples.

## 3. Subscribe by bank transfer
1. Owner (or a third account): open the creator's page, subscribe to the tier. The transfer instructions show Kuda MFB, Shey Deal Dey Company, 3004555381 and a payment reference.
2. Make the real transfer (the smallest tier is fine), tap "I've sent it".
3. Owner: /admin/finance/. Enter the bank reference and exact amount, confirm. Membership becomes active and the payer gets a notification.

## 4. Messaging, reports and appeals
1. The subscriber opens the creator's page and sends a message. The creator sees it at /inbox/ (Messages tab) and replies.
2. Report a message or creator from the other side. Owner: /admin/reports/. Decide it with a note.
3. Creator posts content, Owner takes it down from /admin/moderation/. Creator appeals from /studio/content/. Owner decides at /admin/reports/ (Appeals).

## 5. Clean-up
- Suspend and reinstate the Tester at /admin/users/ to see sessions end.
- Refund or pay out the test amount through the Finance console so the books balance.

## Known limits
- Uploads stay unpublishable until a malware scanner exists on the host (text posts work).
- Blockchain payments are not built. Bank transfer only.
- Studio screens (overview, members, analytics) and the Following list are not built.
