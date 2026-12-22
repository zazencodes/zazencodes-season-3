# OSS Newsletter: initial build

Status: draft, all inputs settled · written 2026-12-14, updated 2026-12-16

> This is the spec the build in the ZazenCodes video ran from, for Alex's own newsletter. It is kept as written, with private details (personal addresses, account details, internal notes) taken out. The code in this folder has since been made generic: the newsletter name, sender, footer address and hostnames are settings. See `README.md` to run your own.

OSS Newsletter is the platform behind **re:Link by ZazenCodes**, Alex's newsletter. People sign up on the web at any hour, confirm by email, receive three welcome emails carrying Alex's guides, and from then on get the newsletters Alex writes and sends by hand. The public side is hosted on Cloudflare. Alex runs the admin app on Alex's own computer.

## 1. Scope

| Feature | What it does |
| --- | --- |
| Sign up | A public page with one field: an email address. |
| Confirm | An opt-in email with a single-use button. Clicking it makes the person a subscriber. |
| Welcome sequence | Three emails in the first week, each delivering one PDF guide. |
| Newsletter | Alex drafts an email in the app and sends it to every confirmed subscriber by clicking Send. |
| Unsubscribe | One click on a link at the bottom of every welcome email and newsletter. |
| App | Sign in, manage the list, write and send newsletters, edit the welcome sequence. |

## 2. Technical decisions

From Alex:

- The platform is hosted on Cloudflare and managed with Wrangler. Everything that has to be reachable or running at any hour is hosted.
- Alex uses the admin app from Alex's own computer.
- The newsletter is called **re:Link by ZazenCodes**. The sender is **Alex**, at `alex@zazenrelink.com`.
- Email footers carry the business mailing address.
- Brevo's transactional API sends confirmation emails.
- Brevo's Email Campaigns API sends newsletters.
- No email reaches a newsletter reader while this is built. Confirmation and welcome emails go through Brevo's transactional sandbox, and test sends go to Brevo's test list, which holds only Alex's own addresses. Section 6 sets out how.
- The UI uses shadcn/ui in the New York style, dark by default.

Set by this spec:

- The hosted service lives at `newsletter.zazenrelink.com`. `zazenrelink.com` itself keeps redirecting to `zazencodes.com/relink`, as it does today.
- Welcome emails go through the transactional API. They are sent to one subscriber at a time, timed from that subscriber's confirmation.
- Unsubscribe links are the ones Brevo hosts. Brevo requires its link in every campaign, and using it everywhere gives one unsubscribe mechanism.
- Images are stored in Cloudflare R2 and served from the newsletter's address.
- Cloudflare Turnstile protects the sign-up form from automated submissions.
- Cloudflare Email Routing forwards mail sent to `alex@zazenrelink.com` to Alex's business inbox, so replies arrive.
- The app is where the list is managed. Each environment's list is mirrored to its own Brevo list, `re:Link Live` or `re:Link Test`, which is what newsletters are sent to. From Brevo the app reads back unsubscribes, bounces and spam complaints.

## 3. What runs where

| Part | Where |
| --- | --- |
| Sign-up page and confirmation link | Cloudflare, at `newsletter.zazenrelink.com` |
| Data: subscribers, newsletters, welcome emails, mail log | Cloudflare |
| Images | Cloudflare |
| Scheduler: sends welcome emails when due, and reads unsubscribes, bounces and complaints from Brevo | Cloudflare |
| Admin app | Alex's computer |

- Sign-ups, confirmations, welcome emails and unsubscribes carry on while Alex's computer is off.
- The admin app opens at a local address and works on the hosted data through Alex's Cloudflare login.
- The hosted service serves the two public pages. The admin screens exist only on Alex's computer.
- Newsletters are sent from the admin app, so a send happens while Alex's computer is on.
- The Brevo API key is kept in two places: as a secret in the hosted service, and in the admin app's local configuration.

## 4. Subscriber journey

### Statuses

| Status | Meaning | Receives |
| --- | --- | --- |
| Pending | Signed up or was added, and has yet to confirm | Confirmation emails |
| Subscribed | Confirmed | Welcome sequence and newsletters |
| Unsubscribed | Clicked an unsubscribe link | Nothing |
| Blocked | Brevo stopped delivery after a hard bounce or a spam complaint | Nothing |

