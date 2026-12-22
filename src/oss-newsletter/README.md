# OSS Newsletter

<p align="center">
  <a href="https://youtu.be/wN-Oq1oaPUY">
    <img src="docs/assets/video-thumbnail.jpg" alt="Watch the full build on YouTube: I built an open source newsletter platform to replace Kit" width="100%">
  </a>
</p>

<p align="center"><strong><a href="https://youtu.be/wN-Oq1oaPUY">▶ Watch the full build on YouTube: I built an open source newsletter platform to replace Kit</a></strong></p>

I vibe-coded a minimal version of Kit for my own newsletter. You get a signup page on your domain, a three-email welcome sequence, and an editor that runs on your laptop.

**[Set up your newsletter](docs/setup.md)** · [See the subscriber list](#manage-your-list) · [Read the build spec](docs/specs/2026-12-14-initial-build.md)

![Example Weekly in the newsletter editor, with an autosaved draft, formatting toolbar, and a download button](docs/assets/editor.jpg)

## From signup to inbox

Say you want to give new subscribers a three-part course. Write the lessons once in **Welcome sequence**. When a reader signs up and clicks the single-use confirmation link, they get lesson one. The next two arrive three days apart.

<p align="center">
  <img src="docs/assets/signup.jpg" width="59%" alt="Example Weekly signup page with one email field and a Turnstile test widget">
  <img src="docs/assets/preview.jpg" width="35%" alt="Phone preview of the same draft, including the download button, address and unsubscribe link">
</p>

When it’s time for the next issue, open **Newsletters → New draft**. Drop in an image, add a button, and check the desktop and phone previews. The editor saves as you type. You can send yourself a copy before sending to the list.

## Manage your list

See who confirmed, where they signed up, and how many welcome emails they’ve received. The app checks Brevo every minute for unsubscribes, hard bounces, and spam complaints, then cancels any remaining welcome emails for those readers.

![Subscriber dashboard showing status filters, signup source, confirmation dates and welcome email progress for example addresses](docs/assets/subscribers.jpg)

## Run your own

This is a single-owner app. **Cloudflare** hosts the signup page, database, images, and scheduler. **[Brevo](https://www.brevo.com/)** handles confirmations and welcome emails through its transactional API and newsletters through its campaigns API. Your admin app stays on your computer. Readers can still sign up and get their welcome emails while your laptop is closed.

You can check the build with Git, Node.js 24 and pnpm 10 before connecting either account. This sparse checkout gives you the newsletter project and the repo’s top-level files. The tests use fixtures and send no email.

```sh
git clone --depth 1 --filter=blob:none --sparse https://github.com/zazencodes/zazencodes-season-3.git
cd zazencodes-season-3
git sparse-checkout set src/oss-newsletter
cd src/oss-newsletter
pnpm install --frozen-lockfile
pnpm test
```

**[Connect your domain and send your first issue →](docs/setup.md)**

> [!IMPORTANT]
> Test mode still sends real newsletter campaigns. Keep both test lists limited to inboxes you control. [See who gets each email](docs/setup.md#who-gets-each-email).

## About the build

I built this live for [ZazenCodes Season 3](../../README.md). The [original product spec](docs/specs/2026-12-14-initial-build.md) shows what I asked the coding agents to build. The screenshots use fictional readers and the example branding you’ll find in [constants.ts](src/shared/constants.ts).

[Code layout and development commands](AGENTS.md) · [GPLv3 license](../../LICENSE)

<p align="center">
  <a href="https://zazencodes.com/?utm_source=github&utm_medium=referral&utm_campaign=oss-newsletter">
    <img src="docs/assets/zazencodes-banner.png" alt="ZazenCodes — Engineering for the Agentic Era" width="100%">
  </a>
</p>
