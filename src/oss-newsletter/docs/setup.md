# Set up OSS Newsletter

[← Back to the app and screenshots](../README.md) · [First signup](#try-a-signup) · [Going live](#going-live)

Start with the [install and test commands](../README.md#run-your-own). Run everything below from `src/oss-newsletter`. You’ll need a domain on Cloudflare DNS, a Cloudflare account with Workers, D1 and R2 enabled, and a Brevo account with campaign and transactional sending enabled.

Use a dedicated Brevo account if you can. Test and Live have separate databases and campaign lists, but share Brevo contacts, one image bucket, and one public hostname. **Remove** in Subscribers [deletes the Brevo contact](https://developers.brevo.com/reference/delete-contact) across lists, even in Test. For a reader who opted out of transactional email, a new signup request can [lift the Brevo block](../src/server/subscribers/mail.ts) before they confirm again.

## Who gets each email?

| Action | Test | Live |
| --- | --- | --- |
| Signup confirmation and welcome sequence | [Brevo sandbox](https://developers.brevo.com/docs/using-sandbox-mode). Open the email in **Mail log**. | The reader’s inbox |
| **Send test** in either editor | Everyone on [Brevo’s test list](https://developers.brevo.com/reference/send-test-email) | The same test list |
| **Send** on a newsletter | Everyone on the `<newsletter name> Test` campaign list | Everyone on the `<newsletter name> Live` campaign list |

**Both send buttons deliver real email in Test.** Use only addresses you control. The app reuses Brevo lists by name and creates missing ones on demand. Choose a unique newsletter name and leave those two campaign lists under the app’s control. The count in the send dialog comes from D1, while Brevo sends to the actual list.

## 1. Prepare Brevo

1. Authenticate the sending domain in Brevo. Copy the DNS records Brevo supplies into Cloudflare. Set DKIM CNAME records to **DNS only**.
2. Add and verify a sender on that domain. Use a mailbox that can receive replies.
3. Under **SMTP & API → API keys**, create an API key. You’ll use it locally and in the hosted Worker.
4. Under **Campaigns → Settings → Test list**, check every address and add your own inbox. This list is shared by both modes.

## 2. Prepare Cloudflare

Choose a hostname such as `newsletter.example.com`. Log in to your own Cloudflare account and check the account name before creating resources.

```sh
pnpm exec wrangler login
pnpm exec wrangler whoami
pnpm exec wrangler d1 create relink-mail-test --update-config=false
pnpm exec wrangler d1 create relink-mail-live --update-config=false
pnpm exec wrangler r2 bucket create relink-mail-images --update-config=false
```

Save the two `database_id` values with their database names. The binding entries already exist in the project, so the commands leave the configuration files alone.

In the Cloudflare dashboard, create a **Turnstile** widget in **Managed** mode for your signup hostname. Keep its public site key and private secret key separate.

## 3. Make it yours

Edit [src/shared/constants.ts](../src/shared/constants.ts). These values are compiled into the app. Keep credentials out of this file.

| Setting | What to put there |
| --- | --- |
| `NEWSLETTER_NAME` | Your publication name. Changing it later also changes which Brevo lists the app uses. |
| `TAGLINE`, `SIGNUP_PROMISE` | What readers will get and how often |
| `SENDER` | The verified sender’s name and email |
| `FOOTER_ADDRESS_LINES` | A mailing address you’re comfortable publishing in every welcome email and newsletter |
| `IMAGE_BASE_URL` | Your full signup URL followed by `/images`, with no trailing slash |

Replace **every occurrence** in [wrangler.jsonc](../wrangler.jsonc) and [wrangler.admin.jsonc](../wrangler.admin.jsonc).

| Find | Replace with |
| --- | --- |
| `newsletter.example.com` | Your hostname, preserving `https://` where present |
| `REPLACE_WITH_TEST_DATABASE_ID` | The ID of `relink-mail-test` |
| `REPLACE_WITH_LIVE_DATABASE_ID` | The ID of `relink-mail-live` |
| `REPLACE_WITH_TURNSTILE_SITE_KEY` | The public site key in both modes of `wrangler.jsonc` only |

Keep the resource names in the files and scripts consistent. If your Cloudflare account already has a Worker named `relink-mail`, choose an unused Worker name in all three places in `wrangler.jsonc` before deploying.

```sh
cp .dev.vars.example .dev.vars
chmod 600 .dev.vars
```

Put your Brevo API key after `BREVO_API_KEY=` in the ignored `.dev.vars` file. Keep that file private. Check your edits before deploying.

```sh
pnpm typecheck
pnpm test
pnpm build:app
```

## 4. Deploy in Test

This creates the public signup page on your hostname. Wait to share it until you’ve switched to Live. Enter each secret at its prompt.

```sh
pnpm deploy:test
pnpm exec wrangler secret put BREVO_API_KEY --env test
pnpm exec wrangler secret put TURNSTILE_SECRET_KEY --env test
pnpm admin:test
```

The deploy script applies migrations and publishes the [hosted Worker](../src/server/hosted.ts). Both modes deploy the same Worker and share its secrets. The signup form needs both secrets to work.

Leave the admin command running and open [localhost:8787](http://localhost:8787). Set an owner password of at least 12 characters. Check for the **Test** badge. In **Settings**, check the API key, domain, sender, and list. Fix any issues and click **Recheck**.

The [admin Worker](../src/server/admin.ts) runs locally and uses your Cloudflare login to reach the hosted D1 database and R2 bucket. Keep it on localhost. Only the hosted Worker belongs on the internet.

## Try a signup

1. In **Welcome sequence**, edit each example’s subject, preview text, body, and download link. The three emails go out on confirmation, three days later, and three days after that.
2. Visit your public signup page and enter an address you control. Check that **Subscribers** shows it as **Pending**.
3. Open the latest confirmation in **Mail log** and click **Confirm subscription**. You should now see **Subscribed** and the first welcome email in **Mail log**. In Live, let the reader confirm from their own inbox.
4. Open **Newsletters → New draft**. Write an issue and use **Preview** to check desktop and phone widths. Uploaded images have public URLs, even in drafts.
5. Check both lists in Brevo against [the delivery table](#who-gets-each-email). Use **Send test** to check the email in your own inbox. This creates a draft campaign in Brevo. To rehearse a full campaign, check the Test list again, then use **Send**. Check the campaign in Brevo and try the unsubscribe link.

Treat Mail log as private. D1 stores the recipient and full HTML, including confirmation links. Removing a subscriber leaves those log entries in place.

## Going live

**Test edits, drafts, subscribers, and your owner password stay in the Test database.** Prepare the Live welcome emails before opening signups. You can do this while the hosted page still runs in Test.

1. Stop the Test admin with Ctrl+C. Initialize the Live database and start the local admin against it.

   ```sh
   pnpm db:migrate:live
   pnpm admin:live
   ```

2. Open [localhost:8787](http://localhost:8787), set the Live password, and verify the **Live** badge. Check **Settings** and the Live list in Brevo. Replace all three sample emails and their example PDF links in **Welcome sequence**. Wait for **Saved**. The Live admin can already send real campaigns.
3. Stop the admin with Ctrl+C. When you’re ready for real confirmations and welcome emails, switch the public Worker to Live and reopen the admin.

   ```sh
   pnpm deploy:live
   pnpm admin:live
   ```

4. Sign up with your own address, confirm from your inbox, and check the welcome email, download links, reply address, and footer. Then link the signup page from your website.

> [!WARNING]
> After launch, **`pnpm deploy:test` switches the public site back to Test**. Use `pnpm admin:live` for day-to-day work. Starting `pnpm admin:test` only switches the local admin. While the hosted Worker is Live, it processes Live confirmation links and scheduled emails only.

## If something looks wrong

| Symptom | Check |
| --- | --- |
| The signup page fails to load | Confirm the custom domain, both hosted secrets, and the Turnstile site key and hostname. |
| The admin can’t reach the database | Check `pnpm exec wrangler whoami`, the database IDs in both configs, and migrations for the selected mode. |
| A confirmation is missing | Look in **Mail log** for the result. Test uses the sandbox. Each address can request three confirmations in 24 hours. Only the newest link works. |
| Send is disabled | Check the reasons beside the button, the subject and body, the subscribed count, and **Settings**. |
| Images are missing | Check that `IMAGE_BASE_URL` matches the deployed hostname plus `/images`. Both modes use the same R2 bucket. |