### Sign up

- The sign-up page is at `newsletter.zazenrelink.com`. It shows:
    - the name, **re:Link by ZazenCodes**
    - the tagline, "Wisdom for the agentic coding era"
    - the promise, "Three free guides in your first week, then the newsletter."
    - an email field and a Subscribe button
    - a consent line, "From Alex at ZazenCodes. Unsubscribe any time."
- Submitting a valid address always shows the same message, "Check your inbox to confirm", whatever the address's current status.
- What happens behind that message depends on the address:
    - New: recorded as Pending and sent the confirmation email.
    - Pending: sent a fresh confirmation email. The earlier link stops working.
    - Subscribed: nothing is sent.
    - Unsubscribed: sent a confirmation email, and Subscribed again once confirmed.
- An invalid address shows an inline error and records nothing.
- Turnstile checks every submission. An address receives at most three confirmation emails in 24 hours.

### Confirm

- The confirmation email has a subject of "Confirm your subscription", one line saying what the person signed up for, one button labelled "Confirm subscription", and a closing line: "If you didn't sign up, ignore this email and you'll hear nothing more."
- The button's link points to `newsletter.zazenrelink.com`, belongs to that one sign-up and works once. Clicking it marks the person Subscribed, records the time, and shows a "You're subscribed" page saying the first guide is on its way.
- Opening a used link again shows an "Already confirmed" page and changes nothing.
- Opening a link that a newer one replaced shows a page pointing back to the sign-up form.
- A link stays valid until it is used or replaced.

### Welcome sequence

The sequence starts the moment a subscriber confirms.

| Email | Sent | Guide | Link |
| --- | --- | --- | --- |
| 1 | Immediately on confirmation | The Agentic Engineer | `https://zazencodes.com/h/ZazenCodes-Agentic-Engineer-Guide.pdf` |
| 2 | 3 days after email 1 | A Developer's Guide to Agentic Workflows | `https://zazencodes.com/h/ZazenCodes-Agentic-Workflows-Guide.pdf` |
| 3 | 3 days after email 2 | Software Factories | `https://zazencodes.com/h/ZazenCodes-Software-Factories-Guide.pdf` |

- All three links were checked on 2026-12-15 and serve the PDFs.
- Each email is short: a personal opening line, what the guide covers and who it helps, and a button that downloads the PDF. Email 3 closes by saying the regular newsletter comes next.
- The build ships all three emails written and ready to send. Alex edits their subjects and bodies in the app.
- The guides are linked because of their size: all three are larger than Brevo's 4 MB attachment guidance, and the largest would pass the 20 MB email limit once encoded.
- The hosted scheduler sends each email when it comes due, with Alex's computer on or off.
- Each gap counts from when the previous email was actually sent, so the emails always arrive three days apart.
- Unsubscribing or being removed cancels the emails still to come.
- Each subscriber receives the sequence once.

### Unsubscribe

- Every welcome email and every newsletter ends with a footer holding the unsubscribe link, the name re:Link by ZazenCodes and the business mailing address.
- One click on the link unsubscribes the person and shows a confirmation page. The person signs in to nothing and fills in nothing.
- An unsubscribe from any email stops all email: newsletters and the rest of the welcome sequence.
- The app shows the person as Unsubscribed with the date. Unsubscribes are read from Brevo within a few minutes, and always immediately before a send.
- Coming back is the person's own action: they sign up and confirm again.

### Replies

- A reply to any email reaches Alex's business inbox.

## 5. The app

Navigation: Subscribers, Newsletters, Welcome sequence, Mail log, Settings.

### Sign in

- One owner account. On first run the app asks Alex to set a password.
- Every app screen sits behind sign-in.
- A browser stays signed in until Alex signs out.

### Subscribers

- A table of everyone on the list: email, status, source (sign-up page or added by Alex), sign-up date, confirmation date and welcome progress, such as "2 of 3".
- Counts per status at the top. Search by email. Filter by status.
- **Add:** Alex enters an email address. The person receives the confirmation email and shows as Pending until they confirm. This is the same path as the sign-up page, so every Subscribed address has confirmed for itself.
- **Remove:** after a confirmation prompt, the person is deleted from the app and from Brevo, and their remaining welcome emails are cancelled.

### Newsletters

Two lists: Drafts and Sent.

Writing:

- Fields: subject, preview text and body.
- Body formatting: headings, bold, italic, links, bulleted and numbered lists, quotes, dividers, buttons and images.
- Images: added by file picker, drag and drop, or paste. JPEG, PNG and GIF. Each image has alt text, displays inline for recipients and scales to the email's width.
- Spell check: misspelled words are underlined as Alex types in the subject, preview text and body, with suggested corrections.
- Undo and redo.
- Every change saves automatically, and the editor shows the saved state.
- Drafts can be duplicated and deleted.

Checking:

- **Preview** shows the email exactly as recipients will get it, footer included, at desktop and phone widths.
- **Send test** puts the draft in a Brevo draft campaign and sends it with Brevo's test send, which delivers to Brevo's test list. It never reaches either environment's list.

Sending:

- **Send** opens a confirmation showing the subject, the list and the exact number of recipients. Confirming sends the email to every Subscribed person on that list.
- Sending is manual. A newsletter goes out when Alex confirms Send.
- Send is unavailable, with the reason shown, while the subject or body is empty, the list has zero Subscribed people, or Brevo setup is incomplete.
- A sent newsletter moves to Sent, becomes read-only, and shows its send time, list and recipient count. It can be duplicated into a new draft.
- Each newsletter is sent once. If Brevo reports a failure, the app shows Brevo's reason and the newsletter's true state as Brevo reports it. A retry is Alex's decision, and the app checks what Brevo already sent before repeating anything.

### Welcome sequence

- Shows the three emails in order with their timing.
- Each opens in the same editor as a newsletter, with the same formatting, spell check, images, Preview and Send test. Send test takes the same path as for a newsletter, through a Brevo draft campaign to Brevo's test list.
- Edits apply to emails sent from then on.

### Mail log

- Every confirmation and welcome email sent: recipient, type, time and result.
- Each entry opens a preview of the exact email with working links. In Test this is where the confirmation button gets clicked, because the sandbox holds delivery.

### Settings

- Environment: Test or Live.
- Brevo: status of the API key, the sending domain's authentication and the sender.
- Sender: Alex, `alex@zazenrelink.com`.
- Footer: re:Link by ZazenCodes and the business mailing address.

## 6. Test and Live

There are two environments. The hosted service runs in one of them at a time, at `newsletter.zazenrelink.com`, and Alex starts the admin app in the same one. Until launch the hosted service runs in Test. Switching it to Live is one deploy, and it is Alex's call.

| | Test | Live |
| --- | --- | --- |
| Runs | Hosted on Cloudflare with its own database, with the admin app on Alex's computer | Hosted on Cloudflare with its own database, with the admin app on Alex's computer |
| Sign-up page | `newsletter.zazenrelink.com` | `newsletter.zazenrelink.com` |
| List | Test-environment subscribers, all Alex's own addresses, mirrored to `re:Link Test` | Real subscribers, mirrored to `re:Link Live` |
| Confirmation and welcome emails | Sent through Brevo's sandbox. Brevo validates the request and delivers nothing. The email appears in the Mail log. | Delivered |
| Newsletter Send | Delivered to `re:Link Test` | Delivered to `re:Link Live` |
| Send test | Delivered to Brevo's test list | Delivered to Brevo's test list |

- The environment shows on every app screen. Test carries a banner stating where email is going.
- Each environment keeps its own subscribers, drafts, sent history and mail log.
- The Test environment's list is its Subscribed people. Alex signs up Alex's own addresses there and confirms them through the Mail log. A newsletter Send in Test is a real delivery, so that list holds only inboxes Alex owns.
- Brevo's test list is a separate, Brevo-managed set of test contacts, used only by Send test. It holds only Alex's own addresses.
- The environment fixes the Brevo list a Send goes to. There is no list picker, so a Send in Test can only reach `re:Link Test`.
- Images in both environments are stored in the hosted image storage and served from `newsletter.zazenrelink.com`, since Test sends are delivered for real.
- The hosted scheduler runs in both environments.

### Keeping readers out of the build

- The current newsletter's readers are on another platform. None of their addresses enter OSS Newsletter or Brevo during the build. Importing an existing list is outside this spec.
- Until launch, every address in the system is one of Alex's own: both environments, `re:Link Test`, `re:Link Live` and Brevo's test list. A mistaken send can therefore reach only Alex.
- One function makes every transactional call to Brevo. In Test it adds the `X-Sib-Sandbox: drop` header to every request. An automated test asserts the header is present for every transactional email type in Test.
- Automated tests make no network calls. A test that tries to reach Brevo fails.
- The build is done in Test. Live sends happen only in the Live checks of section 10, to Alex's own addresses.

## 7. Look and feel

- shadcn/ui components in the New York style.
- Dark theme by default, with a toggle to a light theme.
- The app should look finished: a clear type hierarchy, consistent spacing, and designed empty, loading and error states on every screen.
- The editor is the centrepiece. It is a calm, wide writing surface with the formatting controls close at hand and the preview one click away.
- The sign-up page, the confirmation pages and the emails follow the ZazenCodes visual identity.
- Emails use one column, read well on a phone, and stay legible in light and dark mail clients.

## 8. Brevo

- **Sandbox:** a transactional request carrying the header `X-Sib-Sandbox: drop` is validated and answered with success. Brevo delivers nothing and keeps no log of it, which is why the app keeps its own Mail log. [Docs](https://developers.brevo.com/docs/using-sandbox-mode)
- **Test send:** `POST /emailCampaigns/{campaignId}/sendTest` with an empty `emailTo` sends the campaign "to all addresses in your test list". Brevo allows 50 test emails a day. [Docs](https://developers.brevo.com/reference/send-test-email)
- **Scheduling:** Brevo schedules a transactional email up to 72 hours ahead, which is shorter than the welcome sequence, so the hosted scheduler does the timing. [Docs](https://developers.brevo.com/docs/schedule-batch-sendings)
- **Unsubscribe in campaigns:** Brevo requires an unsubscribe link and adds its own footer to a campaign that lacks one. [Help](https://help.brevo.com/hc/en-us/articles/9741388688402-Do-I-need-to-add-an-unsubscribe-link-to-my-emails)
- **Unsubscribe in transactional emails:** Brevo's template language provides the link as `{{ unsubscribe }}`, and its transactional webhooks report unsubscribes from API sends. [Template language](https://help.brevo.com/hc/en-us/articles/360000946299-Personalize-your-messages-with-dynamic-content-Brevo-Template-Language) · [Webhooks](https://developers.brevo.com/docs/transactional-webhooks)
- **Two blocklists:** Brevo tracks campaign unsubscribes and transactional unsubscribes separately. The app reads both and treats either as a full unsubscribe. [Docs](https://developers.brevo.com/reference/get-transac-blocked-contacts)
- **Attachments:** a transactional email is limited to 20 MB in total, with 4 MB per file as guidance. The guides are 5.7 MB, 5.7 MB and 18 MB. [Help](https://help.brevo.com/hc/en-us/articles/4402811730962-Add-an-attachment-to-a-transactional-email)
- **Free plan:** 300 emails a day, and every email carries a "Sent with Brevo" sticker. A list approaching 300 people needs a paid plan. [Limits](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) · [Sticker](https://help.brevo.com/hc/en-us/articles/209429285-Will-my-contacts-know-that-I-m-using-Brevo)
- **New accounts:** Brevo reviews an account before sending is enabled, and transactional sending may need activating through a support ticket. [Status](https://help.brevo.com/hc/en-us/articles/360017299259-Understanding-your-email-sending-status-in-the-Deliverability-center) · [Activation](https://help.brevo.com/hc/en-us/articles/115000188150-Troubleshooting-Issues-with-Brevo-SMTP)
- **Domain authentication:** three kinds of DNS record on `zazenrelink.com`: the Brevo code, two DKIM records and a DMARC record. With Cloudflare DNS, the DKIM records are set to DNS only. [Help](https://help.brevo.com/hc/en-us/articles/12163873383186-Authenticate-your-domain-with-Brevo-Brevo-code-DKIM-DMARC)

To confirm during the build with a real request:

- That `{{ unsubscribe }}` resolves in a transactional email whose HTML is sent through the API.
- That Brevo's default unsubscribe page completes in one click.
- Whether the "Sent with Brevo" sticker appears on campaigns created through the API.
- How addresses are added to Brevo's test list, and whether a test send of a draft campaign arrives with working links and images.

## 9. Setup, done together

### Done on 2026-12-15

- Wrangler on Alex's computer is logged in to the Cloudflare account, with write access to Workers and D1.
- Cloudflare Email Routing forwards `alex@zazenrelink.com` to Alex's business inbox, and the destination is verified.
- The Brevo account exists on the Free plan, registered for ZazenCodes, with the business mailing address submitted.
- Brevo has authenticated `zazenrelink.com`.
- The sender Alex at `alex@zazenrelink.com` is verified in Brevo.
- Alex verified a phone number, and Brevo's Deliverability Center shows the email sending status as Validated.
- Transactional sending is active. One test email sent through the API from Alex at `alex@zazenrelink.com` was accepted and logged by Brevo as delivered.
- `zazenrelink.com` still redirects to `zazencodes.com/relink`.

DNS records added to `zazenrelink.com`, all confirmed with `dig`:

| Record | Name | For |
| --- | --- | --- |
| MX × 3 | `@` | Cloudflare Email Routing |
| TXT (SPF) | `@` | Cloudflare Email Routing |
| TXT (DKIM) | `cf2024-1._domainkey` | Cloudflare Email Routing |
| TXT (Brevo code) | `@` | Brevo domain ownership |
| CNAME, DNS only | `brevo1._domainkey` | Brevo DKIM |
| CNAME, DNS only | `brevo2._domainkey` | Brevo DKIM |
| TXT (DMARC, `p=none`) | `_dmarc` | Brevo DMARC reports |

### Remaining, during the build

1. Store a Brevo API key as a secret in the hosted service and in the admin app's local configuration.
2. Create the hosted database and image storage, create the Turnstile widget, and deploy the service to `newsletter.zazenrelink.com`.
3. Let the app create its two Brevo lists, `re:Link Live` and `re:Link Test`.
4. Add Alex's own addresses to Brevo's test list, and confirm in Brevo that it holds nothing else.

## 10. Validation

- Automated tests run against fixtures of Brevo's responses and send nothing.
- Checks against the real Brevo account happen in Test: the sandbox for confirmation and welcome emails, `re:Link Test` for newsletter Send, and Brevo's test list for Send test.
- Deploying the hosted service and launching are separate steps. Launch is the moment the sign-up page is linked from `zazencodes.com/relink`, and it is Alex's call.

Checks in Test:

1. Submitting the sign-up form creates a Pending person, and the confirmation email appears in the Mail log with Brevo's sandbox having accepted it.
2. Clicking the button in the logged email makes the person Subscribed and shows the "You're subscribed" page. A second click shows "Already confirmed".
3. Welcome email 1 is logged at confirmation. Emails 2 and 3 follow at three-day gaps, verified by tests with a controlled clock.
4. A newsletter drafted with formatting and an image previews correctly at both widths, and a misspelled word is underlined with suggestions.
5. Send delivers the newsletter to the inboxes on `re:Link Test` with its images, footer and unsubscribe link.
6. Send test, from a newsletter and from a welcome email, delivers to Brevo's test list and to no one else.
7. Clicking unsubscribe in a delivered newsletter shows Brevo's confirmation page. The app then shows the person as Unsubscribed, cancels their remaining welcome emails and leaves them out of the next send.
8. Add creates a Pending person and a confirmation email. Remove deletes the person from the app and from Brevo.
9. Every app screen requires sign-in.

Checks in Live, after deploying and before launch:

1. Alex signs up on `newsletter.zazenrelink.com` with one of Alex's own addresses. The confirmation email arrives, the button confirms, and welcome email 1 arrives with a working guide link and unsubscribe link.
2. A reply to that email reaches Alex's business inbox.
3. A scripted submission to the sign-up form is rejected by Turnstile.
4. A fourth sign-up for the same address within 24 hours sends nothing.
5. The admin app, started in Live, shows the new subscriber.
